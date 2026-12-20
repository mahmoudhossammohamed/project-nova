# Notifications & push

Module: `services/api/src/modules/notifications`; port: `src/common/notifications-port`.

## Producing

Any module injects the `NOTIFICATIONS_PORT` token and calls
`notify({ type, recipientId, actorId?, entityType?, entityId?, data? })`. It never throws (failures are logged), so it
cannot break the triggering request. `NotificationsService.doNotify` applies, in order:

1. **Self suppression** – `actorId === recipientId` ⇒ nothing.
2. Recipient must exist and be active.
3. **Block suppression** – blocked either way ⇒ nothing. Listing/counting also hides notifications of actors blocked
   later, or no longer active.
4. **Preferences** per group (`likes, comments, followers, mentions, messages, projects, system`; type → group map is
   `NOTIFICATION_TYPE_GROUP` in shared-contracts), each with `inApp` and `push`. Both off ⇒ nothing.
5. **In-app**: row created (deduped for `likes`: same actor+type+entity never notifies twice, so like/unlike spam is
   harmless), then `notification:new` and `notification:unread-count` are emitted to `user:<id>`.
6. **Push** (if `push` on): job on the `push` queue.

Chat messages do not create notification rows; `notifyMessagePush` sends a push only when the recipient is offline and
`messages.push` is on.

## REST

`GET /notifications` (cursor, `unreadOnly`, `type`), `GET /notifications/unread-count`, `POST /notifications/:id/read`
(idempotent), `POST /notifications/read-all`, `DELETE /notifications/:id`, `GET|PATCH /me/notification-preferences`
(partial merge per group/channel). All own-data only.

## Push delivery

`PushProvider` interface (`send(tokens, message) → { successCount, failureCount, invalidTokens }`):

- `FcmPushProvider` when `FCM_SERVICE_ACCOUNT_JSON` or `FCM_SERVICE_ACCOUNT_PATH` is set. `firebase-admin` is an
  optional dependency, imported lazily on first send; multicast batches of 500.
- `NoopPushProvider` otherwise: pushes are logged at debug level, nothing is delivered.

`PushService.enqueue` adds a BullMQ `send-push` job (`PUSH_QUEUE_ENABLED=false` delivers inline); `PushProcessor`
consumes it. Tokens reported `not-registered` / `invalid-registration-token` / `invalid-argument` are deleted from
`device_tokens`. Other errors are only logged.

**Verification status:** the FCM provider is unit-tested against a fake messaging client only; it has never been
exercised against real Firebase credentials. Do that in staging before relying on it.

## Env

`FCM_SERVICE_ACCOUNT_JSON`, `FCM_SERVICE_ACCOUNT_PATH`, `PUSH_QUEUE_ENABLED` (default `true`).
