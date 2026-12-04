export type PendingShootingStatusVerification = {
  id: number;
  userId: number;
  requestId: string;
  topicTitle: string;
  previousStatus: string;
  targetStatus: string;
  status: 'uncertain' | 'ready' | 'checking';
  readError: string | null;
};

export type ShootingScriptVersionAction = 'minor' | 'major';

export type PendingShootingScriptSaveVerification = {
  shootingId: number;
  userId: number;
  requestId: string;
  topicTitle: string;
  scriptContent: string;
  sourceProductionId: number | null;
  sourceVersion: string | null;
  originalScriptContent: string | null;
  originalSourceProductionId: number | null;
  originalSourceVersion: string | null;
  expectedContent: string;
  versionAction: ShootingScriptVersionAction;
  baselineMaxVersionId: number;
  status: 'uncertain' | 'checking';
  readError: string | null;
};

type RecoveryMarkerRead<T> =
  | { kind: 'missing' }
  | { kind: 'ready'; value: T }
  | { kind: 'blocked' };

export class ShootingRecoveryMarkerError extends Error {
  constructor(message: string, readonly recoveryStateUnknown: boolean) {
    super(message);
    this.name = 'ShootingRecoveryMarkerError';
  }
}

function shootingRecoveryFingerprint(marker: object) {
  const serialized = JSON.stringify(marker) ?? '';
  let hash = 2166136261;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function hasValidShootingRecoveryFingerprint(marker: object) {
  const record = marker as Record<string, unknown>;
  if (record.integrity === undefined) return true; // Accept recovery records written by earlier app versions.
  const { integrity, ...payload } = record;
  return integrity === shootingRecoveryFingerprint(payload);
}

function serializeShootingRecoveryMarker<T extends object>(marker: T) {
  return JSON.stringify({ ...marker, integrity: shootingRecoveryFingerprint(marker) });
}

function clearShootingRecoveryAttemptIfOwned(key: string, requestId: string) {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return true;
    const marker = JSON.parse(raw) as { requestId?: unknown } | null;
    if (marker?.requestId !== requestId) return false;
    sessionStorage.removeItem(key);
    return sessionStorage.getItem(key) === null;
  } catch {
    return false;
  }
}

function shootingStatusVerificationKey(userId: number | undefined, shootingId: number | undefined) {
  return userId && shootingId ? `xmt:shooting-status-pending:v1:user:${userId}:shooting:${shootingId}` : null;
}

export function loadPendingShootingStatusVerification(userId: number | undefined, shootingId: number | undefined): RecoveryMarkerRead<PendingShootingStatusVerification> {
  const key = shootingStatusVerificationKey(userId, shootingId);
  if (!key || typeof window === 'undefined') return { kind: 'missing' };
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return { kind: 'missing' };
    const value = JSON.parse(raw) as Partial<PendingShootingStatusVerification> | null;
    if (!value || typeof value !== 'object' || !hasValidShootingRecoveryFingerprint(value)
      || value.userId !== userId || Number(value.id) !== shootingId
      || typeof value.requestId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestId)
      || typeof value.topicTitle !== 'string' || typeof value.previousStatus !== 'string'
      || typeof value.targetStatus !== 'string') return { kind: 'blocked' };
    return { kind: 'ready', value: {
      id: Number(value.id),
      userId: Number(value.userId),
      requestId: value.requestId,
      topicTitle: value.topicTitle,
      previousStatus: value.previousStatus,
      targetStatus: value.targetStatus,
      status: value.status === 'ready' ? 'ready' : 'uncertain',
      readError: null,
    } };
  } catch {
    return { kind: 'blocked' };
  }
}

