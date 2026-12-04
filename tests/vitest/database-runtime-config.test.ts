import { describe, expect, it } from 'vitest';
import {
  readDatabaseRuntimeConfig,
  resolveBackupLockPath,
  resolveDatabasePath,
} from '../../api/config/database-runtime.js';

describe('database runtime configuration', () => {
  it('uses the working-directory database when no path is configured', () => {
    expect(resolveDatabasePath(readDatabaseRuntimeConfig({}), '/srv/xmt')).toBe('/srv/xmt/data/xmt.db');
  });

  it('keeps XMT_DB_PATH priority and trims configured database paths', () => {
    const config = readDatabaseRuntimeConfig({
      XMT_DB_PATH: '  data/primary.db  ',
      DATABASE_PATH: '/srv/legacy.db',
      DATABASE_URL: 'file:/srv/url.db',
    });
    expect(resolveDatabasePath(config, '/srv/xmt')).toBe('/srv/xmt/data/primary.db');
    expect(resolveDatabasePath({ ...config, xmtDbPath: undefined }, '/srv/xmt')).toBe('/srv/legacy.db');
  });

  it('uses file URLs as a fallback and ignores non-file URLs', () => {
    expect(resolveDatabasePath(readDatabaseRuntimeConfig({ DATABASE_URL: ' file:relative.db ' }), '/srv/xmt'))
      .toBe('/srv/xmt/relative.db');
    expect(resolveDatabasePath(readDatabaseRuntimeConfig({ DATABASE_URL: 'https://db.example/xmt' }), '/srv/xmt'))
      .toBe('/srv/xmt/data/xmt.db');
  });

  it('preserves the dedicated lock override and legacy XMT_DB_PATH fallback', () => {
    expect(resolveBackupLockPath(readDatabaseRuntimeConfig({ XMT_BACKUP_LOCK_PATH: '/run/xmt.lock' }), '/srv/xmt'))
      .toBe('/run/xmt.lock');
    expect(resolveBackupLockPath(readDatabaseRuntimeConfig({
      XMT_DB_PATH: 'data/custom.db',
      DATABASE_PATH: '/srv/ignored.db',
    }), '/srv/xmt')).toBe('data/.xmt-backup.lock');
  });
});
