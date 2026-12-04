import type { Production as ProductionType } from '../../types';

const PRODUCTION_CREATE_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ProductionCreatePayload = { topic_id: number; version: string; content: string; status: string };
export type ProductionUpdatePayload = Pick<ProductionType, 'topic_id' | 'version' | 'content' | 'status'>;
export type ProductionUpdateSnapshot = Pick<ProductionType, 'id' | 'topic_id' | 'version' | 'content' | 'status' | 'created_at' | 'updated_at'> & {
  content_json: string | null;
  content_markdown: string | null;
  file_path: string | null;
  operator_id: number | null;
  operator_name: string;
  topic_title: string;
  topic_status: string;
};
export type PendingProductionCreateVerification = {
  clientRequestId: string;
  userId: number;
  payload: ProductionCreatePayload;
  topicTitle: string;
  page: number;
  status: 'uncertain' | 'ready' | 'checking';
  readError: string | null;
};
export type PendingProductionUpdateVerification = {
  id: number;
  userId: number;
  page: number;
  topicTitle: string;
  targetTopicTitle: string;
  targetTopicStatus: string;
  targetOperatorName: string;
  original: ProductionUpdateSnapshot;
  payload: ProductionUpdatePayload;
  status: 'saving' | 'checking' | 'uncertain' | 'changed' | 'missing';
  readError: string | null;
  observedRecord?: ProductionType;
};

export function productionCreateVerificationKey(userId: number | undefined) {
  return userId ? `xmt:production-create-pending:v1:user:${userId}` : null;
}

export function loadPendingProductionCreateVerification(userId: number | undefined): PendingProductionCreateVerification | null {
  const key = productionCreateVerificationKey(userId);
  if (!key || userId === undefined || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PendingProductionCreateVerification> | null;
    const payload = value?.payload as Partial<ProductionCreatePayload> | undefined;
    if (!value || value.userId !== userId || typeof value.clientRequestId !== 'string'
      || !PRODUCTION_CREATE_REQUEST_ID.test(value.clientRequestId)
      || !payload || !Number.isSafeInteger(payload.topic_id) || Number(payload.topic_id) <= 0
      || typeof payload.version !== 'string' || typeof payload.content !== 'string'
      || typeof payload.status !== 'string'
      || typeof value.topicTitle !== 'string'
      || !Number.isSafeInteger(value.page) || Number(value.page) <= 0) return null;
    return {
      clientRequestId: value.clientRequestId,
      userId,
      payload: {
        topic_id: Number(payload.topic_id),
        version: payload.version,
        content: payload.content,
        status: payload.status,
      },
      topicTitle: value.topicTitle,
      page: Number(value.page),
      // Always read the server before offering a retry after a reload.
      status: 'uncertain',
      readError: null,
    };
  } catch {
    return null;
  }
}

export function persistPendingProductionCreateVerification(pending: PendingProductionCreateVerification) {
  const key = productionCreateVerificationKey(pending.userId);
  if (!key || typeof window === 'undefined') throw new Error('当前账号尚未确认，无法安全保存创作恢复状态');
  sessionStorage.setItem(key, JSON.stringify({
    clientRequestId: pending.clientRequestId,
    userId: pending.userId,
    payload: pending.payload,
    topicTitle: pending.topicTitle,
    page: pending.page,
    status: pending.status,
  }));
  const stored = loadPendingProductionCreateVerification(pending.userId);
  if (!stored || stored.clientRequestId !== pending.clientRequestId || stored.userId !== pending.userId
    || stored.payload.topic_id !== pending.payload.topic_id || stored.payload.version !== pending.payload.version
    || stored.payload.content !== pending.payload.content || stored.payload.status !== pending.payload.status) {
    throw new Error('创作恢复状态未能完整保存，本次未发送创建请求');
  }
}

