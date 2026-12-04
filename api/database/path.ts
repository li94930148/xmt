import path from 'path';
import { readDatabaseRuntimeConfig, resolveDatabasePath } from '../config/database-runtime.js';

const DEFAULT_DB_PATH = path.join(process.cwd(), 'data', 'xmt.db');

export function getDatabasePath() {
  return resolveDatabasePath(readDatabaseRuntimeConfig(), process.cwd(), DEFAULT_DB_PATH);
}

export function getDatabaseUrl() {
  return `file:${getDatabasePath()}`;
}
