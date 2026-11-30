import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

const getAccessSecret = () => process.env.JWT_ACCESS_SECRET || env.JWT_ACCESS_SECRET;
const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || env.JWT_REFRESH_SECRET;

/**
 * Generates a short-lived JWT access token for an authenticated user.
 */
export const signAccessToken = (payload) => {
  const secret = getAccessSecret();
  if (!secret) {
    throw new ApiError(500, 'JWT_ACCESS_SECRET is not configured');
  }
  return jwt.sign(payload, secret, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  });
};

/**
 * Generates a refresh JWT token (kept for unit-level compatibility).
 */
export const signRefreshToken = (payload) => {
  const secret = getRefreshSecret();
  if (!secret) {
    throw new ApiError(500, 'JWT_REFRESH_SECRET is not configured');
  }
  return jwt.sign(payload, secret, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
  });
};

/**
 * Verifies an access JWT token and returns its decoded payload.
 */
export const verifyAccessToken = (token) => {
  const secret = getAccessSecret();
  if (!secret) {
    throw new ApiError(500, 'JWT_ACCESS_SECRET is not configured');
  }
  try {
    return jwt.verify(token, secret);
  } catch {
    throw new ApiError(401, 'Invalid or expired access token', { code: 'INVALID_TOKEN' });
  }
};

/**
 * Verifies a refresh JWT token and returns its decoded payload.
 */
export const verifyRefreshToken = (token) => {
  const secret = getRefreshSecret();
  if (!secret) {
    throw new ApiError(500, 'JWT_REFRESH_SECRET is not configured');
  }
  try {
    return jwt.verify(token, secret);
  } catch {
    throw new ApiError(401, 'Invalid or expired refresh token', { code: 'INVALID_REFRESH_TOKEN' });
  }
};

/**
 * Generates a cryptographically secure random opaque token.
 */
export const generateOpaqueToken = (bytes = 48) =>
  crypto.randomBytes(bytes).toString('hex');

/**
 * Produces a deterministic SHA-256 hex digest for secure token storage.
 */
export const hashToken = (rawToken) =>
  crypto.createHash('sha256').update(String(rawToken)).digest('hex');
