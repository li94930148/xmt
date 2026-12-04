import { WORKFLOW_TEMPLATE_REQUEST_ID_PATTERN } from './workflowTemplateUpdateRecovery';

export const WORKFLOW_TEMPLATE_CREATE_RECOVERY_VERSION = 1 as const;

export interface WorkflowTemplateCreatePayload {
  name: string;
  description: string;
  nodes: Array<{
    id?: number;
    name: string;
    node_order: number;
    status_from: string;
    status_to: string;
    approver_type: 'role' | 'user' | 'creator';
    approver_value: string;
    is_required: boolean;
  }>;
}

export interface WorkflowTemplateCreateRecovery {
  version: typeof WORKFLOW_TEMPLATE_CREATE_RECOVERY_VERSION;
  actorId: number;
  requestId: string;
  payload: WorkflowTemplateCreatePayload;
}

export type WorkflowTemplateCreateRecoveryRead = WorkflowTemplateCreateRecovery | 'invalid' | null;

export interface WorkflowTemplateCreateRecoveryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function createWorkflowTemplateRequestId() {
  if (typeof window === 'undefined' || !window.crypto?.getRandomValues) {
    throw new Error('当前浏览器无法生成安全的创建请求编号');
  }
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

export async function createWorkflowTemplateRequestFingerprint(payload: WorkflowTemplateCreatePayload) {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('当前浏览器无法安全核实创建内容');
  }
  const normalizedNodes = payload.nodes.map((node) => [
    node.name,
    node.status_from,
    node.status_to,
    node.approver_type || 'role',
    node.approver_value || '',
    node.is_required !== false,
  ]);
  const serializedPayload = JSON.stringify([
    payload.name,
    payload.description || '',
    normalizedNodes,
  ]);
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializedPayload));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function workflowTemplateCreateRecoveryStorageKey(actorId: number) {
  return `xmt:workflow-template-create-pending:v${WORKFLOW_TEMPLATE_CREATE_RECOVERY_VERSION}:actor:${actorId}`;
}

export function isWorkflowTemplateCreatePayload(value: unknown): value is WorkflowTemplateCreatePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return typeof payload.name === 'string'
    && typeof payload.description === 'string'
    && Array.isArray(payload.nodes)
    && payload.nodes.every((node) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
      const item = node as Record<string, unknown>;
      return typeof item.name === 'string'
        && Number.isSafeInteger(item.node_order)
        && typeof item.status_from === 'string'
        && typeof item.status_to === 'string'
        && ['role', 'user', 'creator'].includes(String(item.approver_type))
        && typeof item.approver_value === 'string'
        && typeof item.is_required === 'boolean'
        && (item.id === undefined || (Number.isSafeInteger(item.id) && Number(item.id) > 0));
    });
}

export function readWorkflowTemplateCreateRecovery(
  storage: WorkflowTemplateCreateRecoveryStorage | null | undefined,
  actorId: number | null | undefined,
): WorkflowTemplateCreateRecoveryRead {
  if (!Number.isSafeInteger(actorId) || Number(actorId) <= 0) return null;
  if (!storage) return 'invalid';
  try {
    const raw = storage.getItem(workflowTemplateCreateRecoveryStorageKey(Number(actorId)));
    if (!raw) return null;
    if (raw.length > 200_000) return 'invalid';
    const value = JSON.parse(raw) as Partial<WorkflowTemplateCreateRecovery> | null;
    if (!value || value.version !== WORKFLOW_TEMPLATE_CREATE_RECOVERY_VERSION
      || value.actorId !== actorId
      || typeof value.requestId !== 'string'
      || !WORKFLOW_TEMPLATE_REQUEST_ID_PATTERN.test(value.requestId)
      || !isWorkflowTemplateCreatePayload(value.payload)) return 'invalid';
    return {
      version: WORKFLOW_TEMPLATE_CREATE_RECOVERY_VERSION,
      actorId: Number(actorId),
      requestId: value.requestId.toLowerCase(),
      payload: value.payload,
    };
  } catch {
    return 'invalid';
  }
}

export function persistWorkflowTemplateCreateRecovery(
  storage: WorkflowTemplateCreateRecoveryStorage | null | undefined,
  recovery: WorkflowTemplateCreateRecovery,
) {
  if (!storage) throw new Error('当前环境无法安全保存创建请求编号');
  const key = workflowTemplateCreateRecoveryStorageKey(recovery.actorId);
  storage.setItem(key, JSON.stringify(recovery));
  const stored = readWorkflowTemplateCreateRecovery(storage, recovery.actorId);
  if (!stored || stored === 'invalid' || stored.requestId !== recovery.requestId
    || JSON.stringify(stored.payload) !== JSON.stringify(recovery.payload)) {
    throw new Error('创建请求恢复状态未能完整保存');
  }
}

export function removeWorkflowTemplateCreateRecovery(
  storage: WorkflowTemplateCreateRecoveryStorage | null | undefined,
  recovery: WorkflowTemplateCreateRecovery,
) {
  if (!storage) return;
  try {
    const stored = readWorkflowTemplateCreateRecovery(storage, recovery.actorId);
    if (stored && stored !== 'invalid' && stored.requestId === recovery.requestId) {
      storage.removeItem(workflowTemplateCreateRecoveryStorageKey(recovery.actorId));
    }
  } catch {
    // A stale marker is safe: the next visit performs only an actor-scoped status read.
  }
}
