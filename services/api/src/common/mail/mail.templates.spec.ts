import { renderMail } from './mail.templates';
import type { MailRenderContext, MailTemplate } from './mail.types';

const ctx: MailRenderContext = {
  appName: 'PROJECT_NOVA',
  appPublicUrl: 'https://app.example.org/',
  deepLinkScheme: 'nova',
};

describe('renderMail', () => {
  it('builds web and deep links for the token templates', () => {
    const cases: Array<[MailTemplate, string]> = [
      ['verify-email', 'verify-email'],
      ['reset-password', 'reset-password'],
      ['email-change', 'confirm-email-change'],
    ];
    for (const [template, path] of cases) {
      const mail = renderMail(template, 'en', { displayName: 'Ada', token: 'a b/c+d' }, ctx);
      expect(mail.links).toEqual([
        `https://app.example.org/${path}?token=a%20b%2Fc%2Bd`,
        `nova://${path}?token=a%20b%2Fc%2Bd`,
      ]);
      expect(mail.text).toContain(mail.links[0]);
      expect(mail.html).toContain('lang="en" dir="ltr"');
    }
  });

  it('renders Arabic right-to-left with Arabic copy', () => {
    const mail = renderMail('verify-email', 'ar', { displayName: 'سارة', token: 't' }, ctx);
    expect(mail.html).toContain('lang="ar" dir="rtl"');
    expect(mail.subject).toMatch(/[\u0600-\u06FF]/);
    expect(mail.html).toContain('سارة');
  });

  it('renders every template in both locales with a non-empty subject', () => {
    const templates: MailTemplate[] = [
      'verify-email',
      'reset-password',
      'account-deletion-scheduled',
      'account-deletion-cancelled',
      'moderation-notice',
      'email-change',
      'reauth-code',
      'security-alert',
    ];
    for (const template of templates) {
      for (const locale of ['en', 'ar'] as const) {
        const mail = renderMail(
          template,
          locale,
          {
            displayName: 'U',
            token: 't',
            deletionDate: '2026-06-01T00:00:00Z',
            subject: 'S',
            message: 'M',
          },
          ctx,
        );
        expect(mail.subject.length).toBeGreaterThan(0);
        expect(mail.html).toContain('</html>');
        expect(mail.text.length).toBeGreaterThan(0);
      }
    }
  });

  it('escapes HTML in user-controlled variables and strips header-breaking characters', () => {
    const mail = renderMail(
      'moderation-notice',
      'en',
      {
        displayName: '<script>alert(1)</script>',
        subject: 'Hello\r\nBcc: attacker@example.org',
        message: '<img src=x onerror=alert(1)>',
      },
      ctx,
    );
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
});
