import type { createPublishing } from '../../api';
import type { PublishingUpdatePayload } from '../../api/workflow';
import type { Publishing as PublishingType } from '../../types';

export interface PendingPublishingDeleteVerification {
  id: number;
  userId: number;
  title: string;
  page: number;
  readError: string | null;
}

export type PublishingDeleteRecoveryRead =
  | { kind: 'none'; userId: number | undefined }
  | { kind: 'pending'; userId: number; pending: PendingPublishingDeleteVerification }
  | { kind: 'blocked'; userId: number | undefined; message: string };

type PublishingCreatePayload = Parameters<typeof createPublishing>[0];

export interface PendingPublishingCreateVerification {
  clientRequestId: string;
  userId: number;
  payload: PublishingCreatePayload;
  page: number;
  status: 'checking' | 'uncertain' | 'ready';
  readError: string | null;
}

export type PublishingEditValues = Pick<PublishingUpdatePayload, 'platform' | 'url' | 'status' | 'publish_time' | 'views' | 'likes' | 'shares' | 'comments'>;
export type PublishingEditPayload = PublishingEditValues & { expected_baseline?: PublishingEditValues };

export interface PendingPublishingUpdateVerification {
  id: number;
  userId: number;
  title: string;
  page: number;
  payload: PublishingEditPayload;
  original: PublishingEditValues;
  originalRecord: PublishingType;
  status: 'checking' | 'uncertain';
  readError: string | null;
}

export interface PendingPublishingDouyinLinkVerification {
  id: number;
  userId: number;
  title: string;
  page: number;
  requestedWorkId: number | null;
  originalWorkId: number | null;
  status: 'checking' | 'uncertain';
  readError: string | null;
}

function publishingDeleteVerificationKey(userId: number | undefined) {
  return userId ? `xmt:publishing-delete-pending:v1:user:${userId}` : null;
}

export function publishingCreateVerificationKey(userId: number | undefined) {
  return userId ? `xmt:publishing-create-pending:v1:user:${userId}` : null;
}

export function publishingUpdateVerificationKey(userId: number | undefined) {
  return userId ? `xmt:publishing-update-pending:v1:user:${userId}` : null;
}

export function publishingDouyinLinkVerificationKey(userId: number | undefined) {
  return userId ? `xmt:publishing-douyin-link-pending:v1:user:${userId}` : null;
}

export function readPublishingDouyinWorkId(value: unknown): number | null | undefined {
  if (value == null) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export function loadPendingPublishingDouyinLinkVerification(userId: number | undefined): PendingPublishingDouyinLinkVerification | null {
  const key = publishingDouyinLinkVerificationKey(userId);
  if (!key || userId === undefined || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PendingPublishingDouyinLinkVerification> | null;
    const requestedWorkId = readPublishingDouyinWorkId(value?.requestedWorkId);
    const originalWorkId = readPublishingDouyinWorkId(value?.originalWorkId);
    if (!value || value.userId !== userId || !Number.isSafeInteger(value.id) || Number(value.id) <= 0
      || typeof value.title !== 'string' || !Number.isSafeInteger(value.page) || Number(value.page) <= 0
      || requestedWorkId === undefined || originalWorkId === undefined) return null;
    return {
      id: Number(value.id),
      userId,
      title: value.title,
      page: Number(value.page),
      requestedWorkId,
      originalWorkId,
      status: 'uncertain',
      readError: null,
    };
  } catch {
    return null;
  }
}

export function persistPendingPublishingDouyinLinkVerification(pending: PendingPublishingDouyinLinkVerification) {
  const key = publishingDouyinLinkVerificationKey(pending.userId);
  if (!key || typeof window === 'undefined') throw new Error('当前账号尚未确认，无法安全保存关联恢复状态');
  sessionStorage.setItem(key, JSON.stringify({
    id: pending.id,
    userId: pending.userId,
    title: pending.title,
    page: pending.page,
    requestedWorkId: pending.requestedWorkId,
    originalWorkId: pending.originalWorkId,
    status: 'uncertain',
  }));
  const stored = loadPendingPublishingDouyinLinkVerification(pending.userId);
  if (!stored || stored.id !== pending.id || stored.requestedWorkId !== pending.requestedWorkId
    || stored.originalWorkId !== pending.originalWorkId) {
    throw new Error('关联恢复状态未能保存，本次未发送写入');
  }
}

export function removeStoredPublishingDouyinLinkVerification(userId: number, id: number) {
  const key = publishingDouyinLinkVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { id?: unknown } | null;
    if (Number(stored?.id) === id) sessionStorage.removeItem(key);
  } catch {
    // A read-only state check remains safe if marker cleanup fails.
  }
}

