import type { Locale } from '../http/locale';
import type { MailRenderContext, MailTemplate, MailVariables, RenderedMail } from './mail.types';

interface Action {
  label: string;
  /** Path without leading slash, shared by the web URL and the deep link (`verify-email`). */
  path: string;
  token: string;
}

interface Content {
  subject: string;
  heading: string;
  paragraphs: string[];
  action?: Action;
  note?: string;
}

const ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPE[char] ?? char);
}

/** Single line, no control characters: safe for the subject header and the greeting. */
function clean(value: string | undefined, maxLength = 200): string {
  return (
    (value ?? '')
      // eslint-disable-next-line no-control-regex -- stripping control characters is the point
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, maxLength)
  );
}

function formatDate(iso: string | undefined, locale: Locale): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return clean(iso);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(date);
}

const GREETING: Record<Locale, (name: string) => string> = {
  en: (name) => (name ? `Hi ${name},` : 'Hello,'),
  ar: (name) => (name ? `مرحبًا ${name}،` : 'مرحبًا،'),
};

const ACTION_FALLBACK: Record<Locale, string> = {
  en: 'If the button does not work, copy this link into your browser:',
  ar: 'إذا لم يعمل الزر، انسخ هذا الرابط إلى متصفحك:',
};

const TEMPLATE_BUILDERS: Record<
  MailTemplate,
  Record<Locale, (v: MailVariables, ctx: MailRenderContext) => Content>
