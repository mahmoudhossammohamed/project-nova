import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { DELIVERY_ACK_TIMEOUT_MS, userRoom } from './realtime.constants';

/**
 * Server-side handle to the `/realtime` namespace for modules that must push events to users
 * (notifications, messaging, moderation). The gateway attaches the namespace at start-up; without it
 * (e.g. a process that does not serve websockets) every call is a safe no-op.
 *
 * Emission goes through the Socket.IO Redis adapter, so it reaches sockets on every API instance.
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private namespace: Namespace | null = null;

  /** Emits after shutdown started must not touch the (closing) Redis adapter. */
  onModuleDestroy(): void {
    this.namespace = null;
  }

  attach(namespace: Namespace): void {
    this.namespace = namespace;
  }

  /** Sockets connected to this instance (not cluster-wide). */
  get connectionCount(): number {
    return this.namespace?.sockets.size ?? 0;
  }

  get attached(): boolean {
    return this.namespace !== null;
  }

  /** Fire-and-forget emit to every socket of a user (optionally except one socket id). */
  emitToUser(userId: string, event: string, payload: unknown, exceptSocketId?: string): void {
    if (!this.namespace) return;
    try {
      const target = this.namespace.to(userRoom(userId));
      (exceptSocketId ? target.except(exceptSocketId) : target).emit(event, payload);
    } catch (err) {
      this.logger.warn(`emit ${event} failed: ${(err as Error).message}`);
    }
  }

  emitToRoom(room: string, event: string, payload: unknown): void {
    if (!this.namespace) return;
    try {
      this.namespace.to(room).emit(event, payload);
    } catch (err) {
      this.logger.warn(`emit ${event} failed: ${(err as Error).message}`);
    }
  }

  /**
   * Emits with acknowledgement and resolves `true` when at least one socket of the user (on any instance)
   * acknowledged within the timeout – i.e. the event was really received by a client.
   */
  async emitToUserWithAck(
    userId: string,
    event: string,
    payload: unknown,
    timeoutMs: number = DELIVERY_ACK_TIMEOUT_MS,
  ): Promise<boolean> {
    if (!this.namespace) return false;
    try {
      const responses = await this.namespace
        .to(userRoom(userId))
        .timeout(timeoutMs)
        .emitWithAck(event, payload);
      return (responses as unknown[]).length > 0;
    } catch (err) {
      // On timeout socket.io rejects but still reports the clients that did answer.
      const responses = (err as { responses?: unknown[] }).responses;
      return Array.isArray(responses) && responses.length > 0;
    }
  }

  /** Disconnects every socket of a user on every instance (ban, suspension, session revocation). */
  disconnectUser(userId: string): void {
    if (!this.namespace) return;
    try {
      this.namespace.in(userRoom(userId)).disconnectSockets(true);
    } catch (err) {
      this.logger.warn(`disconnectUser failed: ${(err as Error).message}`);
    }
  }
}
