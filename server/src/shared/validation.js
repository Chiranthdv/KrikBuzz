import { z } from 'zod';
import { errors } from './errors.js';

export const BCRYPT_MAX_BYTES = 72;

export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

export const emailSchema = z
  .string()
  .trim()
  .min(3, 'Email is required')
  .max(254, 'Email is too long')
  .email('Invalid email address')
  .transform((v) => v.toLowerCase());

export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Name must be between 1 and 80 characters')
  .max(80, 'Name must be between 1 and 80 characters');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((val) => Buffer.byteLength(val, 'utf8') <= BCRYPT_MAX_BYTES, {
    message: `Password must not exceed ${BCRYPT_MAX_BYTES} UTF-8 bytes`,
  });

export const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: nameSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
});

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);

export const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'matchId is required')
  .max(64, 'matchId is too long')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid matchId format');

/**
 * Parse a `since` query parameter. Missing/undefined means 0.
 * Rejects negative, fractional, non-numeric, or unsafe integers.
 */
export function parseSinceCursor(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return 0;
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw errors.badRequest('since must be a non-negative integer', 'INVALID_CURSOR');
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    throw errors.badRequest('since must be a non-negative integer', 'INVALID_CURSOR');
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw errors.badRequest('since must be a safe non-negative integer', 'INVALID_CURSOR');
  }
  return num;
}

export function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return next(parsed.error);
    }
    req.validatedBody = parsed.data;
    return next();
  };
}
