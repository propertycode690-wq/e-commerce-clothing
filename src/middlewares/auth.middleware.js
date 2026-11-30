import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { verifyAccessToken } from '../utils/jwt.js';

const extractBearerToken = (authHeader = '') => {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
};

/**
 * Verifies the Bearer JWT access token, validates live DB user status/role,
 * and attaches up-to-date user identity to req.user.
 */
export const requireAuth = async (req, _res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    return next(new ApiError(401, 'Authentication required', { code: 'UNAUTHORIZED' }));
  }

  try {
    const decoded = verifyAccessToken(token);
    const userId = decoded.sub || decoded.id;
    if (!userId) {
      return next(new ApiError(401, 'Invalid token subject', { code: 'INVALID_TOKEN' }));
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        department: true,
        avatarUrl: true,
        status: true,
      },
    });

    if (!user) {
      return next(new ApiError(401, 'Authenticated user not found', { code: 'UNAUTHORIZED' }));
    }

    if (user.status !== 'Active') {
      return next(
        new ApiError(403, `Account is ${user.status.toLowerCase()}. Access denied.`, {
          code: 'ACCOUNT_INACTIVE',
        })
      );
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
};

/**
 * Attaches req.user when a valid Bearer token for an Active user is present,
 * without blocking unauthenticated requests.
 */
export const optionalAuth = async (req, _res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const decoded = verifyAccessToken(token);
    const userId = decoded.sub || decoded.id;
    if (!userId) {
      req.user = null;
      return next();
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
      },
    });

    req.user = user && user.status === 'Active' ? user : null;
  } catch {
    req.user = null;
  }

  return next();
};
