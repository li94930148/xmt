import type {
  CreateRetroActionPayload,
  UpdateRetroActionPayload,
  UpdateRetrospectivePayload,
} from '../api/retrospectives';

export type PendingRetroSnapshotRecovery = {
  actorId: number;
  retroId: number;
  requestId: string;
  beforeSnapshotIds: number[];
};

export type PendingRetroActionCreate = {
  actorId: number;
  retroId: number;
  requestId: string;
  payload: CreateRetroActionPayload;
};

export type PendingRetroActionUpdate = {
  actorId: number;
  actionId: number;
  retroId: number;
  requestId: string;
  payload: UpdateRetroActionPayload;
  phase: 'status' | 'processed_detail' | 'conflict_detail' | 'rejected_detail';
  resetTableDraftOnSuccess?: boolean;
};

export type PendingRetroSummaryUpdate = {
  actorId: number;
  retroId: number;
  requestId: string;
  payload: { title: string; summaryMd: string; version: number };
  phase: 'status' | 'processed_detail' | 'conflict_detail' | 'rejected_detail';
};

export interface RetroRecoveryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function retroSnapshotStorageKey(actorId: number, retroId: number) {
  return `xmt:retro-snapshot:${actorId}:${retroId}`;
}

export function parsePendingRetroSnapshot(value: string, actorId: number, retroId: number): PendingRetroSnapshotRecovery | null {
  try {
    const marker = JSON.parse(value) as Partial<PendingRetroSnapshotRecovery> & { contentFingerprint?: unknown };
    const ids = marker.beforeSnapshotIds;
    if (!hasValidRecoveryMarkerFingerprint(marker as Record<string, unknown>)
      || Number(marker.actorId) !== actorId || Number(marker.retroId) !== retroId
      || typeof marker.requestId !== 'string' || !requestIdPattern.test(marker.requestId)
      || !Array.isArray(ids) || ids.length > 200
      || ids.some((id) => !Number.isSafeInteger(id) || Number(id) <= 0)
      || new Set(ids).size !== ids.length) return null;
    return { actorId, retroId, requestId: marker.requestId, beforeSnapshotIds: ids as number[] };
  } catch {
    return null;
  }
}

export function readPendingRetroSnapshot(storage: RetroRecoveryStorage, actorId: number, retroId: number) {
  if (!Number.isSafeInteger(actorId) || actorId <= 0 || !Number.isSafeInteger(retroId) || retroId <= 0) {
    return { marker: null, error: '' };
  }
  try {
    const raw = storage.getItem(retroSnapshotStorageKey(actorId, retroId));
    if (raw === null) return { marker: null, error: '' };
    const marker = parsePendingRetroSnapshot(raw, actorId, retroId);
    return marker
      ? { marker, error: '' }
      : { marker: null, error: '本机快照核验记录无法读取。为避免重复生成，快照操作已锁定。' };
  } catch {
    return { marker: null, error: '本机快照核验记录暂不可用。为避免重复生成，快照操作已锁定。' };
  }
}

export function persistRetroSnapshotMarker(storage: RetroRecoveryStorage, marker: PendingRetroSnapshotRecovery): boolean {
  const key = retroSnapshotStorageKey(marker.actorId, marker.retroId);
  try {
    if (storage.getItem(key) !== null) return false;
    const serialized = serializeRecoveryMarker(marker);
    storage.setItem(key, serialized);
    return storage.getItem(key) === serialized;
  } catch {
    return false;
  }
}

export function clearRetroSnapshotMarker(storage: RetroRecoveryStorage, marker: PendingRetroSnapshotRecovery): boolean {
  const key = retroSnapshotStorageKey(marker.actorId, marker.retroId);
  try {
    const current = storage.getItem(key);
    if (current === null) return true;
    const parsed = parsePendingRetroSnapshot(current, marker.actorId, marker.retroId);
    if (!parsed || parsed.requestId !== marker.requestId) return false;
    storage.removeItem(key);
    return storage.getItem(key) === null;
  } catch {
    return false;
  }
}

