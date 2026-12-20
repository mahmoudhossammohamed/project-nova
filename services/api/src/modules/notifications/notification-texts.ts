import type { NotificationType } from '../../generated/prisma/client';
import type { Locale } from '../../common/http/locale';

type TextFn = (actor: string, data: Record<string, unknown>) => string;

const preview = (data: Record<string, unknown>): string =>
  typeof data.preview === 'string' && data.preview.length > 0 ? `: ${data.preview}` : '';

const EN: Record<NotificationType, TextFn> = {
  NEW_FOLLOWER: (a) => `${a} started following you`,
  FOLLOW_REQUEST: (a) => `${a} requested to follow you`,
  FOLLOW_REQUEST_ACCEPTED: (a) => `${a} accepted your follow request`,
  VIDEO_LIKE: (a) => `${a} liked your video`,
  COMMENT: (a, d) => `${a} commented on your video${preview(d)}`,
  COMMENT_REPLY: (a, d) => `${a} replied to your comment${preview(d)}`,
  COMMENT_LIKE: (a) => `${a} liked your comment`,
  MENTION: (a, d) => `${a} mentioned you${preview(d)}`,
  MESSAGE: (a, d) => `${a}${preview(d) || ' sent you a message'}`,
  PROJECT_LIKE: (a) => `${a} liked your project`,
  VIDEO_PUBLISHED: (a) => `${a} posted a new video`,
  MODERATION: () => 'There is an update about your account or content',
  VERIFICATION: () => 'There is an update about your verification request',
  SYSTEM: () => 'You have a new notification',
};

const AR: Record<NotificationType, TextFn> = {
  NEW_FOLLOWER: (a) => `بدأ ${a} بمتابعتك`,
  FOLLOW_REQUEST: (a) => `أرسل ${a} طلب متابعة`,
  FOLLOW_REQUEST_ACCEPTED: (a) => `قبل ${a} طلب المتابعة الخاص بك`,
  VIDEO_LIKE: (a) => `أعجب ${a} بالفيديو الخاص بك`,
  COMMENT: (a, d) => `علّق ${a} على الفيديو الخاص بك${preview(d)}`,
  COMMENT_REPLY: (a, d) => `ردّ ${a} على تعليقك${preview(d)}`,
  COMMENT_LIKE: (a) => `أعجب ${a} بتعليقك`,
  MENTION: (a, d) => `أشار إليك ${a}${preview(d)}`,
  MESSAGE: (a, d) => `${a}${preview(d) || ' أرسل لك رسالة'}`,
  PROJECT_LIKE: (a) => `أعجب ${a} بمشروعك`,
  VIDEO_PUBLISHED: (a) => `نشر ${a} فيديو جديدًا`,
  MODERATION: () => 'هناك تحديث بخصوص حسابك أو محتواك',
  VERIFICATION: () => 'هناك تحديث بخصوص طلب التوثيق',
  SYSTEM: () => 'لديك إشعار جديد',
};

/** Push body for a notification (en / ar). `actorName` is the actor's display name (or a generic word). */
export function pushBody(
  type: NotificationType,
  actorName: string,
  data: Record<string, unknown>,
  locale: Locale,
): string {
  return (locale === 'ar' ? AR : EN)[type](actorName, data);
}

const MESSAGE_LABELS: Record<Locale, Record<string, string>> = {
  en: {
    IMAGE: 'Sent a photo',
    VIDEO: 'Sent a video',
    SHARED_VIDEO: 'Shared a video with you',
    SHARED_PROJECT: 'Shared a project with you',
    SHARED_PROFILE: 'Shared a profile with you',
    TEXT: 'Sent you a message',
  },
  ar: {
    IMAGE: 'أرسل صورة',
    VIDEO: 'أرسل فيديو',
    SHARED_VIDEO: 'شارك معك فيديو',
    SHARED_PROJECT: 'شارك معك مشروعًا',
    SHARED_PROFILE: 'شارك معك ملفًا شخصيًا',
    TEXT: 'أرسل لك رسالة',
  },
};

const MESSAGE_PUSH_PREVIEW_CHARS = 100;

/** Body of a chat push: a short text preview for TEXT messages, a localised label otherwise. */
export function messagePushBody(type: string, body: string | null, locale: Locale): string {
  if (type === 'TEXT' && body) {
    const text = body.trim();
    return text.length > MESSAGE_PUSH_PREVIEW_CHARS
      ? `${text.slice(0, MESSAGE_PUSH_PREVIEW_CHARS - 1)}…`
      : text;
  }
  return MESSAGE_LABELS[locale][type] ?? MESSAGE_LABELS[locale].TEXT!;
}
