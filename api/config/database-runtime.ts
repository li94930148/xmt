import path from 'node:path';

export type DatabaseRuntimeConfig = {
  xmtDbPath: string | undefined;
  legacyDatabasePath: string | undefined;
  databaseUrl: string | undefined;
  backupLockPath: string | undefined;
};

export function readDatabaseRuntimeConfig(env: NodeJS.ProcessEnv = process.env): DatabaseRuntimeConfig {
  return {
    xmtDbPath: env.XMT_DB_PATH,
    legacyDatabasePath: env.DATABASE_PATH,
    databaseUrl: env.DATABASE_URL,
    backupLockPath: env.XMT_BACKUP_LOCK_PATH,
  };
}

function pathFromDatabaseUrl(databaseUrl: string): string {
  return databaseUrl.startsWith('file:') ? databaseUrl.slice('file:'.length) : '';
}

export function resolveDatabasePath(
  config: DatabaseRuntimeConfig,
  cwd = process.cwd(),
  defaultPath = path.join(cwd, 'data', 'xmt.db'),
): string {
  const configuredPath = config.xmtDbPath?.trim()
    || config.legacyDatabasePath?.trim()
    || pathFromDatabaseUrl(config.databaseUrl?.trim() || '');

  if (!configuredPath) return defaultPath;
  return path.isAbsolute(configuredPath) ? configuredPath : path.resolve(cwd, configuredPath);
}

export function resolveBackupLockPath(config: DatabaseRuntimeConfig, cwd = process.cwd()): string {
  return config.backupLockPath
    || path.join(path.dirname(config.xmtDbPath || path.join(cwd, 'data/xmt.db')), '.xmt-backup.lock');
}
