import { ApiError } from '../utils/ApiError.js';

/**
 * Handles requests that do not match any registered Express route.
 */
export const notFoundHandler = (req, _res, next) => {
  next(
    new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`, {
      code: 'ROUTE_NOT_FOUND',
    })
  );
};

export default notFoundHandler;
