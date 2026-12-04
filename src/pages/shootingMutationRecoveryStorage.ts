export type PendingShootingDeleteVerification = {
  id: number;
  topicTitle: string;
  page: number;
  readError: string | null;
};

export type PendingShootingCompletionVerification = {
  id: number;
  topicTitle: string;
  page: number;
  readError: string | null;
};

function shootingDeleteVerificationKey(userId: number | undefined) {
  return userId ? `xmt:shooting-delete-pending:v1:user:${userId}` : null;
}

function shootingCompletionVerificationKey(userId: number | undefined) {
  return userId ? `xmt:shooting-completion-pending:v1:user:${userId}` : null;
}

export function loadPendingShootingDeleteVerification(userId: number | undefined): PendingShootingDeleteVerification | null {
  const key = shootingDeleteVerificationKey(userId);
  if (!key || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) || 'null') as Partial<PendingShootingDeleteVerification> | null;
    if (!value || !Number.isSafeInteger(value.id) || Number(value.id) <= 0
      || !Number.isSafeInteger(value.page) || Number(value.page) <= 0
      || typeof value.topicTitle !== 'string') return null;
    return { id: Number(value.id), topicTitle: value.topicTitle, page: Number(value.page), readError: null };
  } catch {
    return null;
  }
}

export function loadPendingShootingCompletionVerification(userId: number | undefined): PendingShootingCompletionVerification | null {
  const key = shootingCompletionVerificationKey(userId);
  if (!key || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) || 'null') as Partial<PendingShootingCompletionVerification> | null;
    if (!value || !Number.isSafeInteger(value.id) || Number(value.id) <= 0
      || !Number.isSafeInteger(value.page) || Number(value.page) <= 0
      || typeof value.topicTitle !== 'string') return null;
    return { id: Number(value.id), topicTitle: value.topicTitle, page: Number(value.page), readError: null };
  } catch {
    return null;
  }
}

export function persistPendingShootingDeleteVerification(userId: number | undefined, pending: PendingShootingDeleteVerification) {
  const key = shootingDeleteVerificationKey(userId);
  if (!key || typeof window === 'undefined') throw new Error('当前登录身份尚未确认，无法安全保存删除恢复信息');
  const serialized = JSON.stringify({ id: pending.id, topicTitle: pending.topicTitle, page: pending.page });
  window.sessionStorage.setItem(key, serialized);
  if (window.sessionStorage.getItem(key) !== serialized) {
    throw new Error('制作计划删除恢复信息未能完整保存，本次未发送删除请求');
  }
}

export function persistPendingShootingCompletionVerification(userId: number | undefined, pending: PendingShootingCompletionVerification) {
  const key = shootingCompletionVerificationKey(userId);
  if (!key || typeof window === 'undefined') throw new Error('当前登录身份尚未确认，无法安全保存完成恢复信息');
  const serialized = JSON.stringify({ id: pending.id, topicTitle: pending.topicTitle, page: pending.page });
  window.sessionStorage.setItem(key, serialized);
  if (window.sessionStorage.getItem(key) !== serialized) {
    throw new Error('成片完成恢复信息未能完整保存，本次未发送状态更新');
  }
}

export function removeStoredShootingVerification(userId: number | undefined, action: 'delete' | 'completion', shootingId: number) {
  const key = action === 'delete' ? shootingDeleteVerificationKey(userId) : shootingCompletionVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) || 'null') as { id?: unknown } | null;
    if (value?.id === shootingId) window.sessionStorage.removeItem(key);
  } catch {
    // A stale marker is safe: reopening the page performs a read-only status check.
  }
}
