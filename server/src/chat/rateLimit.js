import { checkSlidingWindow } from '../shared/rateLimit.js';
import { errors } from '../shared/errors.js';

/**
 * Per-user sliding window limiter for fan chat (default: 5 attempts / 10s).
 * Counts ALL attempts (including rejected abuse) to protect AI moderation quota (PDF p. 14).
 * Fails closed with 503 if Redis is unavailable — never bypasses limiter.
 */
export function createChatRateLimiter({ redisClient, windowMs = 10000, maxRequests = 5 }) {
  return async (req, res, next) => {
    const userId = req.auth?.userId;
    if (!userId) {
      return next(errors.unauthorized('Authentication required', 'MISSING_TOKEN'));
    }

    try {
      const check = await checkSlidingWindow(redisClient, {
        key: `rl:chat:${userId}`,
        windowMs,
        maxRequests,
      });

      res.set('X-RateLimit-Limit', String(maxRequests));
      res.set('X-RateLimit-Remaining', String(check.remaining));

      if (!check.allowed) {
        return next(
          errors.tooManyRequests(
            `Chat limit reached (${maxRequests} messages per ${Math.round(windowMs / 1000)}s). Try again in ${check.retryAfterSeconds}s.`,
            check.retryAfterSeconds
          )
        );
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
