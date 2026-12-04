import type { Role } from './roleRecoveryTypes.js';

type RecoveryStorage = Pick<Storage, 'getItem' | 'setItem'>;
type ReadableRecoveryStorage = Pick<Storage, 'getItem'>;
type ClearableRecoveryStorage = Pick<Storage, 'removeItem'>;

export interface PendingRoleVerification {
  roleId: number;
  name: string;
  description: string;
  permissionIds: number[];
  readError: string | null;
  observedRole: Role | null;
}

export interface PendingRoleCreateVerification {
  code: string;
  name: string;
  description: string;
  permissionIds: number[];
  readError: string | null;
  observedRole: Role | null;
  notFound: boolean;
}

export interface PendingRoleDeleteVerification {
  roleId: number;
  name: string;
  readError: string | null;
  observedRole: Role | null;
}

export function roleRecoveryStorageKey(userId: number | undefined) {
  if (!Number.isSafeInteger(userId) || Number(userId) <= 0) throw new Error('当前账号尚未确认，无法保存角色恢复记录');
  return `xmt:role-create-pending:v1:user:${userId}`;
}

export function roleUpdateRecoveryStorageKey(userId: number | undefined) {
  if (!Number.isSafeInteger(userId) || Number(userId) <= 0) throw new Error('当前账号尚未确认，无法保存角色恢复记录');
  return `xmt:role-update-pending:v1:user:${userId}`;
}

export function roleDeleteRecoveryStorageKey(userId: number | undefined) {
  if (!Number.isSafeInteger(userId) || Number(userId) <= 0) throw new Error('当前账号尚未确认，无法保存角色恢复记录');
  return `xmt:role-delete-pending:v1:user:${userId}`;
}

function getSessionStorage() {
  if (typeof window === 'undefined') throw new Error('当前环境无法保存角色恢复记录');
  return window.sessionStorage;
}

function loadRecord<T>(
  userId: number | undefined,
  keyForUser: (id: number | undefined) => string,
  storage: ReadableRecoveryStorage | undefined,
  parse: (value: unknown) => T | null,
): T | null {
  if (!userId || typeof window === 'undefined' && !storage) return null;
  try {
    const source = storage ?? getSessionStorage();
    const raw = source.getItem(keyForUser(userId));
    return raw ? parse(JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function isPermissionIds(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isPositiveInteger);
}

export function loadPendingRoleVerification(
  userId: number | undefined,
  storage?: ReadableRecoveryStorage,
): PendingRoleVerification | null {
  return loadRecord(userId, roleUpdateRecoveryStorageKey, storage, (value) => {
    if (!value || typeof value !== 'object') return null;
    const record = value as Partial<PendingRoleVerification>;
    if (!isPositiveInteger(record.roleId) || typeof record.name !== 'string'
      || typeof record.description !== 'string' || !isPermissionIds(record.permissionIds)) return null;
    return {
      roleId: record.roleId,
      name: record.name,
      description: record.description,
      permissionIds: record.permissionIds,
      readError: null,
      observedRole: null,
    };
  });
}

export function loadPendingRoleCreateVerification(
  userId: number | undefined,
  storage?: ReadableRecoveryStorage,
): PendingRoleCreateVerification | null {
  return loadRecord(userId, roleRecoveryStorageKey, storage, (value) => {
    if (!value || typeof value !== 'object') return null;
    const record = value as Partial<PendingRoleCreateVerification>;
    if (typeof record.code !== 'string' || !record.code.trim()
      || typeof record.name !== 'string' || !record.name.trim()
      || typeof record.description !== 'string' || !isPermissionIds(record.permissionIds)) return null;
    return {
      code: record.code,
      name: record.name,
      description: record.description,
      permissionIds: record.permissionIds,
      readError: null,
      observedRole: null,
      notFound: false,
    };
  });
}

export function loadPendingRoleDeleteVerification(
  userId: number | undefined,
  storage?: ReadableRecoveryStorage,
): PendingRoleDeleteVerification | null {
  return loadRecord(userId, roleDeleteRecoveryStorageKey, storage, (value) => {
    if (!value || typeof value !== 'object') return null;
    const record = value as Partial<PendingRoleDeleteVerification>;
    if (!isPositiveInteger(record.roleId) || typeof record.name !== 'string') return null;
    return { roleId: record.roleId, name: record.name, readError: null, observedRole: null };
  });
}

export function clearRoleRecoveryMarker(key: string, storage?: ClearableRecoveryStorage) {
  try {
    (storage ?? getSessionStorage()).removeItem(key);
  } catch {
    // A stale snapshot is safe: the next visit will only read the server before unlocking writes.
  }
}

export function persistRoleRecovery(userId: number | undefined, recovery: unknown, storage?: RecoveryStorage) {
  persistVerifiedRoleRecovery(storage ?? getSessionStorage(), roleRecoveryStorageKey(userId), recovery);
}

export function persistRoleUpdateRecovery(userId: number | undefined, recovery: unknown, storage?: RecoveryStorage) {
  persistVerifiedRoleRecovery(storage ?? getSessionStorage(), roleUpdateRecoveryStorageKey(userId), recovery);
}

export function persistRoleDeleteRecovery(userId: number | undefined, recovery: unknown, storage?: RecoveryStorage) {
  persistVerifiedRoleRecovery(storage ?? getSessionStorage(), roleDeleteRecoveryStorageKey(userId), recovery);
}

/** Save a role recovery snapshot and verify the exact value before the role API write. */
export function persistVerifiedRoleRecovery(storage: RecoveryStorage, key: string, recovery: unknown) {
  const serialized = JSON.stringify(recovery);
  if (typeof serialized !== 'string') throw new Error('角色恢复记录无法序列化');

  storage.setItem(key, serialized);
  if (storage.getItem(key) !== serialized) throw new Error('角色恢复记录未能完整保存');
}
