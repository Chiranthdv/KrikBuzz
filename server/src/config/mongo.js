import mongoose from 'mongoose';
import { logger } from '../shared/logger.js';

mongoose.set('strictQuery', true);

export async function connectMongo(uri, { autoIndex = false } = {}) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  mongoose.set('autoIndex', autoIndex);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 25,
  });

  logger.info('Connected to MongoDB', {
    db: mongoose.connection.name,
    readyState: mongoose.connection.readyState,
  });

  return mongoose.connection;
}

export async function disconnectMongo() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
  }
}

/**
 * Explicitly install and verify indexes for all registered Mongoose models
 * before admitting HTTP/WS traffic (per spec p. 8).
 */
export async function ensureAllIndexes(models) {
  for (const model of models) {
    await model.createIndexes();
  }
  logger.info('Verified MongoDB indexes', {
    models: models.map((m) => m.modelName),
  });
}

/**
 * Run a callback inside a MongoDB multi-document transaction.
 * Mongoose's `session.withTransaction` automatically retries transient
 * transaction errors and write conflicts with a fresh transaction attempt.
 */
export async function withTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      }
    );
    return result;
  } finally {
    await session.endSession();
  }
}
