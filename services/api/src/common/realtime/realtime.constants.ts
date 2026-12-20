/** Room every authenticated socket of a user joins; all per-user fan-out goes through it. */
export const userRoom = (userId: string): string => `user:${userId}`;

/** Room of sockets that asked to watch a user's presence (`presence:watch`). */
export const presenceRoom = (userId: string): string => `presence:${userId}`;

/** A presence entry expires after this long without a heartbeat (crashed instances disappear by themselves). */
export const PRESENCE_TTL_MS = 60_000;
/** How often connected sockets refresh their presence entry. */
export const PRESENCE_HEARTBEAT_MS = 20_000;
/** How long the server waits for a client acknowledgement of an event emitted with ack. */
export const DELIVERY_ACK_TIMEOUT_MS = 4_000;
