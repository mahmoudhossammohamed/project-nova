import { StorageError, type StorageProvider } from '@nova/storage';
import { AbortedError, TransientProcessingError, errorMessage } from '../errors';

export interface UploadItem {
  key: string;
  filePath: string;
  contentType: string;
  cacheControl: string;
  sizeBytes: number;
}

export interface UploadOptions {
  concurrency?: number;
  signal?: AbortSignal;
  /** Called after each finished object with bytes uploaded so far / total bytes. */
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
}

/** Uploads files with bounded concurrency; any failure is reported as retryable. */
export async function uploadAll(
  storage: StorageProvider,
  items: UploadItem[],
  options: UploadOptions = {},
): Promise<void> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const total = items.reduce((sum, item) => sum + item.sizeBytes, 0);
  let uploaded = 0;
  let next = 0;
  let failure: unknown;

  const runner = async (): Promise<void> => {
    while (failure === undefined) {
      if (options.signal?.aborted) {
        failure = new AbortedError();
        return;
      }
      const index = next++;
      if (index >= items.length) return;
      const item = items[index];
      try {
        const { sizeBytes } = await storage.upload(item.key, item.filePath, item.contentType, {
          cacheControl: item.cacheControl,
        });
        uploaded += sizeBytes;
        options.onProgress?.(uploaded, total);
      } catch (err) {
        failure ??= err;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runner));
  if (failure !== undefined) {
    if (failure instanceof AbortedError || failure instanceof TransientProcessingError)
      throw failure;
    throw new TransientProcessingError(`Upload failed: ${errorMessage(failure)}`, {
      cause: failure,
    });
  }
}

export function isStorageNotFound(err: unknown): boolean {
  return err instanceof StorageError && err.code === 'NOT_FOUND';
}
