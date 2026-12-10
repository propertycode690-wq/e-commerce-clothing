import { env } from './env.js';

export const normalizeOrigin = (value = '') => String(value).trim().replace(/\/+$/, '');

export const buildAllowedOrigins = (customOrigins = []) => {
  const fromCustom = (Array.isArray(customOrigins) ? customOrigins : [])
    .map(normalizeOrigin)
    .filter(Boolean);

  const explicitEnvOrigins = `${process.env.FRONTEND_URL || ''},${env.CORS_ORIGINS || ''}`
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  if (env.NODE_ENV === 'production') {
    const siteOrigin = env.SITE_URL ? normalizeOrigin(env.SITE_URL) : '';
    const defaults = siteOrigin ? [siteOrigin] : [];
    if (siteOrigin === 'https://laprimora.in') {
      defaults.push('https://www.laprimora.in');
    }
    return Array.from(
      new Set([
        ...fromCustom,
        ...explicitEnvOrigins.filter((o) => !o.includes('localhost')),
        ...defaults,
      ])
    );
  }

  const testFallback =
    env.NODE_ENV === 'test' && env.FRONTEND_URL
      ? env.FRONTEND_URL.split(',').map(normalizeOrigin).filter(Boolean)
      : [];

  return Array.from(new Set([...fromCustom, ...explicitEnvOrigins, ...testFallback]));
};

/**
 * Creates Express CORS options from a centralized origin list + optional env overrides.
 */
export const createCorsOptions = (customOrigins = []) => {
  const allowedOrigins = buildAllowedOrigins(customOrigins);

  return {
    origin(origin, callback) {
      // Allow non-browser requests (curl, server-to-server, Supertest) with no Origin header
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(normalizeOrigin(origin))) {
        return callback(null, true);
      }

      const corsError = new Error(`Origin ${origin} is not allowed by CORS policy`);
      corsError.statusCode = 403;
      corsError.code = 'CORS_NOT_ALLOWED';
      return callback(corsError);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-guest-session'],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 86400,
  };
};

export const corsOptions = createCorsOptions();

export default corsOptions;
