import crypto from 'node:crypto';
import { errors } from './errors.js';
import { logger } from './logger.js';

/**
 * Atomic Redis Lua sliding-window rate limiter (PDF p. 14).
 * Uses Redis TIME (server clock), removes expired entries, checks ZCARD,
 * and records every attempt (including rejected requests when called before
 * downstream validation/moderation) so provider quotas are protected.
 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local maxRequests = tonumber(ARGV[2])
local member = ARGV[3]

local t = redis.call('TIME')
local nowMs = (tonumber(t[1]) * 1000) + math.floor(tonumber(t[2]) / 1000)
local cutoff = nowMs - windowMs

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)

if count >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if #oldest == 2 then
    retryAfterMs = math.max(100, (tonumber(oldest[2]) + windowMs) - nowMs)
  end
  redis.call('PEXPIRE', key, windowMs)
  return {0, count, retryAfterMs}
end

redis.call('ZADD', key, nowMs, member)
redis.call('PEXPIRE', key, windowMs)
return {1, count + 1, 0}
`;

/**
 * Evaluate a single sliding-window rate limit check against Redis.
 * Fails closed (throws 503) if Redis is unavailable (PDF p. 14).
 */
export async function checkSlidingWindow(redisClient, { key, windowMs, maxRequests }) {
  if (!redisClient || !redisClient.isOpen || redisClient.isReady === false) {
    throw errors.serviceUnavailable('Rate limiter temporarily unavailable', 'RATE_LIMITER_UNAVAILABLE');
  }

  const member = `${Date.now()}-${crypto.randomUUID()}`;
  try {
    const result = await redisClient.eval(SLIDING_WINDOW_LUA, {
      keys: [key],
      arguments: [String(windowMs), String(maxRequests), member],
    });
    const allowed = Number(result[0]) === 1;
    const count = Number(result[1]);
    const retryAfterMs = Number(result[2]);
    return {
      allowed,
      count,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  } catch (err) {
    logger.error('Redis rate limiter evaluation failed', { key, err });
    throw errors.serviceUnavailable('Rate limiter temporarily unavailable', 'RATE_LIMITER_UNAVAILABLE');
  }
}

export function createIpRateLimiter({ redisClient, prefix, windowMs, maxRequests, failOpen = false }) {
  return async (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    try {
      const check = await checkSlidingWindow(redisClient, {
        key: `rl:${prefix}:${ip}`,
        windowMs,
        maxRequests,
      });
      res.set('X-RateLimit-Limit', String(maxRequests));
      res.set('X-RateLimit-Remaining', String(check.remaining));
      if (!check.allowed) {
        return next(
          errors.tooManyRequests(
            `Too many requests. Try again in ${check.retryAfterSeconds}s.`,
            check.retryAfterSeconds
          )
        );
      }
      return next();
    } catch (err) {
      if (failOpen) {
        logger.warn('Rate limiter unavailable; allowing auth request in fail-open mode', {
          prefix,
        });
        return next();
      }
      return next(err);
    }
  };
}
