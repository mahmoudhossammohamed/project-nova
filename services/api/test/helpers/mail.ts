import type { OutboxMessage } from '../../src/common/mail';
import type { TestApp } from './test-app';

type Template = NonNullable<Parameters<TestApp['outbox']['find']>[0]>['template'];

/** Waits for the next mail of `template` to `to` and returns it (poll based, no fixed sleeps). */
export function waitForMail(
  ctx: TestApp,
  template: Template,
  to: string,
  count = 1,
): Promise<OutboxMessage> {
  return ctx.outbox.waitFor({ to, template }, { count });
}

/** Raw one-time token of the latest mail of `template` sent to `to`. */
export async function mailToken(
  ctx: TestApp,
  template: Template,
  to: string,
  count = 1,
): Promise<string> {
  const mail = await waitForMail(ctx, template, to, count);
  const token = mail.meta.variables.token;
  if (!token) throw new Error(`Mail ${template} to ${to} carries no token`);
  return token;
}