> = {
  'verify-email': {
    en: (v, ctx) => ({
      subject: `Verify your ${ctx.appName} email address`,
      heading: `Welcome to ${ctx.appName}`,
      paragraphs: [
        'Please confirm your email address to finish setting up your account.',
        v.expiresInHours ? `This link is valid for ${clean(v.expiresInHours, 6)} hours.` : '',
      ],
      action: { label: 'Verify email', path: 'verify-email', token: v.token ?? '' },
      note: 'If you did not create an account you can safely ignore this email.',
    }),
    ar: (v, ctx) => ({
      subject: `أكّد بريدك الإلكتروني في ${ctx.appName}`,
      heading: `مرحبًا بك في ${ctx.appName}`,
      paragraphs: [
        'يُرجى تأكيد عنوان بريدك الإلكتروني لإكمال إعداد حسابك.',
        v.expiresInHours ? `هذا الرابط صالح لمدة ${clean(v.expiresInHours, 6)} ساعة.` : '',
      ],
      action: { label: 'تأكيد البريد الإلكتروني', path: 'verify-email', token: v.token ?? '' },
      note: 'إذا لم تُنشئ حسابًا، يمكنك تجاهل هذه الرسالة بأمان.',
    }),
  },
  'reset-password': {
    en: (v, ctx) => ({
      subject: `Reset your ${ctx.appName} password`,
      heading: 'Reset your password',
      paragraphs: [
        'We received a request to reset the password of your account.',
        `This link can be used once${v.expiresInMinutes ? ` and expires in ${clean(v.expiresInMinutes, 6)} minutes` : ''}.`,
      ],
      action: { label: 'Reset password', path: 'reset-password', token: v.token ?? '' },
      note: 'If you did not request this, ignore this email – your password stays unchanged.',
    }),
    ar: (v) => ({
      subject: 'إعادة تعيين كلمة المرور',
      heading: 'إعادة تعيين كلمة المرور',
      paragraphs: [
        'تلقّينا طلبًا لإعادة تعيين كلمة مرور حسابك.',
        `يمكن استخدام هذا الرابط مرة واحدة فقط${v.expiresInMinutes ? ` وتنتهي صلاحيته خلال ${clean(v.expiresInMinutes, 6)} دقيقة` : ''}.`,
      ],
      action: { label: 'إعادة تعيين كلمة المرور', path: 'reset-password', token: v.token ?? '' },
      note: 'إذا لم تطلب ذلك، فتجاهل هذه الرسالة وستبقى كلمة مرورك كما هي.',
    }),
  },
  'reauth-code': {
    en: (v, ctx) => ({
      subject: `Confirm your ${ctx.appName} account request`,
      heading: v.action === 'delete-account' ? 'Confirm account deletion' : 'Confirm email change',
      paragraphs: [`Your one-time code is ${clean(v.code, 6)}. It expires in 10 minutes.`],
      note: 'Never share this code. If you did not request it, ignore this email.',
    }),
    ar: (v, ctx) => ({
      subject: `تأكيد طلبك في ${ctx.appName}`,
      heading: v.action === 'delete-account' ? 'تأكيد حذف الحساب' : 'تأكيد تغيير البريد الإلكتروني',
      paragraphs: [`رمز التحقق هو ${clean(v.code, 6)}. تنتهي صلاحيته خلال 10 دقائق.`],
      note: 'لا تشارك هذا الرمز مع أحد. إذا لم تطلبه فتجاهل هذه الرسالة.',
    }),
  },
  'email-change': {
    en: (v, ctx) => {
      const newEmail = clean(v.newEmail);
      if (v.variant === 'notice') {
        return {
          subject: 'Email change requested',
          heading: 'Email change requested',
          paragraphs: [
            `A change of the email address of your ${ctx.appName} account to ${newEmail} was requested.`,
            'If this was not you, change your password immediately.',
          ],
        };
      }
      if (v.variant === 'changed') {
        return {
          subject: 'Your email address was changed',
          heading: 'Your email address was changed',
          paragraphs: [
            `The email address of your ${ctx.appName} account is now ${newEmail}.`,
            'If this was not you, reset your password immediately and contact support.',
          ],
        };
      }
      return {
        subject: `Confirm your new ${ctx.appName} email address`,
        heading: 'Confirm your new email address',
        paragraphs: [`Confirm that ${newEmail} should become the email address of your account.`],
        action: { label: 'Confirm new email', path: 'confirm-email-change', token: v.token ?? '' },
        note: 'If you did not request this change you can safely ignore this email.',
      };
    },
    ar: (v, ctx) => {
      const newEmail = clean(v.newEmail);
      if (v.variant === 'notice') {
        return {
          subject: 'تم طلب تغيير البريد الإلكتروني',
          heading: 'تم طلب تغيير البريد الإلكتروني',
          paragraphs: [
            `طُلب تغيير البريد الإلكتروني لحسابك في ${ctx.appName} إلى ${newEmail}.`,
            'إذا لم تكن أنت من طلب ذلك، فغيّر كلمة مرورك فورًا.',
          ],
        };
      }
      if (v.variant === 'changed') {
        return {
          subject: 'تم تغيير بريدك الإلكتروني',
          heading: 'تم تغيير بريدك الإلكتروني',
          paragraphs: [
            `أصبح البريد الإلكتروني لحسابك في ${ctx.appName} هو ${newEmail}.`,
            'إذا لم تكن أنت من قام بذلك، فأعد تعيين كلمة المرور فورًا وتواصل مع الدعم.',
          ],
        };
      }
      return {
        subject: `أكّد عنوان بريدك الإلكتروني الجديد في ${ctx.appName}`,
        heading: 'أكّد عنوان بريدك الإلكتروني الجديد',
        paragraphs: [`أكّد أن ${newEmail} سيصبح البريد الإلكتروني لحسابك.`],
        action: {
          label: 'تأكيد البريد الجديد',
          path: 'confirm-email-change',
          token: v.token ?? '',
        },
        note: 'إذا لم تطلب هذا التغيير فيمكنك تجاهل هذه الرسالة بأمان.',
      };
    },
  },
  'account-deletion-scheduled': {
    en: (v) => ({
      subject: 'Your account is scheduled for deletion',
      heading: 'Account deletion scheduled',
      paragraphs: [
        `We received your request to delete your account. It will be permanently deleted on ${formatDate(v.deletionScheduledAt, 'en')}.`,
        'Until then your profile is hidden. Signing back in cancels the deletion.',
      ],
      note: 'If you did not request this, sign in now and change your password.',
    }),
    ar: (v) => ({
      subject: 'تمت جدولة حذف حسابك',
      heading: 'تمت جدولة حذف الحساب',
      paragraphs: [
        `تلقّينا طلبك لحذف حسابك. سيُحذف نهائيًا في ${formatDate(v.deletionScheduledAt, 'ar')}.`,
        'حتى ذلك الحين يبقى ملفك الشخصي مخفيًا، ويؤدي تسجيل الدخول مجددًا إلى إلغاء الحذف.',
      ],
      note: 'إذا لم تطلب ذلك، فسجّل الدخول الآن وغيّر كلمة مرورك.',
    }),
  },
  'account-deletion-cancelled': {
    en: () => ({
      subject: 'Account deletion cancelled',
      heading: 'Welcome back',
      paragraphs: ['The deletion of your account was cancelled and your account is active again.'],
      note: 'If this was not you, change your password immediately.',
    }),
    ar: () => ({
      subject: 'تم إلغاء حذف الحساب',
      heading: 'مرحبًا بعودتك',
      paragraphs: ['تم إلغاء حذف حسابك وأصبح حسابك نشطًا من جديد.'],
      note: 'إذا لم تكن أنت من قام بذلك، فغيّر كلمة مرورك فورًا.',
    }),
  },
  'moderation-notice': {
    en: (v) => ({
      subject: clean(v.subject) || 'A notice about your account',
      heading: clean(v.subject) || 'A notice about your account',
      paragraphs: [clean(v.message, 2000)],
      note: 'You can review the details and appeal this decision in the app.',
    }),
    ar: (v) => ({
      subject: clean(v.subject) || 'إشعار بخصوص حسابك',
      heading: clean(v.subject) || 'إشعار بخصوص حسابك',
      paragraphs: [clean(v.message, 2000)],
      note: 'يمكنك مراجعة التفاصيل وتقديم اعتراض على هذا القرار من داخل التطبيق.',
    }),
  },
  'security-alert': {
    en: (v, ctx) => {
      const variants: Record<string, { subject: string; heading: string; body: string }> = {
        'new-login': {
          subject: `New sign-in to your ${ctx.appName} account`,
          heading: 'New sign-in detected',
          body: `Your account was signed in from a device or location we have not seen before${v.device ? ` (${clean(v.device, 120)})` : ''}${v.ip ? `, IP ${clean(v.ip, 64)}` : ''}${v.when ? ` on ${formatDate(v.when, 'en')}` : ''}.`,
        },
        'mfa-enabled': {
          subject: 'Two-factor authentication was turned on',
          heading: 'Two-factor authentication enabled',
          body: 'A second sign-in factor was added to your account.',
        },
        'mfa-disabled': {
          subject: 'Two-factor authentication was turned off',
          heading: 'Two-factor authentication disabled',
          body: 'The second sign-in factor was removed from your account.',
        },
        'phone-verified': {
          subject: 'A phone number was added to your account',
          heading: 'Phone number verified',
          body: 'A phone number was verified and linked to your account.',
        },
        'password-changed': {
          subject: 'Your password was changed',
          heading: 'Password changed',
          body: 'The password of your account was changed.',
        },
      };
      const variant = variants[v.variant ?? ''] ?? variants['new-login']!;
      return {
        subject: variant.subject,
        heading: variant.heading,
        paragraphs: [variant.body],
        note: 'If this was not you, reset your password and sign out of all devices right away.',
      };
    },
    ar: (v, ctx) => {
      const variants: Record<string, { subject: string; heading: string; body: string }> = {
        'new-login': {
          subject: `تسجيل دخول جديد إلى حسابك في ${ctx.appName}`,
          heading: 'تم رصد تسجيل دخول جديد',
          body: `تم تسجيل الدخول إلى حسابك من جهاز أو موقع لم نعرفه من قبل${v.device ? ` (${clean(v.device, 120)})` : ''}${v.ip ? `، عنوان IP ‏${clean(v.ip, 64)}` : ''}${v.when ? ` بتاريخ ${formatDate(v.when, 'ar')}` : ''}.`,
        },
        'mfa-enabled': {
          subject: 'تم تفعيل المصادقة الثنائية',
          heading: 'تم تفعيل المصادقة الثنائية',
          body: 'تمت إضافة عامل تحقق ثانٍ إلى حسابك.',
        },
        'mfa-disabled': {
          subject: 'تم إيقاف المصادقة الثنائية',
          heading: 'تم إيقاف المصادقة الثنائية',
          body: 'تمت إزالة عامل التحقق الثاني من حسابك.',
        },
        'phone-verified': {
          subject: 'تمت إضافة رقم هاتف إلى حسابك',
          heading: 'تم التحقق من رقم الهاتف',
          body: 'تم التحقق من رقم هاتف وربطه بحسابك.',
        },
        'password-changed': {
          subject: 'تم تغيير كلمة المرور',
          heading: 'تم تغيير كلمة المرور',
          body: 'تم تغيير كلمة مرور حسابك.',
        },
      };
      const variant = variants[v.variant ?? ''] ?? variants['new-login']!;
      return {
        subject: variant.subject,
        heading: variant.heading,
        paragraphs: [variant.body],
        note: 'إذا لم تكن أنت من قام بذلك، فأعد تعيين كلمة المرور وسجّل الخروج من جميع الأجهزة فورًا.',
      };
    },
  },
};

