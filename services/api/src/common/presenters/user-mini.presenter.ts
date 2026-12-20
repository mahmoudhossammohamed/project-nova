import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database';
import { MediaUrlService } from '../media/media-url.service';

/** Compact user reference used by the admin API (`UserMini` in docs/api/ADMIN_API_VIEWS.md). */
export interface UserMini {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isVerified: boolean;
}

/** Batch-resolves `UserMini` views (2 queries for any number of ids; deleted users are simply absent). */
@Injectable()
export class UserMiniPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaUrlService,
  ) {}

  async byIds(ids: Iterable<string | null | undefined>): Promise<Map<string, UserMini>> {
    const unique = [...new Set([...ids].filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        username: true,
        isVerified: true,
        profile: { select: { displayName: true, avatarKey: true } },
      },
    });
    const urls = await this.media.urls(users.map((u) => u.profile?.avatarKey));
    return new Map(
      users.map((u) => [
        u.id,
        {
          id: u.id,
          username: u.username,
          displayName: u.profile?.displayName ?? null,
          avatarUrl: u.profile?.avatarKey ? (urls.get(u.profile.avatarKey) ?? null) : null,
          isVerified: u.isVerified,
        },
      ]),
    );
  }
}
