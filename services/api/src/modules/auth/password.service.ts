import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';
import { AppConfigService } from '../../config';

/** Argon2id hashing with the parameters from the configuration (`ARGON2_*`). */
@Injectable()
export class PasswordService implements OnModuleInit {
  private dummyHash: string | null = null;

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.getDummyHash();
  }

  private get options() {
    const { memoryCost, timeCost, parallelism } = this.config.auth.argon2;
    return { type: argon2.argon2id, memoryCost, timeCost, parallelism } as const;
  }

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, this.options);
  }

  /** `false` for wrong passwords AND for malformed hashes (never throws). */
  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /** The stored hash uses weaker parameters than the current configuration. */
  needsRehash(hash: string): boolean {
    const { memoryCost, timeCost, parallelism } = this.config.auth.argon2;
    try {
      return argon2.needsRehash(hash, { memoryCost, timeCost, parallelism });
    } catch {
      return true;
    }
  }

  /**
   * Burns the same CPU time as a real verification. Call it when the account does not exist so that
   * “unknown user” and “wrong password” are indistinguishable by timing. Always resolves `false`.
   */
  async verifyDummy(plain: string): Promise<false> {
    await this.verify(await this.getDummyHash(), plain);
    return false;
  }

  private async getDummyHash(): Promise<string> {
    this.dummyHash ??= await this.hash('nova-timing-equalizer-password-1');
    return this.dummyHash;
  }
}
