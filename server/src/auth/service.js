import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { UserModel, toPublicUser } from './model.js';
import { errors } from '../shared/errors.js';
import { normalizeEmail } from '../shared/validation.js';

export const JWT_ALGORITHM = 'HS256';

export function signAuthToken(user, { jwtSecret, jwtExpiresIn = '1h' }) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
    },
    jwtSecret,
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: jwtExpiresIn,
    }
  );
}

export function verifyAuthToken(token, jwtSecret) {
  try {
    const payload = jwt.verify(token, jwtSecret, {
      algorithms: [JWT_ALGORITHM],
    });
    if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string') {
      throw new Error('Missing sub claim');
    }
    return payload;
  } catch {
    throw errors.unauthorized('Invalid or expired authentication token', 'INVALID_TOKEN');
  }
}

export function createAuthService(config) {
  const bcryptRounds = config.BCRYPT_ROUNDS ?? 12;
  const jwtSecret = config.JWT_SECRET;
  const jwtExpiresIn = config.JWT_EXPIRES_IN ?? '1h';

  return {
    async signup({ email, password, name }) {
      const emailNormalized = normalizeEmail(email);
      const passwordHash = await bcrypt.hash(password, bcryptRounds);

      try {
        // Role is always forced to 'fan' server-side; client role fields are ignored.
        const user = await UserModel.create({
          emailNormalized,
          name: name.trim(),
          passwordHash,
          role: 'fan',
        });

        const token = signAuthToken(user, { jwtSecret, jwtExpiresIn });
        return { token, user: toPublicUser(user) };
      } catch (err) {
        if (err?.code === 11000) {
          throw errors.conflict('An account with this email already exists', 'EMAIL_EXISTS');
        }
        throw err;
      }
    },

    async login({ email, password }) {
      const emailNormalized = normalizeEmail(email);
      const user = await UserModel.findOne({ emailNormalized }).select('+passwordHash').lean();

      // Use generic error for both missing user and wrong password to prevent enumeration.
      if (!user) {
        throw errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        throw errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
      }

      const token = signAuthToken(user, { jwtSecret, jwtExpiresIn });
      return { token, user: toPublicUser(user) };
    },
  };
}
