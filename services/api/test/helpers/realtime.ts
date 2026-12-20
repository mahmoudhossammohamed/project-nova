import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import type { TestApp } from './test-app';

export interface TestSocket {
  socket: Socket;
  /** Events received so far, in order. */
  received: Array<{ event: string; payload: unknown }>;
  /** Resolves with the next (or an already received, not yet consumed) matching event. */
  next<T = any>(event: string, predicate?: (payload: T) => boolean, timeoutMs?: number): Promise<T>;
  /** Emits with an acknowledgement. */
  emit<T = any>(event: string, payload?: unknown): Promise<T>;
  close(): void;
}

/** Starts the HTTP server on a random port (once) and returns the base URL. */
export async function listen(ctx: TestApp): Promise<string> {
  const server = ctx.app.getHttpServer() as import('node:http').Server;
  if (!server.listening) await ctx.app.listen(0, '127.0.0.1');
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

/**
 * Connects a client to `/realtime`. `autoAck` (default true) acknowledges `message:new`, like a real
 * client does; pass `false` to simulate a client that never acks.
 */
export async function connect(
  url: string,
  token: string | undefined,
  options: { autoAck?: boolean } = {},
): Promise<TestSocket> {
  const socket = io(`${url}/realtime`, {
    transports: ['websocket'],
    auth: token === undefined ? {} : { token },
    reconnection: false,
    forceNew: true,
  });
  const received: TestSocket['received'] = [];
  const waiters: Array<() => void> = [];
  socket.onAny((event: string, payload: unknown, ack?: unknown) => {
    received.push({ event, payload });
    if (event === 'message:new' && typeof ack === 'function' && options.autoAck !== false) {
      (ack as () => void)();
    }
    waiters.splice(0).forEach((wake) => wake());
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (err) => reject(err));
  });
  const consumed = new Set<number>();
  const api: TestSocket = {
    socket,
    received,
    async next(event, predicate, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const index = received.findIndex(
          (r, i) =>
            !consumed.has(i) && r.event === event && (!predicate || predicate(r.payload as never)),
        );
        if (index >= 0) {
          consumed.add(index);
          return received[index]!.payload as never;
        }
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`timed out waiting for "${event}"`);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, left);
          waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    },
    emit: (event, payload) => socket.timeout(5000).emitWithAck(event, payload) as Promise<never>,
    close: () => void socket.close(),
  };
  return api;
}

/** Connection attempt that is expected to be refused: resolves with the `connect_error` message. */
export function connectRefused(url: string, token: string | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = io(`${url}/realtime`, {
      transports: ['websocket'],
      auth: token === undefined ? {} : { token },
      reconnection: false,
      forceNew: true,
    });
    socket.once('connect', () => {
      socket.close();
      reject(new Error('connection was accepted'));
    });
    socket.once('connect_error', (err) => {
      socket.close();
      resolve(err.message);
    });
  });
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
