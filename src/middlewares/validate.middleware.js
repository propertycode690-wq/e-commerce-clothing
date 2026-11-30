import { ApiError } from '../utils/ApiError.js';

/**
 * Validates req.body, req.query, and/or req.params against Zod schemas.
 */
export const validate = (schemas = {}) => (req, _res, next) => {
  const targets = ['params', 'query', 'body'];
  const details = [];

  for (const target of targets) {
    const schema = schemas[target];
    if (!schema) continue;

    const result = schema.safeParse(req[target]);
    if (!result.success) {
      for (const issue of result.error.issues) {
        details.push({
          location: target,
          field: issue.path.join('.') || target,
          message: issue.message,
        });
      }
    } else {
      req[target] = result.data;
    }
  }

  if (details.length > 0) {
    return next(
      new ApiError(422, 'Request validation failed', {
        code: 'VALIDATION_ERROR',
        details,
      })
    );
  }

  return next();
};

export default validate;
