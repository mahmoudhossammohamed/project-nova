import { Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { MeViewDto, UserPresenter, userMeInclude } from '../../common/presenters';
import { PrismaService } from '../../database';
import { MediaPurpose } from '../../generated/prisma/client';
import { MediaAssetsService } from './media-assets.service';

type Slot = 'avatar' | 'cover';

const SLOTS = {
  avatar: { field: 'avatarKey', purpose: MediaPurpose.AVATAR },
  cover: { field: 'coverKey', purpose: MediaPurpose.PROFILE_COVER },
} as const;

/** Avatar / cover of the signed-in user (`PUT|DELETE /me/avatar|cover`). */
@Injectable()
export class ProfileMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: MediaAssetsService,
    private readonly presenter: UserPresenter,
  ) {}

  async set(userId: string, slot: Slot, uploadId: string): Promise<MeViewDto> {
    const { field, purpose } = SLOTS[slot];
    const previous = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.profile.findUnique({ where: { userId }, select: { [field]: true } });
      if (!profile) throw ApiException.notFound('Profile not found');
      const claimed = await this.assets.claim(userId, uploadId, purpose, tx);
      await tx.profile.update({ where: { userId }, data: { [field]: claimed.key } });
      const old = (profile as Record<string, string | null>)[field];
      return old && old !== claimed.key ? old : null;
    });
    await this.assets.release(previous);
    return this.me(userId);
  }

  async remove(userId: string, slot: Slot): Promise<void> {
    const { field } = SLOTS[slot];
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { [field]: true },
    });
    const old = (profile as Record<string, string | null> | null)?.[field];
    if (!old) return;
    await this.prisma.profile.update({ where: { userId }, data: { [field]: null } });
    await this.assets.release(old);
  }

  private async me(userId: string): Promise<MeViewDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userMeInclude,
    });
    return this.presenter.toMeView(user);
  }
}
