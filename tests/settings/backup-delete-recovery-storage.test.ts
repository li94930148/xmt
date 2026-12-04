import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  clearBackupDeleteRecovery,
  persistBackupDeleteRecovery,
  readBackupDeleteRecovery,
  type BackupDeleteRecoveryStorage,
  type BackupDeleteRecoveryMarker,
} from '../../src/pages/notificationSettings/backupDeleteRecovery';

class MemoryStorage implements BackupDeleteRecoveryStorage {
  values = new Map<string, string>();
  dropWrites = false;
  retainOnRemove = false;

  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { if (!this.dropWrites) this.values.set(key, value); }
  removeItem(key: string) { if (!this.retainOnRemove) this.values.delete(key); }
}

const marker: BackupDeleteRecoveryMarker = {
  version: 1,
  actorId: 73,
  name: 'xmt-backup-2026-11-27.db',
};

test('backup deletion recovery persists a valid marker only for its account', () => {
  const storage = new MemoryStorage();

  assert.equal(persistBackupDeleteRecovery(marker, storage), true);
  assert.deepEqual(readBackupDeleteRecovery(73, storage), marker);
  assert.equal(readBackupDeleteRecovery(74, storage), null);
});

test('backup deletion recovery rejects corrupt markers and unsafe names', () => {
  const storage = new MemoryStorage();
  storage.values.set('xmt:backup-delete-pending:v1:actor:73:bad', '{');
  storage.values.set('xmt:backup-delete-pending:v1:actor:73:unsafe', JSON.stringify({ ...marker, name: '../xmt.db' }));

  assert.equal(readBackupDeleteRecovery(73, storage), null);
});

test('a dropped backup deletion recovery write is detected before mutation', () => {
  const storage = new MemoryStorage();
  storage.dropWrites = true;

  assert.equal(persistBackupDeleteRecovery(marker, storage), false);
  assert.equal(readBackupDeleteRecovery(73, storage), null);
});

test('backup deletion recovery clears only its marker and verifies removal', () => {
  const storage = new MemoryStorage();
  const other: BackupDeleteRecoveryMarker = { ...marker, name: 'other-backup.db' };
  assert.equal(persistBackupDeleteRecovery(marker, storage), true);
  assert.equal(persistBackupDeleteRecovery(other, storage), true);
  assert.equal(clearBackupDeleteRecovery(marker, storage), true);
  assert.equal(readBackupDeleteRecovery(73, storage)?.name, other.name);

  storage.retainOnRemove = true;
  assert.equal(clearBackupDeleteRecovery(other, storage), false);
});
