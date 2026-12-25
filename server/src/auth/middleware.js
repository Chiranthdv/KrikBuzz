import { UserModel, toPublicUser } from './model.js';
import { verifyAuthToken } from './service.js';
import { errors } from '../shared/errors.js';

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1].trim()) {
    return null;
  }
  return parts[1].trim();
}

export function createAuthMiddleware(config) {
  const jwtSecret = config.JWT_SECRET;

  function requireAuth(req, _res, next) {
    const token = extractBearerToken(req);
    if (!token) {
      return next(errors.unauthorized('Missing bearer token', 'MISSING_TOKEN'));
    }
    try {
      const payload = verifyAuthToken(token, jwtSecret);
      req.auth = {
        userId: payload.sub,
        tokenRole: payload.role,
      };
      return next();
    } catch (err) {
      return next(err);
    }
  }

  /**
   * Optional auth for endpoints like POST /ask that accept anonymous traffic
   * with a stricter IP quota while attributing authenticated callers by user ID.
   */
  function optionalAuth(req, _res, next) {
    const token = extractBearerToken(req);
    if (!token) {
      req.auth = null;
      return next();
    }
    try {
      const payload = verifyAuthToken(token, jwtSecret);
      req.auth = {
        userId: payload.sub,
        tokenRole: payload.role,
      };
      return next();
    } catch (err) {
      return next(err);
    }
  }

  /**
   * Always reload current role from MongoDB for admin-only routes so
   * demoted/deleted users lose privilege immediately (PDF p. 14).
   */
  async function requireAdmin(req, _res, next) {
    if (!req.auth?.userId) {
      return next(errors.unauthorized('Authentication required', 'MISSING_TOKEN'));
    }
    try {
      const user = await UserModel.findById(req.auth.userId).lean();
      if (!user) {
        return next(errors.unauthorized('User account no longer exists', 'INVALID_TOKEN'));
      }
      if (user.role !== 'admin') {
        return next(errors.forbidden('Admin role required', 'FORBIDDEN'));
      }
      req.user = toPublicUser(user);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  return { requireAuth, optionalAuth, requireAdmin };
}
