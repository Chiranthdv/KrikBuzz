import '../config/loadDotenv.js';
import bcrypt from 'bcrypt';
import { connectMongo, disconnectMongo, ensureAllIndexes } from '../config/mongo.js';
import { UserModel } from '../auth/model.js';
import { ALL_MODELS } from '../matches/models.js';
import { normalizeEmail, passwordSchema, nameSchema, emailSchema } from '../shared/validation.js';
import { logger } from '../shared/logger.js';

async function seedAdmin() {
  const mongoUri = process.env.MONGODB_URI;
  const rawEmail = process.env.ADMIN_EMAIL;
  const rawPassword = process.env.ADMIN_PASSWORD;
  const rawName = process.env.ADMIN_NAME || 'Match Admin';
  const bcryptRounds = Number(process.env.BCRYPT_ROUNDS || 12);

  if (!mongoUri || !rawEmail || !rawPassword) {
    throw new Error('MONGODB_URI, ADMIN_EMAIL, and ADMIN_PASSWORD must be set to seed admin');
  }

  const email = emailSchema.parse(rawEmail);
  const password = passwordSchema.parse(rawPassword);
  const name = nameSchema.parse(rawName);
  const emailNormalized = normalizeEmail(email);

  await connectMongo(mongoUri, { autoIndex: false });
  await ensureAllIndexes(ALL_MODELS);

  const passwordHash = await bcrypt.hash(password, bcryptRounds);
  const existing = await UserModel.findOne({ emailNormalized });

  if (existing) {
    existing.role = 'admin';
    existing.name = name;
    existing.passwordHash = passwordHash;
    await existing.save();
    logger.info('Updated existing admin account', { userId: existing._id, role: existing.role });
  } else {
    const created = await UserModel.create({
      emailNormalized,
      name,
      passwordHash,
      role: 'admin',
    });
    logger.info('Seeded new admin account', { userId: created._id, role: created.role });
  }
}

seedAdmin()
  .catch((err) => {
    logger.error('Admin seed failed', { err });
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectMongo();
  });