function linksFor(action: Action, ctx: MailRenderContext): { web: string; deep: string } {
  const query = `token=${encodeURIComponent(action.token)}`;
  return {
    web: `${ctx.appPublicUrl.replace(/\/+$/, '')}/${action.path}?${query}`,
    deep: `${ctx.deepLinkScheme}://${action.path}?${query}`,
  };
}

/** Renders the HTML and plain-text bodies of a transactional e-mail (EN / AR, RTL for Arabic). */
export function renderMail(
  template: MailTemplate,
  locale: Locale,
  variables: MailVariables,
  ctx: MailRenderContext,
): RenderedMail {
  const content = TEMPLATE_BUILDERS[template][locale](variables, ctx);
  const paragraphs = content.paragraphs.filter((p) => p.length > 0);
  const greeting = GREETING[locale](clean(variables.displayName, 80));
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const align = locale === 'ar' ? 'right' : 'left';

  const links = content.action ? linksFor(content.action, ctx) : null;
  const linkList = links ? [links.web, links.deep] : [];

  const htmlParts = [
    `<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>`,
    ...paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`),
  ];
  if (content.action && links) {
    htmlParts.push(
      `<p style="margin:24px 0"><a href="${escapeHtml(links.web)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;display:inline-block;font-weight:600">${escapeHtml(content.action.label)}</a></p>`,
      `<p style="margin:0 0 8px;color:#6b7280;font-size:13px">${escapeHtml(ACTION_FALLBACK[locale])}</p>`,
      `<p style="margin:0 0 16px;font-size:13px;word-break:break-all"><a href="${escapeHtml(links.web)}">${escapeHtml(links.web)}</a></p>`,
      `<p style="margin:0 0 16px;font-size:13px;word-break:break-all"><a href="${escapeHtml(links.deep)}">${escapeHtml(links.deep)}</a></p>`,
    );
  }
  if (content.note) {
    htmlParts.push(
      `<p style="margin:16px 0 0;color:#6b7280;font-size:13px">${escapeHtml(content.note)}</p>`,
    );
  }

  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(content.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;text-align:${align}" dir="${dir}">
<h1 style="margin:0 0 24px;font-size:22px">${escapeHtml(content.heading)}</h1>
${htmlParts.join('\n')}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
<p style="margin:0;color:#9ca3af;font-size:12px">${escapeHtml(ctx.appName)}</p>
</div>
</body>
</html>`;

  const text = [
    content.heading,
    '',
    greeting,
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    ...(links ? [content.action?.label ?? '', links.web, links.deep, ''] : []),
    ...(content.note ? [content.note, ''] : []),
    `— ${ctx.appName}`,
  ].join('\n');

  return { subject: content.subject, html, text, links: linkList };
}
