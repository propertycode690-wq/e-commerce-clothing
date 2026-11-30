import { env } from '../config/env.js';

/**
 * Centralized Express error handler converting operational and unexpected
 * errors into a consistent JSON error envelope.
 */
export const errorHandler = (err, _req, res, _next) => {
  let statusCode = err.statusCode || err.status || 500;
  let code = err.code || 'INTERNAL_SERVER_ERROR';
  let message = err.message || 'Internal server error';
  const details = err.details || null;

  // Handle malformed JSON bodies from express.json()
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON payload';
  }

  // Handle Multer upload errors cleanly
  if (err.name === 'MulterError') {
    statusCode = 400;
    code = 'UPLOAD_ERROR';
    message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds maximum allowed size (5 MB)'
      : err.message;
  }

  if (env.NODE_ENV !== 'test' && statusCode >= 500) {
    console.error('[Server Error]', err);
  }

  const payload = {
    success: false,
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      ...(env.NODE_ENV === 'development' && statusCode >= 500 ? { stack: err.stack } : {}),
    },
  };

  return res.status(statusCode).json(payload);
};

export default errorHandler;
