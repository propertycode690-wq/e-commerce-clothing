import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

const PREFIX = 'enc:v1';

const resolveMasterKeyMaterial = () => {
  const explicitKey =
    process.env.ENCRYPTION_MASTER_KEY ||
    process.env.CLOUDINARY_ENCRYPTION_KEY ||
    env.ENCRYPTION_MASTER_KEY ||
    env.CLOUDINARY_ENCRYPTION_KEY;

  if (explicitKey && String(explicitKey).trim().length >= 16) {
    return String(explicitKey).trim();
  }

  if (env.NODE_ENV === 'production') {
    throw new ApiError(
      500,
      'ENCRYPTION_MASTER_KEY environment variable is required to store encrypted credentials in production',
      { code: 'MISSING_ENCRYPTION_KEY' }
    );
  }

  const devFallback = process.env.JWT_ACCESS_SECRET || env.JWT_ACCESS_SECRET;
  if (devFallback && devFallback.trim().length >= 16) {
    return devFallback.trim();
  }

  return 'laprimora-local-dev-media-encryption-key';
};

const deriveAes256Key = () =>
  crypto.createHash('sha256').update(resolveMasterKeyMaterial(), 'utf8').digest();

/**
 * Encrypts sensitive secret strings using AES-256-GCM authenticated encryption.
 */
export const encryptSecret = (plaintext) => {
  const value = String(plaintext ?? '');
  if (!value) return null;

  const key = deriveAes256Key();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
};

/**
 * Decrypts AES-256-GCM encrypted strings. Rejects tampered payloads cleanly.
 */
export const decryptSecret = (payload) => {
  if (!payload) return '';
  const raw = String(payload);
  if (!raw.startsWith(`${PREFIX}:`)) {
    throw new ApiError(500, 'Invalid encrypted credential payload format', {
      code: 'DECRYPTION_FAILED',
    });
  }

  const parts = raw.split(':');
  if (parts.length !== 5) {
    throw new ApiError(500, 'Malformed encrypted credential payload', {
      code: 'DECRYPTION_FAILED',
    });
  }

  try {
    const [, , ivB64, tagB64, dataB64] = parts;
    const key = deriveAes256Key();
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(dataB64, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new ApiError(500, 'Unable to decrypt stored media storage secret', {
      code: 'DECRYPTION_FAILED',
    });
  }
};

/**
 * Returns masked display form without leaking full credential values.
 */
export const maskCredential = (value = '') => {
  const str = String(value || '').trim();
  if (!str) return '';
  if (str.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, str.length - 4))}${str.slice(-4)}`;
};