export function recoveryMarkerContentFingerprint(marker: Record<string, unknown>) {
  const content = { ...marker };
  delete content.contentFingerprint;
  const serialized = JSON.stringify(content);
  let hash = 2166136261;
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function serializeRecoveryMarker(marker: object) {
  const content = { ...(marker as Record<string, unknown>) };
  delete content.contentFingerprint;
  return JSON.stringify({ ...content, contentFingerprint: recoveryMarkerContentFingerprint(content) });
}

export function hasValidRecoveryMarkerFingerprint(marker: Record<string, unknown>) {
  if (marker.contentFingerprint === undefined) return true;
  return typeof marker.contentFingerprint === 'string'
    && marker.contentFingerprint === recoveryMarkerContentFingerprint(marker);
}

export function writeRecoveryMarkerAndReadBack(
  storage: RetroRecoveryStorage,
  key: string,
  marker: { requestId: string },
): 'written' | 'cleared' | 'other' | 'unavailable' {
  const serialized = serializeRecoveryMarker(marker);
  let writeFailed = false;
  try {
    storage.setItem(key, serialized);
  } catch {
    writeFailed = true;
    // Read-back below determines whether storage nevertheless retained the complete marker.
  }
  let stored: string | null;
  try {
    stored = storage.getItem(key);
  } catch {
    return 'unavailable';
  }
  if (stored === serialized) return 'written';
  if (stored === null) return writeFailed ? 'unavailable' : 'cleared';
  try {
    const current = JSON.parse(stored) as { requestId?: unknown } | null;
    if (!current || current.requestId !== marker.requestId) return 'other';
    storage.removeItem(key);
    return storage.getItem(key) === null ? 'cleared' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export function retroSummaryUpdateStorageKey(actorId: number, retroId: number) {
  return `xmt:retro-summary-update:${actorId}:${retroId}`;
}

export function parsePendingRetroSummaryUpdate(value: string, actorId: number, retroId: number): PendingRetroSummaryUpdate | null {
  try {
    const marker = JSON.parse(value) as Partial<PendingRetroSummaryUpdate> & { contentFingerprint?: unknown };
    if (!hasValidRecoveryMarkerFingerprint(marker as Record<string, unknown>)) return null;
    const payload = marker.payload as UpdateRetrospectivePayload | undefined;
    if (Number(marker.actorId) !== actorId || Number(marker.retroId) !== retroId
      || typeof marker.requestId !== 'string' || !requestIdPattern.test(marker.requestId)
      || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || (marker.phase !== 'status' && marker.phase !== 'processed_detail' && marker.phase !== 'conflict_detail' && marker.phase !== 'rejected_detail')
      || typeof payload.title !== 'string' || typeof payload.summaryMd !== 'string'
      || !Number.isInteger(payload.version) || payload.version < 1) {
      return null;
    }
    return {
      actorId,
      retroId,
      requestId: marker.requestId,
      payload: { title: payload.title, summaryMd: payload.summaryMd, version: payload.version },
      phase: marker.phase,
    };
  } catch {
    return null;
  }
}

export function retroActionCreateStorageKey(actorId: number, retroId: number) {
  return `xmt:retro-action-create:${actorId}:${retroId}`;
}

export function parsePendingRetroActionCreate(value: string, actorId: number, retroId: number): PendingRetroActionCreate | null {
  try {
    const marker = JSON.parse(value) as Partial<PendingRetroActionCreate> & { contentFingerprint?: unknown };
    if (!hasValidRecoveryMarkerFingerprint(marker as Record<string, unknown>)) return null;
    const payload = marker.payload as CreateRetroActionPayload | undefined;
    if (Number(marker.actorId) !== actorId || Number(marker.retroId) !== retroId
      || typeof marker.requestId !== 'string' || !requestIdPattern.test(marker.requestId)
      || !payload || typeof payload.title !== 'string' || !payload.title.trim()
      || (payload.descriptionMd !== undefined && typeof payload.descriptionMd !== 'string')
      || (payload.ownerId !== undefined && payload.ownerId !== null && !Number.isInteger(payload.ownerId))
      || (payload.dueDate !== undefined && payload.dueDate !== null && typeof payload.dueDate !== 'string')) {
      return null;
    }
    return {
      actorId,
      retroId,
      requestId: marker.requestId,
      payload: {
        title: payload.title,
        descriptionMd: payload.descriptionMd || '',
        ownerId: payload.ownerId ?? null,
        dueDate: payload.dueDate ?? null,
      },
    };
  } catch {
    return null;
  }
}

export function retroActionUpdateStorageKey(actorId: number, actionId: number) {
  return `xmt:retro-action-update:${actorId}:${actionId}`;
}

export function actionUpdateRecoveryToken(marker: PendingRetroActionUpdate) {
  return `${marker.actorId}:${marker.actionId}:${marker.requestId}:${marker.phase}`;
}

export function parsePendingRetroActionUpdate(value: string, actorId: number, actionId: number, retroId: number): PendingRetroActionUpdate | null {
  try {
    const marker = JSON.parse(value) as Partial<PendingRetroActionUpdate> & { contentFingerprint?: unknown };
    if (!hasValidRecoveryMarkerFingerprint(marker as Record<string, unknown>)) return null;
    const payload = marker.payload as UpdateRetroActionPayload | undefined;
    const validStatuses = ['todo', 'doing', 'done', 'cancelled'];
    if (Number(marker.actorId) !== actorId || Number(marker.actionId) !== actionId || Number(marker.retroId) !== retroId
      || typeof marker.requestId !== 'string' || !requestIdPattern.test(marker.requestId)
      || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || (marker.phase !== 'status' && marker.phase !== 'processed_detail' && marker.phase !== 'conflict_detail' && marker.phase !== 'rejected_detail')
      || (marker.resetTableDraftOnSuccess !== undefined && typeof marker.resetTableDraftOnSuccess !== 'boolean')
      || Object.keys(payload).some((key) => !['title', 'descriptionMd', 'ownerId', 'dueDate', 'status', 'resultMd'].includes(key))
      || Object.keys(payload).length === 0
      || (payload.title !== undefined && typeof payload.title !== 'string')
      || (payload.descriptionMd !== undefined && typeof payload.descriptionMd !== 'string')
      || (payload.ownerId !== undefined && payload.ownerId !== null && !Number.isInteger(payload.ownerId))
      || (payload.dueDate !== undefined && payload.dueDate !== null && typeof payload.dueDate !== 'string')
      || (payload.status !== undefined && !validStatuses.includes(payload.status))
      || (payload.resultMd !== undefined && typeof payload.resultMd !== 'string')) {
      return null;
    }
    return {
      actorId,
      actionId,
      retroId,
      requestId: marker.requestId,
      payload: { ...payload },
      phase: marker.phase,
      resetTableDraftOnSuccess: marker.resetTableDraftOnSuccess !== false,
    };
  } catch {
    return null;
  }
}
