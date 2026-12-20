/** Result envelope returned by every server action (serialisable, safe for client components). */
export interface ActionError {
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
  requestId?: string;
}

export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: ActionError };

export const actionOk = <T = void>(data?: T): ActionResult<T> => ({
  ok: true,
  data: data as T,
});

export const actionFail = (error: ActionError): ActionResult<never> => ({ ok: false, error });