function isPublishingEditValues(value: unknown): value is PublishingEditValues {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Record<string, unknown>;
  return (payload.platform === undefined || typeof payload.platform === 'string')
    && (payload.url === undefined || typeof payload.url === 'string')
    && (payload.status === undefined || typeof payload.status === 'string')
    && (payload.publish_time === undefined || typeof payload.publish_time === 'string')
    && ['views', 'likes', 'shares', 'comments'].every((field) => {
      const metric = payload[field];
      return metric === undefined || metric === null || (typeof metric === 'number' && Number.isSafeInteger(metric) && metric >= 0);
    });
}

function isPublishingEditPayload(value: unknown): value is PublishingEditPayload {
  if (!isPublishingEditValues(value)) return false;
  const payload = value as Record<string, unknown>;
  return payload.expected_baseline === undefined || isPublishingEditValues(payload.expected_baseline);
}

export function publishingEditValues(payload: PublishingEditPayload): PublishingEditValues {
  return {
    platform: payload.platform,
    url: payload.url,
    status: payload.status,
    publish_time: payload.publish_time,
    views: payload.views,
    likes: payload.likes,
    shares: payload.shares,
    comments: payload.comments,
  };
}

export function loadPendingPublishingUpdateVerification(userId: number | undefined): PendingPublishingUpdateVerification | null {
  const key = publishingUpdateVerificationKey(userId);
  if (!key || userId === undefined || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PendingPublishingUpdateVerification> | null;
    const originalRecord = value?.originalRecord as Partial<PublishingType> | undefined;
    if (!value || value.userId !== userId || !Number.isInteger(value.id) || Number(value.id) <= 0
      || !Number.isInteger(value.page) || Number(value.page) <= 0 || typeof value.title !== 'string'
      || !isPublishingEditPayload(value.payload) || !isPublishingEditValues(value.original)
      || !originalRecord || Number(originalRecord.id) !== Number(value.id)
      || !Number.isInteger(originalRecord.topic_id) || typeof originalRecord.platform !== 'string'
      || typeof originalRecord.status !== 'string' || typeof originalRecord.url !== 'string'
      || typeof originalRecord.publish_time !== 'string') return null;
    return {
      id: Number(value.id),
      userId,
      title: value.title,
      page: Number(value.page),
      payload: value.payload,
      original: value.original,
      originalRecord: originalRecord as PublishingType,
      status: 'uncertain',
      readError: null,
    };
  } catch {
    return null;
  }
}

export function persistPublishingUpdateVerification(pending: PendingPublishingUpdateVerification) {
  const key = publishingUpdateVerificationKey(pending.userId);
  if (!key || typeof window === 'undefined') throw new Error('当前账号尚未确认，无法保存发布记录更新恢复信息');
  const marker = {
    id: pending.id,
    userId: pending.userId,
    title: pending.title,
    page: pending.page,
    payload: pending.payload,
    original: pending.original,
    originalRecord: pending.originalRecord,
    status: pending.status,
  };
  const serialized = JSON.stringify(marker);
  sessionStorage.setItem(key, serialized);
  if (sessionStorage.getItem(key) !== serialized) {
    throw new Error('发布记录更新恢复信息未能保存');
  }
}

export function removeStoredPublishingUpdateVerification(userId: number, id: number) {
  const key = publishingUpdateVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { id?: unknown } | null;
    if (Number(stored?.id) === id) sessionStorage.removeItem(key);
  } catch {
    // A read-only status check remains safe even if this session marker cannot be removed.
  }
}

export function loadPendingPublishingCreateVerification(userId: number | undefined): PendingPublishingCreateVerification | null {
  const key = publishingCreateVerificationKey(userId);
  if (!key || userId === undefined || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<PendingPublishingCreateVerification> | null;
    const payload = value?.payload as Partial<PublishingCreatePayload> | undefined;
    if (!value || value.userId !== userId || typeof value.clientRequestId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.clientRequestId)
      || !payload || !Number.isInteger(payload.topic_id) || Number(payload.topic_id) <= 0
      || typeof payload.platform !== 'string' || typeof payload.url !== 'string'
      || typeof payload.status !== 'string' || typeof payload.publish_time !== 'string'
      || !Number.isInteger(value.page) || Number(value.page) <= 0
      || !['pending', 'published', 'failed', 'scheduled'].includes(payload.status)) return null;
    const metricValues = [payload.views, payload.likes, payload.shares, payload.comments];
    if (metricValues.some((metric) => metric !== null && metric !== undefined
      && (!Number.isInteger(metric) || Number(metric) < 0))) return null;
    return {
      clientRequestId: value.clientRequestId,
      userId,
      payload: {
        topic_id: Number(payload.topic_id),
        platform: payload.platform,
        url: payload.url,
        status: payload.status,
        publish_time: payload.publish_time,
        views: payload.views == null ? null : Number(payload.views),
        likes: payload.likes == null ? null : Number(payload.likes),
        shares: payload.shares == null ? null : Number(payload.shares),
        comments: payload.comments == null ? null : Number(payload.comments),
      },
      page: Number(value.page),
      status: value.status === 'ready' ? 'ready' : 'uncertain',
      readError: null,
    };
  } catch {
    return null;
  }
}

