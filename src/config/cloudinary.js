import { v2 as cloudinary } from 'cloudinary';
import { cloudinaryEnvStatus, env } from './env.js';

let initialized = false;
let lastInitSignature = null;

/**
 * Initializes the singleton Cloudinary v2 client once when all required
 * credentials are available. Never logs sensitive credentials.
 */
export const initCloudinary = () => {
  if (!cloudinaryEnvStatus.configured) {
    initialized = false;
    lastInitSignature = null;
    return {
      initialized: false,
      configured: false,
      incomplete: cloudinaryEnvStatus.incomplete,
      missingKeys: cloudinaryEnvStatus.missingKeys,
    };
  }

  const signature = `${env.CLOUDINARY_CLOUD_NAME}:${env.CLOUDINARY_API_KEY.length}:${env.CLOUDINARY_API_SECRET.length}`;
  if (initialized && lastInitSignature === signature) {
    return {
      initialized: true,
      configured: true,
      incomplete: false,
      missingKeys: [],
    };
  }

  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  initialized = true;
  lastInitSignature = signature;

  return {
    initialized: true,
    configured: true,
    incomplete: false,
    missingKeys: [],
  };
};

// Initialize eagerly on module load if credentials are configured
initCloudinary();

export const getCloudinaryClient = () => {
  const state = initCloudinary();
  if (!state.configured || !state.initialized) {
    return null;
  }
  return cloudinary;
};

export const getCloudinaryStatus = () => ({
  configured: cloudinaryEnvStatus.configured,
  incomplete: cloudinaryEnvStatus.incomplete,
  missingKeys: [...cloudinaryEnvStatus.missingKeys],
  initialized,
  folder: cloudinaryEnvStatus.folder,
  secure: true,
});

const classifyCloudinaryPingError = (err) => {
  const httpCode = err?.http_code || err?.error?.http_code || err?.statusCode;
  const rawCode = String(err?.code || '').toUpperCase();
  const rawMsg = String(err?.message || err?.error?.message || '').toLowerCase();

  if (httpCode === 401 || httpCode === 403 || rawMsg.includes('invalid signature') || rawMsg.includes('unknown api_key')) {
    return {
      code: 'CLOUDINARY_AUTH_ERROR',
      message: 'Cloudinary authentication failed. Verify cloud name, API key, and API secret.',
    };
  }

  if (
    rawCode === 'ETIMEDOUT' ||
    rawCode === 'ESOCKETTIMEDOUT' ||
    rawMsg.includes('timeout') ||
    rawMsg.includes('timed out')
  ) {
    return {
      code: 'CLOUDINARY_TIMEOUT',
      message: 'Cloudinary connectivity check timed out.',
    };
  }

  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENETUNREACH'].includes(rawCode)) {
    return {
      code: 'CLOUDINARY_NETWORK_ERROR',
      message: 'Unable to reach Cloudinary API over the network.',
    };
  }

  return {
    code: 'CLOUDINARY_PING_FAILED',
    message: 'Cloudinary connectivity verification failed.',
  };
};

/**
 * Safely verifies connectivity with Cloudinary via `api.ping()` without
 * mutating any assets or exposing credentials.
 */
export const verifyCloudinaryConnection = async ({ timeoutMs = 6000 } = {}) => {
  const state = initCloudinary();
  if (!state.configured) {
    return {
      connected: false,
      configured: false,
      incomplete: state.incomplete,
      missingKeys: [...state.missingKeys],
      code: state.incomplete ? 'CLOUDINARY_INCOMPLETE_CONFIG' : 'CLOUDINARY_NOT_CONFIGURED',
      error: state.incomplete
        ? `Incomplete Cloudinary configuration. Missing: ${state.missingKeys.join(', ')}`
        : 'Cloudinary credentials are not configured.',
    };
  }

  let timer;
  try {
    const pingResult = await Promise.race([
      cloudinary.api.ping(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error('Cloudinary ping timed out');
          timeoutErr.code = 'ETIMEDOUT';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);

    return {
      connected: pingResult?.status === 'ok',
      configured: true,
      incomplete: false,
      status: pingResult?.status || 'ok',
      error: null,
    };
  } catch (err) {
    const classified = classifyCloudinaryPingError(err);
    return {
      connected: false,
      configured: true,
      incomplete: false,
      code: classified.code,
      error: classified.message,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export { cloudinary };
export default cloudinary;
