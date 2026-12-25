import { z } from 'zod';

const booleanFromString = z.preprocess((val) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return val;
}, z.boolean());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required').default('redis://127.0.0.1:6379'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().min(1).default('1h'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  SIMULATOR_ENABLED: booleanFromString.default(true),
  WORKER_ENABLED: booleanFromString.default(true),
  BALL_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(2500),
  IDLE_PAUSE_MS: z.coerce.number().int().min(0).max(3600000).default(90000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(10000),
  ASK_RATE_LIMIT_ANON_MAX: z.coerce.number().int().min(1).default(5),
  ASK_RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(15),
  ASK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL: z.string().default('openai/gpt-oss-20b'),
  LLM_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
});

/**
 * Parse and validate environment configuration at boot.
 * Never prints secret values in validation errors.
 */
export function loadEnv(source = process.env) {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const config = parsed.data;
  if (config.NODE_ENV === 'production' && config.JWT_SECRET.length < 32) {
    throw new Error(
      'Invalid environment configuration: JWT_SECRET must be at least 32 characters in production'
    );
  }

  if (
    config.NODE_ENV === 'production' &&
    config.JWT_SECRET.includes('replace-with')
  ) {
    throw new Error(
      'Invalid environment configuration: JWT_SECRET must not use the example placeholder in production'
    );
  }

  const allowedOrigins = config.APP_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return Object.freeze({
    ...config,
    ALLOWED_ORIGINS: Object.freeze(allowedOrigins),
  });
}