export function removeStoredPublishingCreateVerification(userId: number, clientRequestId: string) {
  const key = publishingCreateVerificationKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null') as { clientRequestId?: unknown } | null;
    if (stored?.clientRequestId === clientRequestId) sessionStorage.removeItem(key);
  } catch {
    // Storage cleanup is best-effort; a fresh read remains safe because the server key is idempotent.
  }
}

export function persistPublishingCreateVerification(pending: PendingPublishingCreateVerification) {
  const key = publishingCreateVerificationKey(pending.userId);
  if (!key || typeof window === 'undefined') throw new Error('当前账号尚未确认，无法保存发布记录创建恢复信息');
  const serialized = JSON.stringify({
    clientRequestId: pending.clientRequestId,
    userId: pending.userId,
    payload: pending.payload,
    page: pending.page,
    status: pending.status,
  });
  sessionStorage.setItem(key, serialized);
  if (sessionStorage.getItem(key) !== serialized) {
    throw new Error('发布记录创建恢复信息未能保存');
  }
}

export function loadPendingPublishingDeleteVerification(userId: number | undefined): PublishingDeleteRecoveryRead {
  const key = publishingDeleteVerificationKey(userId);
  if (!key || typeof window === 'undefined') {
    return { kind: 'blocked', userId, message: '当前账号或浏览器会话存储尚不可用，发布页面写入已暂停。请重试读取恢复信息。' };
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) return { kind: 'none', userId };
    let value: Partial<PendingPublishingDeleteVerification>;
    try {
      value = JSON.parse(raw) as Partial<PendingPublishingDeleteVerification>;
    } catch {
      return { kind: 'blocked', userId, message: '发布记录删除恢复信息格式异常；为避免重复删除，当前发布页面写入已暂停。请修复或清除会话存储后重试读取。' };
    }
    const legacyActorScopedMarker = value.userId === undefined;
    if (!Number.isSafeInteger(userId) || Number(userId) < 1 || (!legacyActorScopedMarker && value.userId !== userId)
      || !Number.isInteger(value.id) || Number(value.id) <= 0
      || typeof value.title !== 'string' || !Number.isInteger(value.page) || Number(value.page) <= 0) {
      return { kind: 'blocked', userId, message: '发布记录删除恢复信息与当前账号不匹配或内容不完整；为避免跨账号核实或重复删除，当前发布页面写入已暂停。请重试读取恢复信息。' };
    }
    const pending = { id: Number(value.id), userId: Number(value.userId), title: value.title, page: Number(value.page), readError: null };
    if (legacyActorScopedMarker) {
      pending.userId = Number(userId);
      const migrated = JSON.stringify({ id: pending.id, userId: pending.userId, title: pending.title, page: pending.page });
      window.sessionStorage.setItem(key, migrated);
      if (window.sessionStorage.getItem(key) !== migrated) {
        return { kind: 'blocked', userId, message: '旧版删除恢复信息无法安全升级；为避免重复删除，当前发布页面写入已暂停。请检查会话存储后重试。' };
      }
    }
    return { kind: 'pending', userId: Number(userId), pending };
  } catch {
    return { kind: 'blocked', userId, message: '暂时无法读取发布记录删除恢复信息；为避免重复删除，当前发布页面写入已暂停。请重试读取恢复信息。' };
  }
}

export function persistPublishingDeleteVerification(userId: number | undefined, pending: PendingPublishingDeleteVerification) {
  const key = publishingDeleteVerificationKey(userId);
  if (!key || typeof window === 'undefined' || pending.userId !== userId) throw new Error('当前账号尚未确认，无法保存发布记录删除恢复信息');
  const serialized = JSON.stringify({ id: pending.id, userId: pending.userId, title: pending.title, page: pending.page });
  window.sessionStorage.setItem(key, serialized);
  if (window.sessionStorage.getItem(key) !== serialized) {
    throw new Error('发布记录删除恢复信息未能保存');
  }
}

export function removeStoredPublishingDeleteVerification(userId: number | undefined, id: number) {
  const key = publishingDeleteVerificationKey(userId);
  if (!key || typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) return true;
    const stored = JSON.parse(raw) as { id?: unknown; userId?: unknown } | null;
    if (Number(stored?.id) !== id || stored?.userId !== userId) return false;
    window.sessionStorage.removeItem(key);
    return window.sessionStorage.getItem(key) === null;
  } catch {
    return false;
  }
}

export function isDefinitivePublishingDeleteRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![404, 408, 425, 429].includes(status);
}

export function isDefinitivePublishingCreateRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
}

export function isDefinitivePublishingUpdateRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

export function isDefinitivePublishingDouyinLinkRejection(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}
