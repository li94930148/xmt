export type BackupDeleteRecoveryMarker = { version: 1; actorId: number; name: string };

export type BackupDeleteRecoveryStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

const BACKUP_DELETE_RECOVERY_PREFIX = 'xmt:backup-delete-pending:v1:actor:';

export function backupDeleteRecoveryKey(actorId: number, name: string) {
  return `${BACKUP_DELETE_RECOVERY_PREFIX}${actorId}:${encodeURIComponent(name)}`;
}

function isSafeBackupName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 255
    && value.endsWith('.db')
    && !value.includes('/')
    && !value.includes('\\');
}

function resolveStorage(storage?: BackupDeleteRecoveryStorage | null) {
  if (storage) return storage;
  if (typeof window === 'undefined') return null;
  return window.sessionStorage;
}

export function readBackupDeleteRecovery(actorId: number | null, storage?: BackupDeleteRecoveryStorage | null): BackupDeleteRecoveryMarker | null {
  if (!actorId) return null;
  try {
    const sessionStorage = resolveStorage(storage);
    if (!sessionStorage) return null;
    const prefix = `${BACKUP_DELETE_RECOVERY_PREFIX}${actorId}:`;
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const raw = sessionStorage.getItem(key);
      if (!raw) continue;
      const marker = JSON.parse(raw) as Partial<BackupDeleteRecoveryMarker>;
      if (marker.version === 1 && marker.actorId === actorId && isSafeBackupName(marker.name)
        && key === backupDeleteRecoveryKey(actorId, marker.name)) {
        return { version: 1, actorId, name: marker.name };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function persistBackupDeleteRecovery(marker: BackupDeleteRecoveryMarker, storage?: BackupDeleteRecoveryStorage | null): boolean {
  try {
    const sessionStorage = resolveStorage(storage);
    if (!sessionStorage) return false;
    const key = backupDeleteRecoveryKey(marker.actorId, marker.name);
    sessionStorage.setItem(key, JSON.stringify(marker));
    return sessionStorage.getItem(key) === JSON.stringify(marker);
  } catch {
    return false;
  }
}

export function clearBackupDeleteRecovery(marker: BackupDeleteRecoveryMarker, storage?: BackupDeleteRecoveryStorage | null): boolean {
  try {
    const sessionStorage = resolveStorage(storage);
    if (!sessionStorage) return false;
    const key = backupDeleteRecoveryKey(marker.actorId, marker.name);
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<BackupDeleteRecoveryMarker>;
      if (stored.version === 1 && stored.actorId === marker.actorId && stored.name === marker.name) {
        sessionStorage.removeItem(key);
      }
    }
    return sessionStorage.getItem(key) === null;
  } catch {
    return false;
  }
}
