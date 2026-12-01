import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-minimum-32-chars';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-minimum-32-chars';
});

import { ApiError } from '../../src/utils/ApiError.js';
import { ApiResponse } from '../../src/utils/ApiResponse.js';
import { comparePassword, hashPassword } from '../../src/utils/password.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../src/utils/jwt.js';
import { buildPaginationMeta, parsePagination } from '../../src/utils/pagination.js';
import { decryptSecret, encryptSecret, maskCredential } from '../../src/utils/encryption.js';
import { extractCloudinaryPublicId } from '../../src/services/cloudinary.service.js';

describe('Backend core utilities', () => {
  it('constructs ApiError with statusCode, code, and details', () => {
    const err = new ApiError(422, 'Validation failed', {
      code: 'VALIDATION_ERROR',
      details: [{ field: 'email', message: 'Invalid email' }],
    });

    expect(err).toBeInstanceOf(Error);
    expect(err.statusCode).toBe(422);
    expect(err.message).toBe('Validation failed');
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.details).toHaveLength(1);
  });

  it('sends standardized ApiResponse payload', () => {
    let sentStatus = null;
    let sentBody = null;
    const mockRes = {
      status(code) {
        sentStatus = code;
        return this;
      },
      json(payload) {
        sentBody = payload;
        return this;
      },
    };

    ApiResponse.send(mockRes, 200, 'Fetched', { ok: true }, { page: 1 });

    expect(sentStatus).toBe(200);
    expect(sentBody).toEqual({
      success: true,
      message: 'Fetched',
      data: { ok: true },
      meta: { page: 1 },
    });
  });

  it('hashes and verifies passwords with bcryptjs', async () => {
    const hash = await hashPassword('StrongPass@123');
    expect(hash).not.toBe('StrongPass@123');
    expect(await comparePassword('StrongPass@123', hash)).toBe(true);
    expect(await comparePassword('WrongPass@123', hash)).toBe(false);
  });

  it('signs and verifies access and refresh JWT tokens', () => {
    const payload = { sub: 'usr_1', role: 'Admin' };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    expect(verifyAccessToken(accessToken).sub).toBe('usr_1');
    expect(verifyRefreshToken(refreshToken).role).toBe('Admin');
  });

  it('parses and clamps pagination parameters and builds metadata', () => {
    const parsed = parsePagination({ page: '2', limit: '25' });
    expect(parsed).toEqual({ page: 2, limit: 25, skip: 25 });

    const meta = buildPaginationMeta({ page: 2, limit: 25, total: 60 });
    expect(meta).toEqual({
      page: 2,
      limit: 25,
      total: 60,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: true,
    });
  });

  it('encrypts, decrypts, and masks credentials using AES-256-GCM and rejects tampering', () => {
    const encrypted = encryptSecret('super_secret_cloudinary_key_99');
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toContain('super_secret_cloudinary_key_99');
    expect(decryptSecret(encrypted)).toBe('super_secret_cloudinary_key_99');
    expect(maskCredential('1234567890abcd')).toBe('••••••••abcd');

    const tampered = `${encrypted.slice(0, -2)}AA`;
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('extracts Cloudinary public_id safely from secure URLs only', () => {
    expect(
      extractCloudinaryPublicId(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1732981234/laprimora/sample_look.webp'
      )
    ).toBe('laprimora/sample_look');
    expect(extractCloudinaryPublicId('/uploads/local-file.png')).toBeNull();
  });
});