export function removeStoredProductionCreateVerification(userId: number, clientRequestId: string) {
  const key = productionCreateVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { clientRequestId?: unknown } | null;
    if (stored?.clientRequestId === clientRequestId) sessionStorage.removeItem(key);
  } catch {
    // The server-side request key still prevents duplicates if local cleanup fails.
  }
}

export function productionUpdateVerificationKey(userId: number | undefined) {
  return userId ? `xmt:production-update-pending:v1:user:${userId}` : null;
}

export function isProductionUpdateSnapshot(value: unknown): value is ProductionUpdateSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<ProductionUpdateSnapshot>;
  return Number.isSafeInteger(snapshot.id) && Number(snapshot.id) > 0
    && Number.isSafeInteger(snapshot.topic_id) && Number(snapshot.topic_id) > 0
    && typeof snapshot.version === 'string' && typeof snapshot.content === 'string'
    && typeof snapshot.status === 'string' && (typeof snapshot.file_path === 'string' || snapshot.file_path === null)
    && (typeof snapshot.content_json === 'string' || snapshot.content_json === null)
    && (typeof snapshot.content_markdown === 'string' || snapshot.content_markdown === null)
    && (snapshot.operator_id === null || (Number.isSafeInteger(snapshot.operator_id) && Number(snapshot.operator_id) > 0))
    && typeof snapshot.operator_name === 'string' && typeof snapshot.topic_title === 'string'
    && typeof snapshot.topic_status === 'string' && typeof snapshot.created_at === 'string'
    && typeof snapshot.updated_at === 'string';
}

export function isProductionUpdateRecord(value: unknown): value is ProductionType {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<ProductionType>;
  return Number.isSafeInteger(record.id) && Number(record.id) > 0
    && Number.isSafeInteger(record.topic_id) && Number(record.topic_id) > 0
    && typeof record.version === 'string' && typeof record.content === 'string'
    && typeof record.status === 'string' && (typeof record.file_path === 'string' || record.file_path == null)
    // Historical production rows may legitimately have no operator ID.
    && (record.operator_id == null || (Number.isSafeInteger(record.operator_id) && Number(record.operator_id) > 0))
    && typeof record.operator_name === 'string'
    && typeof record.created_at === 'string' && typeof record.updated_at === 'string'
    && typeof record.topic_title === 'string' && typeof record.topic_status === 'string'
    && (record.content_json === undefined || record.content_json === null || typeof record.content_json === 'string')
    && (record.content_markdown === undefined || record.content_markdown === null || typeof record.content_markdown === 'string');
}

export function isProductionUpdatePayload(value: unknown): value is ProductionUpdatePayload {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Partial<ProductionUpdatePayload>;
  return Number.isSafeInteger(payload.topic_id) && Number(payload.topic_id) > 0
    && typeof payload.version === 'string' && typeof payload.content === 'string'
    && typeof payload.status === 'string';
}

export function loadPendingProductionUpdateVerification(userId: number | undefined): PendingProductionUpdateVerification | null {
  const key = productionUpdateVerificationKey(userId);
  if (!key || userId === undefined || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PendingProductionUpdateVerification> | null;
    if (!value || value.userId !== userId || !Number.isSafeInteger(value.id) || Number(value.id) <= 0
      || !Number.isSafeInteger(value.page) || Number(value.page) <= 0
      || typeof value.topicTitle !== 'string' || typeof value.targetTopicTitle !== 'string'
      || typeof value.targetTopicStatus !== 'string' || typeof value.targetOperatorName !== 'string'
      || !isProductionUpdateSnapshot(value.original)
      || value.original.id !== value.id || !isProductionUpdatePayload(value.payload)
      || !['saving', 'checking', 'uncertain', 'changed', 'missing'].includes(String(value.status))) return null;
    return {
      id: Number(value.id),
      userId,
      page: Number(value.page),
      topicTitle: value.topicTitle,
      targetTopicTitle: value.targetTopicTitle,
      targetTopicStatus: value.targetTopicStatus,
      targetOperatorName: value.targetOperatorName,
      original: value.original,
      payload: value.payload,
      // A refresh always starts with a read-only server check.
      status: 'uncertain',
      readError: null,
    };
  } catch {
    return null;
  }
}

