import { Logger, type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { AppConfigService } from '../../config';

/**
 * Socket.IO server factory: CORS from `CORS_ORIGINS` and the Redis adapter, so events reach sockets
 * connected to any API instance. Register it with `app.useWebSocketAdapter(new RealtimeIoAdapter(app))`.
 * The adapter's pub/sub connections are owned here and closed after the server (so the disconnects
 * triggered by shutdown can still unsubscribe).
 */
export class RealtimeIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RealtimeIoAdapter.name);
  private readonly connections: Redis[] = [];

  constructor(private readonly context: INestApplicationContext) {
    super(context);
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>): Server {
    const config = this.context.get(AppConfigService);
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: config.corsOrigins, methods: ['GET', 'POST'] },
    } as ServerOptions) as Server;
    const connect = () => {
      const connection = new Redis(config.redis.url, { maxRetriesPerRequest: null });
      connection.on('error', (err: Error) => this.logger.warn(`Redis error: ${err.message}`));
      this.connections.push(connection);
      return connection;
    };
    server.adapter(createAdapter(connect(), connect()));
    return server;
  }

  override async dispose(): Promise<void> {
    await super.dispose();
    for (const connection of this.connections.splice(0)) connection.disconnect();
  }
}
