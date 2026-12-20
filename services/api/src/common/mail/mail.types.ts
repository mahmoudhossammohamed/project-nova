import type { SendMailJobData } from '@nova/shared-contracts';
import type { Locale } from '../http/locale';

export type MailTemplate = SendMailJobData['template'];
export type MailVariables = Record<string, string>;

/** Context needed to build absolute links inside e-mails. */
export interface MailRenderContext {
  appName: string;
  /** `APP_PUBLIC_URL` (no trailing slash). */
  appPublicUrl: string;
  /** `APP_DEEP_LINK_SCHEME`, e.g. `nova`. */
  deepLinkScheme: string;
}

export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
  /** Every action link contained in the mail (web link first, then deep link). */
  links: string[];
}

/** What a transport actually delivers. `meta` is informational (used by the outbox / logging). */
export interface OutgoingMail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  meta: {
    template: MailTemplate;
    locale: Locale;
    variables: MailVariables;
    links: string[];
  };
}

/** Delivery backend (`console` for dev/tests, `smtp` for production). */
export interface MailTransport {
  readonly name: string;
  send(mail: OutgoingMail): Promise<void>;
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');
