/**
 * Operational API Error class for consistent HTTP error responses.
 */
export class ApiError extends Error {
  constructor(statusCode = 500, message = 'Internal server error', options = {}) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = options.code || ApiError.defaultCode(statusCode);
    this.details = options.details || null;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }

  static defaultCode(statusCode) {
    const map = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'VALIDATION_ERROR',
      429: 'RATE_LIMITED',
      501: 'NOT_IMPLEMENTED',
      503: 'SERVICE_UNAVAILABLE',
    };
    return map[statusCode] || 'INTERNAL_SERVER_ERROR';
  }
}

export default ApiError;
