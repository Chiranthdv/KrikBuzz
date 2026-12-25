import { describe, it, expect } from 'vitest';
import jwt from 'jsonwebtoken';
import { loadEnv } from '../../config/env.js';
import { signAuthToken, verifyAuthToken } from '../../auth/service.js';
import {
  normalizeEmail,
  parseSinceCursor,
  passwordSchema,
  predictionBucketSchema,
  signupSchema,
} from '../../shared/validation.js';
import { errorHandler, errors } from '../../shared/errors.js';

describe('env configuration validation', () => {
  const baseEnv = {
    NODE_ENV: 'development',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/krikbuzz?replicaSet=rs0',
    REDIS_URL: 'redis://127.0.0.1:6379',
    JWT_SECRET: 'super-secret-dev-key-123456',
  };

  it('parses valid config and freezes result', () => {
    const cfg = loadEnv(baseEnv);
    expect(cfg.PORT).toBe(4000);
    expect(cfg.BALL_INTERVAL_MS).toBe(2500);
    expect(cfg.ALLOWED_ORIGINS).toEqual(['http://localhost:5173']);
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it('rejects weak JWT_SECRET or placeholder in production without leaking secret', () => {
    const weakProd = { ...baseEnv, NODE_ENV: 'production', JWT_SECRET: 'short-but-16-chars!' };
    expect(() => loadEnv(weakProd)).toThrow(/at least 32 characters/);
    try {
      loadEnv(weakProd);
    } catch (err) {
      expect(err.message).not.toContain(weakProd.JWT_SECRET);
    }

    const placeholder = {
      ...baseEnv,
      NODE_ENV: 'production',
      JWT_SECRET: 'replace-with-at-least-32-random-characters-secret',
    };
    expect(() => loadEnv(placeholder)).toThrow(/placeholder/);
  });
});

describe('validation helpers', () => {
  it('normalizes email and strips injected role from signup schema', () => {
    expect(normalizeEmail('  Fan@Example.COM ')).toBe('fan@example.com');
    const parsed = signupSchema.parse({
      email: '  Fan@Example.COM ',
      password: 'StrongPassword123!',
      name: '  Asha  ',
      role: 'admin',
    });
    expect(parsed.email).toBe('fan@example.com');
    expect(parsed.name).toBe('Asha');
    expect(parsed).not.toHaveProperty('role');
  });

  it('enforces bcrypt 72 UTF-8 byte password ceiling and min length 8', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('a'.repeat(72)).success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(73)).success).toBe(false);
    // Multi-byte emoji: 19 emojis * 4 bytes = 76 bytes > 72
    expect(passwordSchema.safeParse('🏏'.repeat(19)).success).toBe(false);
  });

  it('validates prediction bucket strings strictly as ASCII hyphens', () => {
    expect(predictionBucketSchema.safeParse('0-5').success).toBe(true);
    expect(predictionBucketSchema.safeParse('6-10').success).toBe(true);
    expect(predictionBucketSchema.safeParse('11+').success).toBe(true);
    expect(predictionBucketSchema.safeParse('0–5').success).toBe(false);
    expect(predictionBucketSchema.safeParse('12+').success).toBe(false);
  });

  it('validates since cursor safely', () => {
    expect(parseSinceCursor(undefined)).toBe(0);
    expect(parseSinceCursor('')).toBe(0);
    expect(parseSinceCursor('0')).toBe(0);
    expect(parseSinceCursor('103')).toBe(103);
    expect(() => parseSinceCursor('-1')).toThrow();
    expect(() => parseSinceCursor('1.5')).toThrow();
    expect(() => parseSinceCursor('abc')).toThrow();
    expect(() => parseSinceCursor('99999999999999999999')).toThrow();
  });
});

describe('JWT algorithm allowlist & error format', () => {
  const secret = 'unit-test-secret-value-at-least-32-chars';

  it('signs and verifies HS256 token and rejects tampered or wrong-alg tokens', () => {
    const token = signAuthToken({ _id: 'user-1', role: 'fan' }, { jwtSecret: secret });
    const payload = verifyAuthToken(token, secret);
    expect(payload.sub).toBe('user-1');
    expect(payload.role).toBe('fan');

    const wrongSecret = `${secret}-other`;
    expect(() => verifyAuthToken(token, wrongSecret)).toThrow();

    const noneToken = jwt.sign({ sub: 'user-1', role: 'admin' }, '', { algorithm: 'none' });
    expect(() => verifyAuthToken(noneToken, secret)).toThrow();
  });

  it('formats uniform { error: { code, message } } responses and Retry-After header', () => {
    const headers = {};
    let statusCode = null;
    let body = null;
    const res = {
      set: (k, v) => {
        headers[k] = v;
      },
      status: (code) => {
        statusCode = code;
        return {
          json: (payload) => {
            body = payload;
          },
        };
      },
    };

    errorHandler(errors.tooManyRequests('Slow down', 7), {}, res, () => {});
    expect(statusCode).toBe(429);
    expect(headers['Retry-After']).toBe('7');
    expect(body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Slow down',
      },
    });
  });
});