export function persistPendingProductionUpdateVerification(pending: PendingProductionUpdateVerification) {
  const key = productionUpdateVerificationKey(pending.userId);
  if (!key || typeof window === 'undefined') throw new Error('当前账号尚未确认，无法安全保存创作更新恢复状态');
  sessionStorage.setItem(key, JSON.stringify({
    id: pending.id,
    userId: pending.userId,
    page: pending.page,
    topicTitle: pending.topicTitle,
    targetTopicTitle: pending.targetTopicTitle,
    targetTopicStatus: pending.targetTopicStatus,
    targetOperatorName: pending.targetOperatorName,
    original: pending.original,
    payload: pending.payload,
    status: pending.status,
  }));
  const stored = loadPendingProductionUpdateVerification(pending.userId);
  if (!stored || stored.id !== pending.id || stored.userId !== pending.userId
    || !(Object.keys(pending.original) as Array<keyof ProductionUpdateSnapshot>)
      .every((key) => stored.original[key] === pending.original[key])
    || stored.targetTopicTitle !== pending.targetTopicTitle
    || stored.targetTopicStatus !== pending.targetTopicStatus
    || stored.targetOperatorName !== pending.targetOperatorName
    || stored.payload.topic_id !== pending.payload.topic_id || stored.payload.version !== pending.payload.version
    || stored.payload.content !== pending.payload.content || stored.payload.status !== pending.payload.status) {
    throw new Error('创作更新恢复状态未能完整保存，本次未发送修改');
  }
}

export function removeStoredProductionUpdateVerification(userId: number, id: number) {
  const key = productionUpdateVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { id?: unknown } | null;
    if (Number(stored?.id) === id) sessionStorage.removeItem(key);
  } catch {
    // A leftover marker only triggers another read-only check after reload.
  }
}

export function snapshotProductionRecord(record: ProductionType): ProductionUpdateSnapshot {
  return {
    id: Number(record.id),
    topic_id: Number(record.topic_id),
    version: String(record.version ?? ''),
    content: String(record.content ?? ''),
    status: String(record.status ?? ''),
    content_json: record.content_json == null ? null : String(record.content_json),
    content_markdown: record.content_markdown == null ? null : String(record.content_markdown),
    file_path: record.file_path == null ? null : String(record.file_path),
    operator_id: record.operator_id == null ? null : Number(record.operator_id),
    operator_name: String(record.operator_name ?? ''),
    topic_title: String(record.topic_title ?? ''),
    topic_status: String(record.topic_status ?? ''),
    created_at: String(record.created_at ?? ''),
    updated_at: String(record.updated_at ?? ''),
  };
}

export function matchesProductionUpdateTarget(record: ProductionType, pending: PendingProductionUpdateVerification) {
  const current = snapshotProductionRecord(record);
  return current.id === pending.id
    && current.topic_id === pending.payload.topic_id
    && current.version === pending.payload.version
    && current.content === pending.payload.content
    && current.content_json === pending.payload.content
    && current.content_markdown === pending.payload.content
    && current.status === pending.payload.status
    && current.file_path === pending.original.file_path
    && current.created_at === pending.original.created_at
    && current.operator_id === pending.userId
    && current.operator_name === pending.targetOperatorName
    && current.topic_title === pending.targetTopicTitle
    && current.topic_status === pending.targetTopicStatus;
}

export function matchesProductionUpdateOriginal(record: ProductionType, pending: PendingProductionUpdateVerification) {
  const current = snapshotProductionRecord(record);
  return (Object.keys(pending.original) as Array<keyof ProductionUpdateSnapshot>)
    .every((key) => current[key] === pending.original[key]);
}

export function isDefinitiveProductionUpdateRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

export function isDefinitiveProductionCreateRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![404, 408, 425, 429].includes(status);
}
