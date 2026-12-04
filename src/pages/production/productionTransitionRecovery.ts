export type ProductionTransitionOperation = 'review-submit' | 'status-update' | 'version-save' | 'delete';

export type ProductionTransitionRecovery = {
  version: 1;
  userId: number;
  productionId: number;
  operation: ProductionTransitionOperation;
  previousStatus: string;
  targetStatus: string;
  contentFingerprint: string;
  previousVersion?: string;
  versionAction?: 'minor' | 'major';
  phase: 'uncertain' | 'ready' | 'checking';
};

export type ProductionTransitionRecoveryInput = {
  id?: string;
  userId?: number;
  productionId?: number;
  operation: ProductionTransitionOperation;
  previousStatus: string;
  targetStatus: string;
  content: string;
  existing?: ProductionTransitionRecovery;
  version?: { previousVersion: string; versionAction?: 'minor' | 'major' };
};

type RecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const NEXT_STATUSES: Record<string, string> = {
  draft: 'review',
  review: 'approved',
  approved: 'approved',
  rejected: 'draft',
};

function getStorage(storage?: RecoveryStorage | null): RecoveryStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function productionTransitionRecoveryKey(id?: string, userId?: number) {
  return id && Number.isSafeInteger(userId) && Number(userId) > 0
    ? `xmt:production-transition-recovery:v1:user:${userId}:production:${id}`
    : null;
}

export function readProductionTransitionRecovery(
  id?: string,
  userId?: number,
  storage?: RecoveryStorage | null,
): ProductionTransitionRecovery | null {
  const key = productionTransitionRecoveryKey(id, userId);
  const targetStorage = getStorage(storage);
  if (!key || !targetStorage) return null;
  try {
    let raw = targetStorage.getItem(key);
    let legacyKey: string | null = null;
    if (!raw && id) {
      legacyKey = `xmt:production-transition-recovery:${id}`;
      raw = targetStorage.getItem(legacyKey);
    }
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ProductionTransitionRecovery>;
    const validOperation = value.operation === 'review-submit'
      ? value.previousStatus === 'draft' && value.targetStatus === 'review'
      : value.operation === 'status-update'
        ? typeof value.previousStatus === 'string'
          && NEXT_STATUSES[value.previousStatus] === value.targetStatus
          && value.previousStatus !== value.targetStatus
        : value.operation === 'version-save'
          ? typeof value.previousVersion === 'string'
            && ['minor', 'major'].includes(String(value.versionAction))
            && value.previousStatus === value.targetStatus
          : value.operation === 'delete'
            && typeof value.previousVersion === 'string'
            && typeof value.previousStatus === 'string'
            && value.targetStatus === 'deleted';
    if (value.version !== 1 || !Number.isSafeInteger(value.userId) || !Number.isSafeInteger(value.productionId)
      || Number(value.userId) < 1 || Number(value.productionId) < 1 || Number(value.userId) !== userId
      || Number(value.productionId) !== Number.parseInt(id || '', 10) || !validOperation
      || typeof value.previousStatus !== 'string' || typeof value.targetStatus !== 'string'
      || typeof value.contentFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.contentFingerprint)) {
      return null;
    }
    const recovery: ProductionTransitionRecovery = {
      version: 1,
      userId: Number(value.userId),
      productionId: Number(value.productionId),
      operation: value.operation as ProductionTransitionOperation,
      previousStatus: value.previousStatus,
      targetStatus: value.targetStatus,
      contentFingerprint: value.contentFingerprint,
      previousVersion: value.previousVersion,
      versionAction: value.versionAction === 'minor' || value.versionAction === 'major' ? value.versionAction : undefined,
      phase: value.phase === 'ready' ? 'ready' : 'uncertain',
    };
    if (legacyKey && raw) {
      try {
        const serialized = JSON.stringify({ ...recovery, phase: recovery.phase === 'ready' ? 'ready' : 'uncertain' });
        targetStorage.setItem(key, serialized);
        if (targetStorage.getItem(key) === serialized) targetStorage.removeItem(legacyKey);
      } catch {
        // Keep the legacy marker available for a later read; the in-memory lock remains active.
      }
    }
    return recovery;
  } catch {
    return null;
  }
}

