'use client';

import Link from 'next/link';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

export interface UserCellData {
  id: string;
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  isVerified?: boolean;
}

export function Avatar({
  user,
  size = 'md',
}: {
  user: Pick<UserCellData, 'username' | 'displayName' | 'avatarUrl'>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const name = user.displayName || user.username;
  const dims = { sm: 'size-7 text-[0.65rem]', md: 'size-9 text-xs', lg: 'size-14 text-base' }[size];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-soft font-semibold text-brand',
        dims,
      )}
    >
      {user.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed CDN URLs, size unknown, no optimisation wanted
        <img
          src={user.avatarUrl}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** Avatar + display name + @username, linking to the admin user page. */
export function UserCell({ user, link = true }: { user: UserCellData; link?: boolean }) {
  const t = useT();
  const content = (
    <>
      <Avatar user={user} />
      <span className="min-w-0">
        <span className="block truncate font-medium">
          {user.displayName || user.username}
          {user.isVerified ? (
            <svg
              viewBox="0 0 24 24"
              className="ms-1 inline size-4 text-info"
              fill="currentColor"
              role="img"
              aria-label={t('common.verified')}
            >
              <path d="M12 2 9.2 4.3 5.5 4.5l-.8 3.6L2 10.5l1.6 3.3-.4 3.7 3.5 1.2L8.6 22l3.4-1.5L15.4 22l1.9-3.3 3.5-1.2-.4-3.7 1.6-3.3-2.7-2.4-.8-3.6-3.7-.2L12 2Zm-1.2 13.4-3-3 1.4-1.4 1.6 1.6 4.2-4.2 1.4 1.4-5.6 5.6Z" />
            </svg>
          ) : null}
        </span>
        <span className="block truncate text-xs text-muted">@{user.username}</span>
      </span>
    </>
  );
  return link ? (
    <Link
      href={`/users/${encodeURIComponent(user.id)}`}
      className="flex min-w-0 items-center gap-3 hover:underline"
    >
      {content}
    </Link>
  ) : (
    <span className="flex min-w-0 items-center gap-3">{content}</span>
  );
}
