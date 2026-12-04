export type PublishingScriptVersionAction = 'minor' | 'major';

export interface PublishingScriptSaveVerification {
  requestId?: string;
  publishingId: number;
  userId: number;
  title: string;
  scriptContent: string;
  sourceProductionId: number | null;
  sourceVersion: string | null;
  originalScriptContent: string | null;
  originalSourceProductionId: number | null;
  originalSourceVersion: string | null;
  expectedContent: string;
  versionAction?: PublishingScriptVersionAction;
  baselineMaxVersionId: number;
  status: 'checking' | 'uncertain';
  readError: string | null;
}

export function publishingScriptSaveVerificationKey(userId: number | undefined, publishingId: number) {
  return Number.isSafeInteger(userId) && Number(userId) > 0
    && Number.isSafeInteger(publishingId) && publishingId > 0
    ? `xmt:publishing-script-save-pending:v1:user:${userId}:publishing:${publishingId}`
    : null;
}

export function loadPublishingScriptSaveVerification(
  userId: number | undefined,
  publishingId: number,
): PublishingScriptSaveVerification | null {
  const key = publishingScriptSaveVerificationKey(userId, publishingId);
  if (!key || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) || 'null') as Partial<PublishingScriptSaveVerification> | null;
    const isNullableString = (candidate: unknown) => candidate === null || typeof candidate === 'string';
    const isNullableNumber = (candidate: unknown) => candidate === null
      || (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate > 0);
    if (!value || value.userId !== userId || value.publishingId !== publishingId
      || typeof value.title !== 'string' || typeof value.scriptContent !== 'string' || typeof value.expectedContent !== 'string'
      || !isNullableString(value.originalScriptContent)
      || !Number.isSafeInteger(value.baselineMaxVersionId) || Number(value.baselineMaxVersionId) < 0
      || !['minor', 'major', undefined].includes(value.versionAction)
      || !isNullableNumber(value.sourceProductionId) || !isNullableString(value.sourceVersion)
      || !isNullableNumber(value.originalSourceProductionId) || !isNullableString(value.originalSourceVersion)) return null;
    return { ...value, status: 'uncertain', readError: null } as PublishingScriptSaveVerification;
  } catch {
    return null;
  }
}

export function persistPublishingScriptSaveVerification(pending: PublishingScriptSaveVerification) {
  const key = publishingScriptSaveVerificationKey(pending.userId, pending.publishingId);
  if (!key || typeof window === 'undefined') throw new Error('无法保存本次请求的恢复编号');
  const serialized = JSON.stringify(pending);
  window.sessionStorage.setItem(key, serialized);
  if (window.sessionStorage.getItem(key) !== serialized) throw new Error('恢复信息回读不一致');
}

export function createPublishingScriptSaveRequestId() {
  try {
    const requestId = window.crypto?.randomUUID?.();
    if (requestId) return requestId;
  } catch {
    // Use the fallback below in older or restricted browser contexts.
  }
  return `script-save-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sameSaveAttempt(left: Partial<PublishingScriptSaveVerification> | null, right: PublishingScriptSaveVerification) {
  return Boolean(left
    && left.requestId === right.requestId
    && left.userId === right.userId
    && left.publishingId === right.publishingId
    && left.scriptContent === right.scriptContent
    && left.versionAction === right.versionAction
    && left.baselineMaxVersionId === right.baselineMaxVersionId
    && left.sourceProductionId === right.sourceProductionId
    && left.sourceVersion === right.sourceVersion
    && left.originalScriptContent === right.originalScriptContent
    && left.originalSourceProductionId === right.originalSourceProductionId
    && left.originalSourceVersion === right.originalSourceVersion);
}

/** Removes only the receipt for this attempt, so stale requests cannot clear a newer one. */
export function removePublishingScriptSaveVerification(
  userId: number,
  publishingId: number,
  expected?: PublishingScriptSaveVerification,
) {
  const key = publishingScriptSaveVerificationKey(userId, publishingId);
  if (!key || typeof window === 'undefined') return false;
  try {
    if (expected) {
      const current = JSON.parse(window.sessionStorage.getItem(key) || 'null') as Partial<PublishingScriptSaveVerification> | null;
      if (!sameSaveAttempt(current, expected)) return false;
    }
    window.sessionStorage.removeItem(key);
    return true;
  } catch {
    // Keep the receipt when storage is unavailable; a later read-only check is safe.
    return false;
  }
}
