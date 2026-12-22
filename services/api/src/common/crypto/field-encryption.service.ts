import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { AppConfigService } from '../../config';

const FORMAT = 'enc1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Why a stored value could not be decrypted (never includes the ciphertext or key material). */
export class DecryptionError extends Error {}

/**
 * Application-level encryption of sensitive columns (MFA secrets, phone numbers) with AES-256-GCM.
 *
 * Stored format: `enc1:<keyId>:<iv>:<ciphertext||tag>` (base64url). The key id selects the key, so the
 * keys can be rotated: encrypt with the FIRST configured key, decrypt with any configured key, and run
 * `rotate()` over old rows to move them to the active key. The `purpose` is authenticated as AAD, so a
 * ciphertext copied into another column/purpose fails to decrypt.
 *
 * `blindIndex()` is a keyed HMAC for equality lookups / uniqueness of encrypted values (e.g. phone numbers).
 */
@Injectable()
export class FieldEncryptionService {
  constructor(private readonly config: AppConfigService) {}

  encrypt(plaintext: string, purpose: string): string {
    const { activeKeyId, keys } = this.config.encryption;
    const key = keys.find((entry) => entry.id === activeKeyId)!.key;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(purpose, 'utf8'));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const payload = Buffer.concat([body, cipher.getAuthTag()]);
    return [FORMAT, activeKeyId, iv.toString('base64url'), payload.toString('base64url')].join(':');
  }

  decrypt(stored: string, purpose: string): string {
    const parts = stored.split(':');
    if (parts.length !== 4 || parts[0] !== FORMAT) throw new DecryptionError('unsupported format');
    const [, keyId, ivEncoded, payloadEncoded] = parts as [string, string, string, string];
    const entry = this.config.encryption.keys.find((candidate) => candidate.id === keyId);
    if (!entry) throw new DecryptionError(`unknown key id "${keyId}"`);
    const iv = Buffer.from(ivEncoded, 'base64url');
    const payload = Buffer.from(payloadEncoded, 'base64url');
    if (iv.length !== IV_BYTES || payload.length < TAG_BYTES) {
      throw new DecryptionError('malformed ciphertext');
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', entry.key, iv);
      decipher.setAAD(Buffer.from(purpose, 'utf8'));
      decipher.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
      return Buffer.concat([
        decipher.update(payload.subarray(0, payload.length - TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new DecryptionError('authentication failed');
    }
  }

  /** `true` when `stored` was written with a key other than the active one. */
  needsRotation(stored: string): boolean {
    return stored.split(':')[1] !== this.config.encryption.activeKeyId;
  }

  /** Re-encrypts a stored value with the active key. */
  rotate(stored: string, purpose: string): string {
    return this.encrypt(this.decrypt(stored, purpose), purpose);
  }

  /** Deterministic keyed hash for equality lookups; the plaintext is normalised by the caller. */
  blindIndex(value: string, purpose: string): string {
    return createHmac('sha256', this.config.encryption.blindIndexKey)
      .update(`${purpose}\0${value}`)
      .digest('hex');
  }
}