export function writeProductionTransitionRecovery(
  id: string | undefined,
  userId: number | undefined,
  recovery: ProductionTransitionRecovery | null,
  storage?: RecoveryStorage | null,
) {
  const key = productionTransitionRecoveryKey(id, userId);
  const targetStorage = getStorage(storage);
  if (!key || !targetStorage) throw new Error('无法安全保存本次状态核实标记，请刷新后重试。');
  try {
    if (!recovery) {
      targetStorage.removeItem(key);
      if (id) {
        const legacyKey = `xmt:production-transition-recovery:${id}`;
        const legacy = JSON.parse(targetStorage.getItem(legacyKey) || 'null') as Partial<ProductionTransitionRecovery> | null;
        if (legacy?.userId === userId && legacy?.productionId === Number.parseInt(id, 10)) targetStorage.removeItem(legacyKey);
      }
      return;
    }
    if (recovery.userId !== userId || recovery.productionId !== Number.parseInt(id || '', 10)) {
      throw new Error('恢复标记账号或记录不匹配。');
    }
    const serialized = JSON.stringify({ ...recovery, phase: recovery.phase === 'ready' ? 'ready' : 'uncertain' });
    targetStorage.setItem(key, serialized);
    if (targetStorage.getItem(key) !== serialized) {
      throw new Error('恢复标记未能完整保存；本次状态操作未发送。');
    }
  } catch {
    throw new Error('浏览器暂时无法保存本次状态核实标记，操作未发送；请检查浏览器存储空间后重试。');
  }
}

export async function fingerprintProductionContent(content: string) {
  if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') {
    throw new Error('当前浏览器不支持安全的正文核实，状态操作未发送。');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createProductionTransitionRecovery({
  id,
  userId,
  productionId,
  operation,
  previousStatus,
  targetStatus,
  content,
  existing,
  version,
}: ProductionTransitionRecoveryInput): Promise<ProductionTransitionRecovery> {
  if (!id || !Number.isSafeInteger(userId) || !Number.isSafeInteger(productionId)) {
    throw new Error('当前账号或创作记录尚未确认，状态操作未发送。');
  }
  const validTransition = operation === 'review-submit'
    ? previousStatus === 'draft' && targetStatus === 'review'
    : operation === 'version-save'
      ? Boolean(version?.versionAction && previousStatus === targetStatus)
      : operation === 'delete'
        ? Boolean(version && !version.versionAction && targetStatus === 'deleted')
        : NEXT_STATUSES[previousStatus] === targetStatus && previousStatus !== targetStatus;
  if (!validTransition) throw new Error('本次状态变更与当前流程不匹配，操作未发送。');

  const contentFingerprint = await fingerprintProductionContent(content);
  if (existing && (existing.userId !== userId || existing.productionId !== productionId
    || existing.operation !== operation || existing.previousStatus !== previousStatus
    || existing.targetStatus !== targetStatus || existing.contentFingerprint !== contentFingerprint
    || existing.previousVersion !== version?.previousVersion || existing.versionAction !== version?.versionAction)) {
    throw new Error('待重试内容或状态已变化；请先只读核实服务器状态。');
  }

  if (existing) return { ...existing, phase: 'uncertain' };
  return {
    version: 1,
    userId: userId as number,
    productionId: productionId as number,
    operation,
    previousStatus,
    targetStatus,
    contentFingerprint,
    previousVersion: version?.previousVersion,
    versionAction: version?.versionAction,
    phase: 'uncertain',
  };
}

export function isAmbiguousProductionTransitionError(error: unknown) {
  const status = (error as Error & { status?: number } | null)?.status;
  return typeof status !== 'number' || status === 0 || [404, 408, 425, 429].includes(status) || status >= 500;
}
