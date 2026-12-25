import { ZodError } from 'zod';
import { logger } from './logger.js';

export class AppError extends Error {
  constructor(status, code, message, { retryAfterSeconds } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const errors = {
  badRequest: (message = 'Invalid request', code = 'BAD_REQUEST') =>
    new AppError(400, code, message),
  unauthorized: (message = 'Authentication required', code = 'UNAUTHORIZED') =>
    new AppError(401, code, message),
  forbidden: (message = 'Insufficient permissions', code = 'FORBIDDEN') =>
    new AppError(403, code, message),
  notFound: (message = 'Resource not found', code = 'NOT_FOUND') =>
    new AppError(404, code, message),
  conflict: (message = 'Request conflicts with current state', code = 'CONFLICT') =>
    new AppError(409, code, message),
  unprocessable: (message = 'Content rejected', code = 'UNPROCESSABLE_ENTITY') =>
    new AppError(422, code, message),
  tooManyRequests: (
    message = 'Rate limit exceeded',
    retryAfterSeconds = 10,
    code = 'RATE_LIMITED'
  ) => new AppError(429, code, message, { retryAfterSeconds }),
  serviceUnavailable: (
    message = 'Service temporarily unavailable',
    code = 'SERVICE_UNAVAILABLE'
  ) => new AppError(503, code, message),
};

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route not found: ${req.method} ${req.originalUrl}`,
    },
  });
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    if (err.retryAfterSeconds != null) {
      res.set('Retry-After', String(Math.ceil(err.retryAfterSeconds)));
    }
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  if (err instanceof ZodError) {
    const message = err.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message,
      },
    });
  }

  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(400).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds allowed size',
      },
    });
  }

  if (err?.code === 11000) {
    return res.status(409).json({
      error: {
        code: 'DUPLICATE_KEY',
        message: 'Resource already exists',
      },
    });
  }

  logger.error('Unhandled request error', {
    requestId: req?.requestId,
    method: req?.method,
    path: req?.originalUrl,
    err,
  });

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred',
    },
  });
}
