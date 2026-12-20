export type StorageErrorCode = 'NOT_FOUND' | 'INVALID_KEY' | 'TOO_LARGE' | 'CONFIG' | 'IO';

/** Base class for every error raised by this package; `code` is stable and safe to branch on. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class StorageObjectNotFoundError extends StorageError {
  readonly key: string;

  constructor(key: string, options?: { cause?: unknown }) {
    super('NOT_FOUND', `Storage object not found: ${key}`, options);
    this.key = key;
  }
}

export class InvalidStorageKeyError extends StorageError {
  constructor(reason: string) {
    super('INVALID_KEY', `Invalid storage key: ${reason}`);
  }
}

export class PayloadTooLargeError extends StorageError {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super('TOO_LARGE', `Object exceeds the maximum allowed size of ${maxBytes} bytes`);
    this.maxBytes = maxBytes;
  }
}

/** Raised by `storageConfigFromEnv` / `createStorageProvider`; lists every problem at once. */
export class StorageConfigError extends StorageError {
  readonly issues: string[];

  constructor(issues: string[]) {
    super('CONFIG', `Invalid storage configuration:\n - ${issues.join('\n - ')}`);
    this.issues = issues;
  }
}

export function isStorageNotFound(err: unknown): err is StorageObjectNotFoundError {
  return err instanceof StorageObjectNotFoundError;
}
