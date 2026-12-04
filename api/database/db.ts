import { db, ensureDatabaseDirectory, configureDatabaseConnection } from './connection.js';
import { runDatabaseMigrations } from './migrations/runner.js';
import { initTables } from './schema.js';
import { runTimeMigrations } from './schema/time-migrations.js';
import { createIndexes } from './schema/indexes.js';
import { apiLogger } from '../observability/logger.js';

export { dbPath, db, SQLITE_BUSY_TIMEOUT_MS, configureDatabaseConnection } from './connection.js';

export async function initDatabase() {
  apiLogger.info({ module: 'database', operation: 'database.initializing', storage: 'libsql' }, 'api.database.initializing');

  // 确保 data 目录存在
  ensureDatabaseDirectory();

  // Give concurrent local SQLite readers/writers a bounded chance to finish
  // before callers fall back to operation-level SQLITE_BUSY retries.
  await configureDatabaseConnection();

  // 启用 WAL 模式，提升并发性能
  await db.execute('PRAGMA journal_mode = WAL');

  // 启用外键约束
  await db.execute('PRAGMA foreign_keys = ON');

  await initTables();
  await runDatabaseMigrations(db);
  await runTimeMigrations();
  await createIndexes();
}

// libsql 直接写文件，不需要手动 save/close
export function saveDatabase() {
  // no-op: libsql 自动持久化
}

export function closeDatabase() {
  // libsql 客户端会自动关闭连接池
  apiLogger.info({ module: 'database', operation: 'database.close_requested' }, 'api.database.close_requested');
}
