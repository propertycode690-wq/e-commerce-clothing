import { env } from './env.js';

const normalizeOrigin = (value = '') => value.trim().replace(/\/+$/, '');

const LIVE_FRONTEND_ORIGINS = [
  'https://la-primora.netlify.app',
  'https://laprimora.in',
  'https://www.laprimora.in',
];

const buildAllowedOrigins = () => {
  const configured = `${env.FRONTEND_URL || ''},${env.CORS_ORIGINS || ''}`
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  if (env.NODE_ENV === 'production') {
    const siteOrigin = env.SITE_URL ? normalizeOrigin(env.SITE_URL) : '';
    const defaults = [...LIVE_FRONTEND_ORIGINS, ...(siteOrigin ? [siteOrigin] : [])];
    return Array.from(new Set([...configured.filter((o) => !o.includes('localhost')), ...defaults]));
  }

  return Array.from(new Set([...configured, ...LIVE_FRONTEND_ORIGINS]));
};

const allowedOrigins = buildAllowedOrigins();

/**
 * CORS configuration restricting access to configured frontend origins
 * while allowing cookies/Authorization headers for JWT & refresh flows.
 */
export const corsOptions = {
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
    return callback(corsError);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-guest-session'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 86400,
};

export default corsOptions;
