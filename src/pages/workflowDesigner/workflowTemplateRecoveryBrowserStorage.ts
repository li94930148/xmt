import {
  persistWorkflowTemplateDeleteRecovery,
  readWorkflowTemplateDeleteRecovery,
  removeWorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecovery,
  type WorkflowTemplateDeleteRecoveryRead,
} from '../workflowTemplateDeleteRecovery';
import {
  markWorkflowTemplateUpdateRecoveryRejected,
  persistWorkflowTemplateUpdateRecovery,
  readWorkflowTemplateUpdateRecovery,
  removeWorkflowTemplateUpdateRecovery,
  type WorkflowTemplateUpdateRecovery,
  type WorkflowTemplateUpdateRecoveryRead,
} from '../workflowTemplateUpdateRecovery';
import type { SessionStorageLike } from '../workflowTemplateUpdateRecovery';

export interface WorkflowTemplateRecoveryBrowserStorage {
  getSessionStorage(): SessionStorageLike | null;
  getLocalStorage(): SessionStorageLike | null;
}

function getBrowserStorage(): WorkflowTemplateRecoveryBrowserStorage | null {
  if (typeof window === 'undefined') return null;
  return {
    getSessionStorage: () => window.sessionStorage,
    getLocalStorage: () => window.localStorage,
  };
}

export function readDeleteRecoveryForActor(
  actorId: number | null | undefined,
  browserStorage = getBrowserStorage(),
): WorkflowTemplateDeleteRecoveryRead {
  if (!browserStorage) return null;
  try {
    return readWorkflowTemplateDeleteRecovery(browserStorage.getSessionStorage(), actorId);
  } catch {
    return 'invalid';
  }
}

export function persistDeleteRecovery(
  recovery: WorkflowTemplateDeleteRecovery,
  browserStorage = getBrowserStorage(),
) {
  if (!browserStorage) throw new Error('当前环境无法安全保存删除请求');
  persistWorkflowTemplateDeleteRecovery(browserStorage.getSessionStorage(), recovery);
}

export function removeDeleteRecovery(
  recovery: WorkflowTemplateDeleteRecovery,
  browserStorage = getBrowserStorage(),
) {
  if (!browserStorage) return false;
  try {
    return removeWorkflowTemplateDeleteRecovery(browserStorage.getSessionStorage(), recovery);
  } catch {
    return false;
  }
}

export function readUpdateRecoveryForActor(
  actorId: number | null | undefined,
  browserStorage = getBrowserStorage(),
): WorkflowTemplateUpdateRecoveryRead {
  if (!browserStorage) return null;
  try {
    let sessionStorage: SessionStorageLike | null = null;
    let localStorage: SessionStorageLike | null = null;
    try { sessionStorage = browserStorage.getSessionStorage(); } catch { /* independent rejection marker may still be readable */ }
    try { localStorage = browserStorage.getLocalStorage(); } catch { /* handled fail-closed below */ }
    if (!sessionStorage && !localStorage) return 'invalid';
    return readWorkflowTemplateUpdateRecovery(sessionStorage, actorId, localStorage);
  } catch {
    return 'invalid';
  }
}

export function persistUpdateRecovery(
  recovery: WorkflowTemplateUpdateRecovery,
  browserStorage = getBrowserStorage(),
) {
  if (!browserStorage) throw new Error('当前环境无法安全保存更新请求');
  let sessionStorage: SessionStorageLike | null = null;
  let localStorage: SessionStorageLike | null = null;
  try { sessionStorage = browserStorage.getSessionStorage(); } catch { /* handled by the recovery validator */ }
  try { localStorage = browserStorage.getLocalStorage(); } catch { /* local rejection fallback is optional while preparing */ }
  persistWorkflowTemplateUpdateRecovery(sessionStorage, localStorage, recovery);
}

export function removeUpdateRecovery(
  recovery: WorkflowTemplateUpdateRecovery,
  browserStorage = getBrowserStorage(),
) {
  if (!browserStorage) return false;
  let sessionStorage: SessionStorageLike | null = null;
  let localStorage: SessionStorageLike | null = null;
  try { sessionStorage = browserStorage.getSessionStorage(); } catch { /* removal remains unconfirmed */ }
  try { localStorage = browserStorage.getLocalStorage(); } catch { /* removal remains unconfirmed */ }
  return removeWorkflowTemplateUpdateRecovery(sessionStorage, localStorage, recovery);
}

export function markUpdateRecoveryRejected(
  recovery: WorkflowTemplateUpdateRecovery,
  browserStorage = getBrowserStorage(),
) {
  if (!browserStorage) return null;
  let sessionStorage: SessionStorageLike | null = null;
  let localStorage: SessionStorageLike | null = null;
  try { sessionStorage = browserStorage.getSessionStorage(); } catch { /* independent rejection marker may still be available */ }
  try { localStorage = browserStorage.getLocalStorage(); } catch { /* handled fail-closed below */ }
  return markWorkflowTemplateUpdateRecoveryRejected(sessionStorage, localStorage, recovery);
}
