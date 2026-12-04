import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { getDatabasePath, getDatabaseUrl } from './path.js';

export const dbPath = getDatabasePath();
const dbDir = path.dirname(dbPath);

export function ensureDatabaseDirectory() {
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
}

ensureDatabaseDirectory();

// libsql 客户端 - 直接读写 SQLite 文件，不需要手动持久化
export const db = createClient({
  url: getDatabaseUrl(),
});

export const SQLITE_BUSY_TIMEOUT_MS = 5_000;

export async function configureDatabaseConnection() {
  await db.execute('PRAGMA busy_timeout = ' + SQLITE_BUSY_TIMEOUT_MS);
  await db.execute('PRAGMA synchronous = NORMAL');
}
