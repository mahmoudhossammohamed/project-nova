import { spawn } from 'node:child_process';
import { AbortedError, TransientProcessingError } from '../errors';

export interface RunOptions {
  /** Kill the process (SIGKILL after a SIGTERM grace) when this many ms elapsed. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Called for every complete line written to stdout. */
  onStdoutLine?: (line: string) => void;
  /** Bytes of stdout / stderr retained in the result (tail). Default 64 KiB. */
  captureBytes?: number;
  /** Written to stdin then closed (ffprobe/ffmpeg normally get no stdin). */
  stdin?: Buffer;
}

export interface RunResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const KILL_GRACE_MS = 3000;

/**
 * Runs a binary with an argument array (never through a shell). Resolves with the exit status instead of
 * throwing for non-zero exits so callers can classify failures; rejects only for spawn errors, timeouts
 * and aborts.
 */
export function runProcess(bin: string, args: string[], options: RunOptions): Promise<RunResult> {
  const capture = options.captureBytes ?? 64 * 1024;
  return new Promise<RunResult>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new AbortedError());
      return;
    }
    const child = spawn(bin, args, {
      stdio: [options.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let pending = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const tail = (current: string, chunk: string): string => {
      const next = current + chunk;
      return next.length > capture ? next.slice(next.length - capture) : next;
    };

    const kill = (): void => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS).unref();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    timer.unref();

    const onAbort = (): void => {
      aborted = true;
      kill();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      fn();
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout = tail(stdout, chunk);
      if (options.onStdoutLine) {
        pending += chunk;
        let idx: number;
        while ((idx = pending.indexOf('\n')) >= 0) {
          options.onStdoutLine(pending.slice(0, idx).trimEnd());
          pending = pending.slice(idx + 1);
        }
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = tail(stderr, chunk);
    });

    child.on('error', (err) => {
      finish(() =>
        reject(
          new TransientProcessingError(`Failed to start ${bin}: ${err.message}`, { cause: err }),
        ),
      );
    });
    child.on('close', (exitCode, signal) => {
      finish(() => {
        if (aborted) reject(new AbortedError());
        else resolve({ exitCode, signal, stdout, stderr, timedOut });
      });
    });

    if (options.stdin && child.stdin) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(options.stdin);
    }
  });
}
