import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { VisibilityService, type UserAccess } from '../../common/privacy';
import { PrismaService } from '../../database';

export interface ResolvedUser {
  id: string;
  access: Exclude<UserAccess, 'UNAVAILABLE' | 'BLOCKED'>;
}

/**
 * Applies the profile access rules (`VisibilityService.getUserAccess`) to the `/users/:id/…` endpoints:
 * unavailable and blocked users answer `404`, private accounts answer `403 PRIVATE_ACCOUNT` for
 * content lists unless the viewer is the owner or an accepted follower.
 */
@Injectable()
export class UserAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
  ) {}

  /** Header-level access: only hidden accounts are rejected (`404`). */
  async resolve(viewerId: string | null, userId: string): Promise<ResolvedUser> {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isPrivate: true, status: true },
    });
    if (!target) throw ApiException.notFound('User not found');
    const access = await this.visibility.getUserAccess(viewerId, target);
    if (access === 'UNAVAILABLE' || access === 'BLOCKED') {
      throw ApiException.notFound('User not found');
    }
    return { id: target.id, access };
  }

  /** Content-level access: additionally rejects private accounts the viewer does not follow. */
  async requireContent(viewerId: string | null, userId: string): Promise<ResolvedUser> {
    const resolved = await this.resolve(viewerId, userId);
    if (resolved.access === 'PRIVATE') {
      throw ApiException.forbidden('This account is private', ErrorCode.PRIVATE_ACCOUNT);
    }
    return resolved;
  }
}
