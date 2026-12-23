import {
  CircuitBreaker,
  CircuitOpenError,
  TimeoutError,
  backoffDelay,
  retryWithBackoff,
  withTimeout,
} from './resilience';

describe('withTimeout', () => {
  it('returns the result of fast work', async () => {
    await expect(withTimeout('op', 1000, async () => 42)).resolves.toBe(42);
  });

  it('rejects with TimeoutError and aborts the signal when work is too slow', async () => {
    let aborted = false;
    const slow = (signal: AbortSignal) =>
      new Promise<number>((resolve) => {
        signal.addEventListener('abort', () => (aborted = true));
        setTimeout(() => resolve(1), 200);
      });
    await expect(withTimeout('rank', 10, slow)).rejects.toBeInstanceOf(TimeoutError);
    expect(aborted).toBe(true);
  });

  it('propagates errors of the work itself', async () => {
    await expect(
      withTimeout('op', 1000, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});

describe('retryWithBackoff', () => {
  const noSleep = jest.fn(async () => undefined);

  it('retries until success and uses jittered exponential delays', async () => {
    let calls = 0;
    const result = await retryWithBackoff(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('transient');
        return 'ok';
      },
      { attempts: 5, baseDelayMs: 100, maxDelayMs: 1000, sleep: noSleep, random: () => 0.5 },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(noSleep.mock.calls).toEqual([[50], [100]]);
  });

  it('stops on non-retryable errors and after the last attempt', async () => {
    let calls = 0;
    await expect(
      retryWithBackoff(
        async () => {
          calls += 1;
          throw new Error('fatal');
        },
        { attempts: 4, baseDelayMs: 1, maxDelayMs: 1, sleep: noSleep, retryOn: () => false },
      ),
    ).rejects.toThrow('fatal');
    expect(calls).toBe(1);

    calls = 0;
    await expect(
      retryWithBackoff(
        async () => {
          calls += 1;
          throw new Error('always');
        },
        { attempts: 3, baseDelayMs: 1, maxDelayMs: 1, sleep: noSleep },
      ),
    ).rejects.toThrow('always');
    expect(calls).toBe(3);
  });

  it('caps the backoff ceiling', () => {
    expect(backoffDelay(20, 100, 2000, () => 0.999)).toBeLessThan(2000);
    expect(backoffDelay(0, 100, 2000, () => 0)).toBe(0);
  });
});

describe('CircuitBreaker', () => {
  const fail = async () => {
    throw new Error('down');
  };

  it('opens after the threshold, fails fast, then half-opens after the reset timeout', async () => {
    let now = 0;
    const states: string[] = [];
    const breaker = new CircuitBreaker('ranking', {
      failureThreshold: 2,
      resetTimeoutMs: 1000,
      now: () => now,
      onStateChange: (s) => states.push(s),
    });

    await expect(breaker.execute(fail)).rejects.toThrow('down');
    expect(breaker.state).toBe('closed');
    await expect(breaker.execute(fail)).rejects.toThrow('down');
    expect(breaker.state).toBe('open');

    const work = jest.fn(async () => 'x');
    await expect(breaker.execute(work)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(work).not.toHaveBeenCalled();

    now = 1000;
    expect(breaker.state).toBe('half-open');
    await expect(breaker.execute(work)).resolves.toBe('x');
    expect(breaker.state).toBe('closed');
    expect(states).toEqual(['open', 'half-open', 'closed']);
  });

  it('re-opens when the half-open trial fails and allows only one trial at a time', async () => {
    let now = 0;
    const breaker = new CircuitBreaker('x', {
      failureThreshold: 1,
      resetTimeoutMs: 10,
      now: () => now,
    });
    await expect(breaker.execute(fail)).rejects.toThrow();
    now = 10;

    let release!: () => void;
    const trial = breaker.execute(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );
    await expect(breaker.execute(async () => 1)).rejects.toBeInstanceOf(CircuitOpenError);
    release();
    await trial;
    expect(breaker.state).toBe('closed');

    await expect(breaker.execute(fail)).rejects.toThrow();
    now = 20;
    await expect(breaker.execute(fail)).rejects.toThrow('down');
    expect(breaker.state).toBe('open');
  });

  it('resets the failure count after a success', async () => {
    const breaker = new CircuitBreaker('x', { failureThreshold: 2, resetTimeoutMs: 10 });
    await expect(breaker.execute(fail)).rejects.toThrow();
    await breaker.execute(async () => 1);
    await expect(breaker.execute(fail)).rejects.toThrow();
    expect(breaker.state).toBe('closed');
  });
});