export function persistPendingShootingStatusVerification(pending: PendingShootingStatusVerification) {
  const key = shootingStatusVerificationKey(pending.userId, pending.id);
  if (!key || typeof window === 'undefined') throw new Error('当前账号与成片记录尚未确认，无法安全保存恢复状态');
  const marker = { ...pending, status: pending.status === 'ready' ? 'ready' : 'uncertain' };
  const serialized = serializeShootingRecoveryMarker(marker);
  try {
    sessionStorage.setItem(key, serialized);
    if (sessionStorage.getItem(key) !== serialized) throw new Error('read-back mismatch');
  } catch {
    const cleared = clearShootingRecoveryAttemptIfOwned(key, pending.requestId);
    throw new ShootingRecoveryMarkerError(
      `成片状态恢复信息未能${cleared ? '完整保存' : '完整保存或安全清理'}，本次未发送更新`,
      !cleared,
    );
  }
}

export function removeStoredShootingStatusVerification(pending: PendingShootingStatusVerification) {
  const key = shootingStatusVerificationKey(pending.userId, pending.id);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { requestId?: unknown } | null;
    if (stored?.requestId === pending.requestId) sessionStorage.removeItem(key);
  } catch {
    // The server read-back is authoritative even when this tab cannot clear its recovery marker.
  }
}

function shootingScriptSaveVerificationKey(userId: number | undefined, shootingId: number | undefined) {
  return userId && Number.isInteger(shootingId) && Number(shootingId) > 0
    ? `xmt:shooting-script-save-pending:v1:user:${userId}:shooting:${shootingId}`
    : null;
}

export function loadPendingShootingScriptSaveVerification(userId: number | undefined, shootingId: number | undefined): RecoveryMarkerRead<PendingShootingScriptSaveVerification> {
  const key = shootingScriptSaveVerificationKey(userId, shootingId);
  if (!key || typeof window === 'undefined') return { kind: 'missing' };
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return { kind: 'missing' };
    const value = JSON.parse(raw) as Partial<PendingShootingScriptSaveVerification> | null;
    const isNullableString = (candidate: unknown) => candidate === null || typeof candidate === 'string';
    const isNullableNumber = (candidate: unknown) => candidate === null || (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0);
    if (!value || typeof value !== 'object' || !hasValidShootingRecoveryFingerprint(value)
      || value.userId !== userId || value.shootingId !== shootingId
      || typeof value.requestId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestId)
      || typeof value.topicTitle !== 'string' || typeof value.scriptContent !== 'string' || typeof value.expectedContent !== 'string'
      || !isNullableString(value.originalScriptContent) || !Number.isInteger(value.baselineMaxVersionId) || Number(value.baselineMaxVersionId) < 0
      || !['minor', 'major'].includes(value.versionAction ?? '')
      || !isNullableNumber(value.sourceProductionId) || !isNullableString(value.sourceVersion)
      || !isNullableNumber(value.originalSourceProductionId) || !isNullableString(value.originalSourceVersion)) return { kind: 'blocked' };
    return { kind: 'ready', value: { ...value, status: 'uncertain', readError: null } as PendingShootingScriptSaveVerification };
  } catch {
    return { kind: 'blocked' };
  }
}

export function persistPendingShootingScriptSaveVerification(pending: PendingShootingScriptSaveVerification) {
  const key = shootingScriptSaveVerificationKey(pending.userId, pending.shootingId);
  if (!key || typeof window === 'undefined') throw new Error('无法保存剧本版本操作的异常恢复信息；本次没有发送版本请求。');
  const serialized = serializeShootingRecoveryMarker(pending);
  try {
    sessionStorage.setItem(key, serialized);
    if (sessionStorage.getItem(key) !== serialized) throw new Error('read-back mismatch');
  } catch {
    const cleared = clearShootingRecoveryAttemptIfOwned(key, pending.requestId);
    throw new ShootingRecoveryMarkerError(
      `剧本版本恢复信息未能${cleared ? '完整保存' : '完整保存或安全清理'}；本次没有发送版本请求。`,
      !cleared,
    );
  }
}

export function removeStoredShootingScriptSaveVerification(pending: PendingShootingScriptSaveVerification) {
  const key = shootingScriptSaveVerificationKey(pending.userId, pending.shootingId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { requestId?: unknown } | null;
    if (stored?.requestId === pending.requestId) sessionStorage.removeItem(key);
  } catch {
    // Server read-back remains authoritative even if session cleanup is unavailable.
  }
}
