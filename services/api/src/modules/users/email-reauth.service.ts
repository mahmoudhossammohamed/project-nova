import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { randomInt } from 'node:crypto';
import type { AuthUser } from '../../common/auth';
import { FieldEncryptionService } from '../../common/crypto';
import { ApiException } from '../../common/errors';
import { MailService } from '../../common/mail';
import { RedisService, failClosed } from '../../common/redis';
import type { RequestEmailCodeDto } from './dto/me.dto';

type Action = RequestEmailCodeDto['action'];
const codeKey = (userId: string, action: Action) => `auth:email-reauth:${userId}:${action}`;

// Spending an attempt and deleting a successful challenge must be atomic across API replicas. The attempt is
// spent before comparing, so a Redis that refuses writes fails the script instead of allowing free guesses.
const CONSUME_CODE = `
  local digest = redis.call('HGET', KEYS[1], 'digest')
  if not digest then return 0 end
  local remaining = redis.call('HINCRBY', KEYS[1], 'remaining', -1)
  if digest == ARGV[1] then
    redis.call('HDEL', KEYS[1], 'digest')
    return 1
  end
  if remaining <= 0 then redis.call('HDEL', KEYS[1], 'digest') end
  return 0
`;

@Injectable()
export class EmailReauthService {
  constructor(
    private readonly redis: RedisService,
    private readonly encryption: FieldEncryptionService,
    private readonly mail: MailService,
  ) {}

  private digest(user: AuthUser, email: string, action: Action, code: string): string {
    return this.encryption.blindIndex(
      JSON.stringify([user.id, user.sessionId, email, action, code]),
      'email-reauth',
    );
  }

  async send(user: AuthUser, email: string, action: Action, locale?: string): Promise<void> {
    const key = codeKey(user.id, action);
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const issued = await failClosed(this.redis, () =>
      this.redis.client.eval(
        `if redis.call('TTL', KEYS[1]) > 540 then return 0 end
         redis.call('HSET', KEYS[1], 'digest', ARGV[1], 'remaining', 5)
         redis.call('EXPIRE', KEYS[1], 600)
         return 1`,
        1,
        key,
        this.digest(user, email, action, code),
      ),
    );
    if (issued !== 1)
      throw ApiException.tooManyRequests(60, 'Please wait before requesting another code');
    if (!(await this.mail.send('reauth-code', email, locale, { action, code }))) {
      throw new ApiException(503, ErrorCode.INTERNAL_ERROR, 'Could not send the email code');
    }
  }

  async verify(user: AuthUser, email: string, action: Action, code?: string): Promise<void> {
    const accepted =
      code &&
      (await failClosed(this.redis, () =>
        this.redis.client.eval(
          CONSUME_CODE,
          1,
          codeKey(user.id, action),
          this.digest(user, email, action, code),
        ),
      ));
    if (accepted !== 1)
      throw ApiException.forbidden('A valid email code is required', ErrorCode.OTP_INVALID);
  }
}
