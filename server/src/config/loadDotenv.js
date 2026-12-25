import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
const serverEnvPath = path.resolve(__dirname, '../../.env');

// Support both monorepo root `.env` (npm workspaces) and `server/.env`
// Never overrides environment variables already injected by hosting platforms.
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath, override: false });
}
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, override: false });
}
