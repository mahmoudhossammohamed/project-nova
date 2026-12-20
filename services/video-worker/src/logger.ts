import pino, { type Logger } from 'pino';

export type { Logger };

const hasPrettyPrinter = (): boolean => {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false; // dev dependency; absent from production images
  }
};

export function createLogger(level = 'info', nodeEnv = process.env.NODE_ENV): Logger {
  return pino({
    level,
    base: { service: 'video-worker' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['token', '*.token', 'headers["x-internal-token"]', '*.headers["x-internal-token"]'],
      censor: '[redacted]',
    },
    ...(nodeEnv === 'development' && process.stdout.isTTY && hasPrettyPrinter()
      ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
      : {}),
  });
}

export function silentLogger(): Logger {
  return pino({ level: 'silent' });
}
