import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database';
import { MailService } from '../../common/mail';
import { FeaturePortsService } from '../../common/ports';

export type NoticeKind =
  | 'CONTENT_REMOVED'
  | 'CONTENT_RESTORED'
  | 'WARNED'
  | 'SUSPENDED'
  | 'RESTRICTED'
  | 'BANNED'
  | 'RESTORED'
  | 'VERIFICATION_REVOKED'
  | 'VERIFIED'
  | 'VERIFICATION_REJECTED'
  | 'APPEAL_UPHELD'
  | 'APPEAL_OVERTURNED';

export interface UserNotice {
  userId: string;
  kind: NoticeKind;
  /** Reason shown to the user (moderator-written; keep it free of internal notes). */
  reason?: string | null;
  actionId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  until?: Date | null;
  /** Mail + notification can be skipped for bookkeeping-only actions. */
  mail?: boolean;
}

const TEXTS: Record<NoticeKind, { en: [string, string]; ar: [string, string] }> = {
  CONTENT_REMOVED: {
    en: [
      'Your content was removed',
      'A moderator removed one of your posts because it breaks our community guidelines.',
    ],
    ar: ['تمت إزالة محتواك', 'قام أحد المشرفين بإزالة أحد منشوراتك لمخالفته إرشادات المجتمع.'],
  },
  CONTENT_RESTORED: {
    en: ['Your content was restored', 'Your content is visible again.'],
    ar: ['تمت استعادة محتواك', 'أصبح محتواك ظاهرًا من جديد.'],
  },
  WARNED: {
    en: [
      'Warning about your account',
      'Your account received a warning for breaking our community guidelines.',
    ],
    ar: ['تحذير بخصوص حسابك', 'تلقى حسابك تحذيرًا لمخالفته إرشادات المجتمع.'],
  },
  SUSPENDED: {
    en: ['Your account was suspended', 'Your account is suspended and restricted.'],
    ar: ['تم تعليق حسابك', 'حسابك معلّق ووصولك مقيّد.'],
  },
  RESTRICTED: {
    en: [
      'Your account was restricted',
      'Your account is restricted to read-only access until the matter is resolved.',
    ],
    ar: ['تم تقييد حسابك', 'حسابك مقيّد بوضع القراءة فقط إلى أن يتم حل المسألة.'],
  },
  BANNED: {
    en: [
      'Your account was banned',
      'Your account was banned for breaking our community guidelines.',
    ],
    ar: ['تم حظر حسابك', 'تم حظر حسابك لمخالفته إرشادات المجتمع.'],
  },
  RESTORED: {
    en: ['Your account was restored', 'Your account is active again.'],
    ar: ['تمت استعادة حسابك', 'أصبح حسابك نشطًا من جديد.'],
  },
  VERIFICATION_REVOKED: {
    en: ['Your verified badge was removed', 'The verified badge was removed from your profile.'],
    ar: ['تمت إزالة شارة التوثيق', 'تمت إزالة شارة التوثيق من ملفك الشخصي.'],
  },
  VERIFIED: {
    en: ['You are verified', 'Your account is now verified.'],
    ar: ['تم توثيق حسابك', 'أصبح حسابك موثّقًا.'],
  },
  VERIFICATION_REJECTED: {
    en: ['Verification request declined', 'Your verification request was not approved.'],
    ar: ['تم رفض طلب التوثيق', 'لم تتم الموافقة على طلب التوثيق الخاص بك.'],
  },
  APPEAL_UPHELD: {
    en: ['Your appeal was reviewed', 'After review, the original decision stands.'],
    ar: ['تمت مراجعة اعتراضك', 'بعد المراجعة، تم تأكيد القرار الأصلي.'],
  },
  APPEAL_OVERTURNED: {
    en: ['Your appeal was accepted', 'After review, the decision was reversed.'],
    ar: ['تم قبول اعتراضك', 'بعد المراجعة، تم إلغاء القرار.'],
  },
};

/**
 * Tells the affected user about a moderation decision: an in-app `MODERATION` notification (through
 * `NotificationsPort`) and a `moderation-notice` e-mail in the user's language. Best effort – never throws.
 */
@Injectable()
export class UserNoticeService {
  private readonly logger = new Logger(UserNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ports: FeaturePortsService,
    private readonly mail: MailService,
  ) {}

  async send(notice: UserNotice): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: notice.userId },
        select: {
          email: true,
          profile: { select: { displayName: true } },
          settings: { select: { language: true } },
        },
      });
      if (!user) return;
      await this.ports.notify({
        type: notice.kind.startsWith('VERIF') ? 'VERIFICATION' : 'MODERATION',
        recipientId: notice.userId,
        entityType: notice.entityType ?? 'moderation',
        entityId: notice.entityId ?? notice.actionId ?? null,
        data: {
          kind: notice.kind,
          actionId: notice.actionId ?? null,
          reason: notice.reason ?? null,
          until: notice.until?.toISOString() ?? null,
        },
      });
      if (notice.mail === false) return;
      const locale = user.settings?.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
      const [subject, base] = TEXTS[notice.kind][locale];
      const reasonLabel = locale === 'ar' ? 'السبب' : 'Reason';
      const untilLabel = locale === 'ar' ? 'حتى' : 'Until';
      const message = [
        base,
        notice.reason ? `${reasonLabel}: ${notice.reason}` : null,
        notice.until ? `${untilLabel}: ${notice.until.toISOString().slice(0, 10)}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      await this.mail.send('moderation-notice', user.email, locale, {
        subject,
        message,
        displayName: user.profile?.displayName ?? '',
      });
    } catch (err) {
      this.logger.warn(`moderation notice ${notice.kind} failed: ${(err as Error).message}`);
    }
  }
}
