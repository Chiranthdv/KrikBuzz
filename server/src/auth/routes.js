import { Router } from 'express';
import { createAuthService } from './service.js';
import { loginSchema, signupSchema, validateBody } from '../shared/validation.js';
import { createIpRateLimiter } from '../shared/rateLimit.js';

export function createAuthRouter({ config, redisClient }) {
  const router = Router();
  const authService = createAuthService(config);

  const authRateLimiter = redisClient
    ? createIpRateLimiter({
        redisClient,
        prefix: 'auth',
        windowMs: config.AUTH_RATE_LIMIT_WINDOW_MS,
        maxRequests: config.AUTH_RATE_LIMIT_MAX,
        failOpen: false,
      })
    : (_req, _res, next) => next();

  router.post(
    '/signup',
    authRateLimiter,
    validateBody(signupSchema),
    async (req, res, next) => {
      try {
        const result = await authService.signup(req.validatedBody);
        return res.status(201).json(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  router.post(
    '/login',
    authRateLimiter,
    validateBody(loginSchema),
    async (req, res, next) => {
      try {
        const result = await authService.login(req.validatedBody);
        return res.status(200).json(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}
