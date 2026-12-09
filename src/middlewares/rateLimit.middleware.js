import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const buildLimiterResponse = (message) => ({
  success: false,
  error: {
    code: 'RATE_LIMITED',
    message,
  },
});

export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: () => (env.NODE_ENV === 'production' ? 300 : 5000),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: buildLimiterResponse('Too many requests from this IP. Please try again later.'),
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: () => {
    if (env.NODE_ENV === 'test' && process.env.ENFORCE_RATE_LIMIT_IN_TEST === '1') {
      return 20;
    }
    return env.NODE_ENV === 'production' ? 20 : 1000;
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: buildLimiterResponse('Too many authentication attempts. Please wait 15 minutes.'),
});

export const uploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: () => (env.NODE_ENV === 'production' ? 60 : 1000),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: buildLimiterResponse('Too many upload requests. Please wait a few minutes and try again.'),
});
