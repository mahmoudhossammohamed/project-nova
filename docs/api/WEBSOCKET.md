# Realtime protocol (Socket.IO)

Binding summary lives in `API_CONTRACT.md` §4; this document is the full protocol. Types: `@nova/shared-contracts`
(`socket-events.ts`). Implementation: `services/api/src/modules/messaging` (gateway) and `src/common/realtime`.

## Connecting

```ts
import { io } from 'socket.io-client';
const socket = io(`${API_PUBLIC_URL}/realtime`, {
  transports: ['websocket'],
  auth: { token: accessToken }, // never in the query string
});
socket.on('connect_error', (e) => e.message === 'unauthorized' && refreshTokenThenReconnect());
```

- Namespace `/realtime`, path `/socket.io`.
- The handshake verifies the access JWT **and** loads the user: missing/expired/invalid token, a deleted, banned or
  restricted account → `connect_error` with message `unauthorized`.
- An expired access token on a live socket is not re-checked per frame, but user status is re-checked on every
  authorised event. A ban/deletion disconnects the user's sockets (`RealtimeService.disconnectUser`).
- Every socket joins the room `user:<userId>`. **Deviation:** there are no server-side conversation rooms. Events are
  fanned out to the `user:<id>` room of each verified participant, so membership is always checked per event and a
  user removed from a conversation cannot receive anything.
- Scaling: `@socket.io/redis-adapter` (the adapter owns its two Redis connections). Presence lives in Redis.

## Acknowledgements

Every client → server event takes an ack callback:
`{ ok: true, ...data } | { ok: false, code, message }`. Codes: `VALIDATION_FAILED`, `UNAUTHORIZED`, `NOT_FOUND`
(also used for "not a member" – no existence leak), `MESSAGING_NOT_ALLOWED` (privacy / block), `RATE_LIMITED`,
`CONFLICT`, `INTERNAL_ERROR`.

## Client → server

### `message:send`

```jsonc
{
  "conversationId": "…",
  "clientMessageId": "6f1c…uuid",
  "type": "TEXT",
  "body": "hello",
  "replyToId": null,
}
```

`type`: `TEXT | IMAGE | VIDEO | SHARED_VIDEO | SHARED_PROJECT | SHARED_PROFILE`. IMAGE/VIDEO use `uploadId` (a
completed `chat` upload; claimed into PRIVATE media, URLs are signed at read time); shared types use
`sharedVideoId` / `sharedProjectId` / `sharedUserId` (re-authorised for each **reader**, a message may show as
"unavailable" for one participant and normally for the other).

Persistence first: the message is stored, then acked, then fanned out.

```jsonc
// ack
{ "ok": true, "message": { "id": "…", "clientMessageId": "6f1c…", "status": "SENT", … }, "duplicate": false }
```

`clientMessageId` is the idempotency key per (conversation, sender): a retry returns the original message with
`duplicate: true` and emits nothing again. Sending to a conversation un-hides it for every participant.
Sending requires `whoCanMessage` (EVERYONE/FOLLOWING/NOBODY) of the recipient and no block either way; otherwise
`MESSAGING_NOT_ALLOWED`.

### `conversation:read`

`{ "conversationId": "…", "upToMessageId": "…"? }` → `{ ok: true, unreadCount: 0 }`. Marks the other party's
messages READ (up to the given message, default all), zeroes the stored unread counter (transactional) and emits
`message:status` (`READ`) to the sender plus `unread:update` to the reader's other devices.
Equivalent REST: `POST /conversations/:id/read`.

### `typing:start` / `typing:stop`

`{ "conversationId": "…" }`. The peer receives `typing`; the server emits `isTyping:false` itself 6 s after the last
`typing:start` (instance-local timer) and on disconnect.

### `presence:watch`

`{ "userIds": ["…"] }` (≤ 100) → `{ ok: true, presence: PresenceEvent[] }`, then live `presence:update`. **Deviation:**
only users sharing a conversation with the caller or followed by the caller can be watched; others are omitted.
Users with `showActivityStatus = false` always appear offline with `lastSeenAt: null`.
Presence: Redis key per connection with TTL 60 s, refreshed by a 20 s heartbeat; the user is offline when the last
connection goes away or expires.

## Server → client

| Event                       | Payload                                                           | Notes                                                                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message:new`               | `MessageView`                                                     | Emitted **with ack** (4 s timeout). The client calls the ack callback ⇒ message becomes `DELIVERED` and the sender gets `message:status`. Own other devices receive it too. |
| `message:status`            | `{ conversationId, messageIds, status: "DELIVERED"\|"READ", at }` | To the sender.                                                                                                                                                              |
| `message:deleted`           | `{ conversationId, messageId, scope: "ME"\|"EVERYONE" }`          | `ME` only to the deleting user's devices.                                                                                                                                   |
| `conversation:updated`      | `ConversationView`                                                | Last message / unread changed, hidden conversation re-appearing.                                                                                                            |
| `typing`                    | `{ conversationId, userId, isTyping }`                            | Auto-expires after 6 s.                                                                                                                                                     |
| `presence:update`           | `{ userId, online, lastSeenAt }`                                  | Honours `showActivityStatus`.                                                                                                                                               |
| `notification:new`          | `NotificationView`                                                | See `docs/architecture/NOTIFICATIONS.md`.                                                                                                                                   |
| `notification:unread-count` | `{ count }`                                                       |                                                                                                                                                                             |
| `unread:update`             | `{ total }`                                                       | Total unread chat messages.                                                                                                                                                 |

```ts
socket.on('message:new', (message, ack) => {
  store(message);
  ack();
});
```

## Offline & reconnect

Offline recipients keep `SENT`. On the next connect the server sends the backlog (each `message:new` with ack ⇒
`DELIVERED`, then `message:status` to the senders). While offline an FCM push is queued if a device token exists and
`notificationPreferences.messages.push` allows. Clients should additionally call `GET /conversations` after
reconnecting. Messages survive an API restart (persistence first).

## REST counterparts

`/conversations`, `/conversations/:id/messages` (cursor pages honouring `clearedAt` and per-user deletions),
`DELETE /conversations/:id` (hide + clear for me), `DELETE …/messages/:id?scope=me|everyone` (everyone: sender only,
within 48 h, leaves a tombstone; else `MESSAGE_NOT_DELETABLE`). See `API_CONTRACT.md` §3.7.

## Privacy

Moderators and admins have **no** access to message content. Search (`GET /conversations?q=`) is scoped to the
caller's own conversations.
