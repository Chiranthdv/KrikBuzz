import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { loadEnv } from '../../config/env.js';
import { connectMongo, disconnectMongo, ensureAllIndexes } from '../../config/mongo.js';
import { UserModel } from '../../auth/model.js';
import { createAuthMiddleware } from '../../auth/middleware.js';
import { errorHandler } from '../../shared/errors.js';
import { ALL_MODELS } from '../../matches/models.js';

/**
 * Start a disposable local mongod single-node replica set for real transaction/index tests
 * when TEST_MONGODB_URI is not provided.
 */
async function startTempReplicaSet() {
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-rs-'));
  const port = 27091;
  const proc = spawn('mongod', [
    '--dbpath', dbPath,
    '--port', String(port),
    '--bind_ip', '127.0.0.1',
    '--replSet', 'rs0',
    '--quiet',
  ]);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for mongod')), 15000);
    proc.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('Waiting for connections')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        clearTimeout(timer);
        reject(new Error(`mongod exited with code ${code}`));
      }
    });
  });

  const conn = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/admin?directConnection=true`).asPromise();
  await conn.db.admin().command({
    replSetInitiate: {
      _id: 'rs0',
      members: [{ _id: 0, host: `127.0.0.1:${port}` }],
    },
  });

  // Wait until node becomes primary
  for (let i = 0; i < 40; i += 1) {
    const status = await conn.db.admin().command({ hello: 1 });
    if (status.isWritablePrimary) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await conn.close();

  return {
    uri: `mongodb://127.0.0.1:${port}/krikbuzz_test?replicaSet=rs0`,
    async stop() {
      proc.kill('SIGTERM');
      await new Promise((r) => proc.once('exit', r));
      fs.rmSync(dbPath, { recursive: true, force: true });
    },
  };
}

describe('M1 auth & health HTTP contract (integration)', () => {
  let rsHandle = null;
  let app = null;
  let adminProbeApp = null;
  let config = null;

  beforeAll(async () => {
    let mongoUri = process.env.TEST_MONGODB_URI;
    if (!mongoUri) {
      rsHandle = await startTempReplicaSet();
      mongoUri = rsHandle.uri;
    }

    config = loadEnv({
      NODE_ENV: 'test',
      MONGODB_URI: mongoUri,
      REDIS_URL: 'redis://127.0.0.1:6379',
      JWT_SECRET: 'integration-test-secret-minimum-32-chars!',
      BCRYPT_ROUNDS: '4', // Fast hashing in test suite only
      APP_ORIGIN: 'http://localhost:5173',
    });

    await connectMongo(config.MONGODB_URI, { autoIndex: false });
    await ensureAllIndexes(ALL_MODELS);

    app = createApp({ config, redisClient: null });

    const { requireAuth, requireAdmin } = createAuthMiddleware(config);
    adminProbeApp = express();
    adminProbeApp.get('/api/_test/admin-check', requireAuth, requireAdmin, (req, res) => {
      res.status(200).json({ ok: true, user: req.user });
    });
    adminProbeApp.use(errorHandler);
  });

  afterAll(async () => {
    await disconnectMongo();
    if (rsHandle) await rsHandle.stop();
  });

  beforeEach(async () => {
    await UserModel.deleteMany({});
  });

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /api/auth/signup creates fan, ignores role injection, never exposes passwordHash', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: '  Player@Example.COM ',
        password: 'StrongPassword123!',
        name: 'Asha',
        role: 'admin',
      });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user).toMatchObject({
      email: 'player@example.com',
      name: 'Asha',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(res.body.user).not.toHaveProperty('password');

    // Duplicate email (different casing) returns 409
    const dup = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'player@example.com',
        password: 'AnotherPassword123!',
        name: 'Asha Clone',
      });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('POST /api/auth/login validates credentials with generic 401 errors', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'ValidPassword123!',
      name: 'Fan One',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'FAN@example.com',
      password: 'ValidPassword123!',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTypeOf('string');
    expect(ok.body.user.email).toBe('fan@example.com');
    expect(ok.body.user).not.toHaveProperty('passwordHash');

    const wrongPwd = await request(app).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'WrongPassword!',
    });
    const missingUser = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword!',
    });
    expect(wrongPwd.status).toBe(401);
    expect(missingUser.status).toBe(401);
    expect(wrongPwd.body).toEqual(missingUser.body);
  });

  it('enforces server-side DB role check on admin routes (immediate revocation)', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'admin@example.com',
      password: 'AdminPassword123!',
      name: 'Match Admin',
    });
    const token = signup.body.token;
    const userId = signup.body.user.id;

    // Missing token -> 401
    const unauth = await request(adminProbeApp).get('/api/_test/admin-check');
    expect(unauth.status).toBe(401);

    // Fan token -> 403
    const denied = await request(adminProbeApp)
      .get('/api/_test/admin-check')
      .set('Authorization', `Bearer ${token}`);
    expect(denied.status).toBe(403);

    // Promote user directly in DB -> immediate access even with existing token
    await UserModel.findByIdAndUpdate(userId, { role: 'admin' });
    const allowed = await request(adminProbeApp)
      .get('/api/_test/admin-check')
      .set('Authorization', `Bearer ${token}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.user.role).toBe('admin');

    // Demote user -> immediate denial even before JWT expires
    await UserModel.findByIdAndUpdate(userId, { role: 'fan' });
    const revoked = await request(adminProbeApp)
      .get('/api/_test/admin-check')
      .set('Authorization', `Bearer ${token}`);
    expect(revoked.status).toBe(403);
  });
});
