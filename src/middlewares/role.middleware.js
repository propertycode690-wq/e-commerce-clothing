import { hasRolePermission } from '../services/rbac.service.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Restricts route access to users matching one of the allowed security roles
 * (Admin, Manager, Staff, Customer).
 */
export const requireRole = (...allowedRoles) => (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, 'Authentication required', { code: 'UNAUTHORIZED' }));
  }

  if (!allowedRoles.includes(req.user.role)) {
    return next(
      new ApiError(403, 'You do not have permission to perform this action', {
        code: 'FORBIDDEN',
      })
    );
  }

  return next();
};

/**
 * Restricts route access based on the database-backed RolePermission matrix
 * for a given functionKey (e.g. 'products', 'users_roles') or routePath.
 */
export const requirePermission = (functionKeyOrPath) => async (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, 'Authentication required', { code: 'UNAUTHORIZED' }));
  }

  try {
    const allowed = await hasRolePermission(req.user.role, functionKeyOrPath);
    if (!allowed) {
      return next(
        new ApiError(403, 'Your role does not have permission for this module', {
          code: 'FORBIDDEN',
        })
      );
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

export default requireRole;
