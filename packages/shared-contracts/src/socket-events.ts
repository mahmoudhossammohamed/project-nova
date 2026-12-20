/** Socket.IO protocol for namespace `/realtime`. See docs/api/API_CONTRACT.md §4. */
export const REALTIME_NAMESPACE = '/realtime';

export const ClientEvents = {
  MESSAGE_SEND: 'message:send',
  CONVERSATION_READ: 'conversation:read',
  TYPING_START: 'typing:start',
  TYPING_STOP: 'typing:stop',
  PRESENCE_WATCH: 'presence:watch',
} as const;

export const ServerEvents = {
  MESSAGE_NEW: 'message:new',
  MESSAGE_STATUS: 'message:status',
  MESSAGE_DELETED: 'message:deleted',
  CONVERSATION_UPDATED: 'conversation:updated',
  TYPING: 'typing',
  PRESENCE_UPDATE: 'presence:update',
  NOTIFICATION_NEW: 'notification:new',
  NOTIFICATION_UNREAD_COUNT: 'notification:unread-count',
  UNREAD_UPDATE: 'unread:update',
} as const;

export type MessageTypeName =
  | 'TEXT'
  | 'IMAGE'
  | 'VIDEO'
  | 'SHARED_VIDEO'
  | 'SHARED_PROJECT'
  | 'SHARED_PROFILE';

export interface SendMessagePayload {
  conversationId: string;
  clientMessageId: string;
  type: MessageTypeName;
  body?: string;
  uploadId?: string;
  sharedVideoId?: string;
  sharedProjectId?: string;
  sharedUserId?: string;
  replyToId?: string;
}

export type SocketAck<T = Record<string, never>> =
  | ({ ok: true } & T)
  | { ok: false; code: string; message: string };

export interface MessageStatusEvent {
  conversationId: string;
  messageIds: string[];
  status: 'DELIVERED' | 'READ';
  at: string;
}

export interface TypingEvent {
  conversationId: string;
  userId: string;
  isTyping: boolean;
}

export interface PresenceEvent {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
}
