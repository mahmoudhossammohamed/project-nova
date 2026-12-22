/** A delivery backend for text messages (`console` for development/tests, `twilio` for production). */
export interface SmsTransport {
  readonly name: string;
  /** `to` is an E.164 number. Throws when the provider rejects the message. */
  send(to: string, body: string): Promise<void>;
}

export const SMS_TRANSPORT = Symbol('SMS_TRANSPORT');

export interface SmsMessage {
  to: string;
  body: string;
  sentAt: Date;
}
