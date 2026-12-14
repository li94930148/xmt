import { beijingNow, beijingToday, queryOne, queryAll, execute, executeInsert, runInTransaction } from '../../database/utils';
import { createHash } from 'node:crypto';
import { authenticate } from '../../middleware/auth';
import { noStoreResponse } from '../../middleware/no-store';
import { requireAllPermissions, requirePermission, userHasPermission } from '../../middleware/permissions';
import { canEditAllContent, canEditProduction, canViewAllContent, canAccessTopic, getTopicScopeById, getTopicScopeByProductionId, getTopicScopeByPublishingId, getTopicScopeByShootingId, resolveCommentTopicScope } from '../../utils/access';
import { hasPublishedArchiveScriptDrift, syncPublishedArchive } from '../../services/publishedArchive';
import { resolveProductionVersionAction } from '../../services/productionVersionAction';
import { advancePublishingTopicIfResolved } from '../../modules/topics/publishing-completion';
import { canTransitionTopicStatus, isTopicAtOrBeyondStage } from '@shared/workflow/topic-state-machine';
import { insertTopicOutlineOriginSnapshot } from '../../modules/topics/production-origin-snapshot';
import { publishingMetricJoins, publishingMetricSelect } from '../../services/publishingMetrics';
import {
  createProductionReviewReply,
  createProductionReviewReplyWithRequest,
  createProductionReviewThread,
  createProductionReviewThreadWithRequest,
  getProductionReviewReplyRequestStatus,
  getProductionReviewStatusRequestStatus,
  getProductionReviewThreadRequestStatus,
  getProductionReviewThread,
  listProductionReviewThreads,
  updateProductionReviewStatus,
  updateProductionReviewStatusWithRequest,
  type ProductionReviewKind,
  type ProductionReviewStatus,
} from '../../services/productionReview';
import { buildWorkflowRuntimeContext } from '@shared/workflow/workflow_runtime';
import { broadcastToRoom, getSocketIO } from '../../utils/socket';
import { getCollaborationRoomId, getProductionVersionRoomId, COLLABORATION_EVENTS, type VersionSupersededPayload } from '../../../src/collaboration/core/events.js';
import {
  getPublishingDouyinCandidates,
  reconcilePublishingDouyinLinks,
  setPublishingDouyinLink,
} from '../../services/publishingDouyinLink.js';
import { apiLogger } from '../../observability/logger.js';
import { isBjtDateKey } from '../../../shared/time/index.js';
import {
  getApprovedWorkflowScriptSource,
  isApprovedWorkflowScriptSource,
  parseWorkflowScriptSourceReference,
} from '../../services/workflowScriptSource.js';
import {
  deleteWorkflowDocumentVersionsForDocument,
  listWorkflowDocumentVersions,
  recordWorkflowDocumentVersion,
} from '../../services/workflowDocumentVersions.js';
import {
  getWorkflowScriptBaseline,
  matchesWorkflowScriptBaseline,
  parseExpectedWorkflowScriptBaselineSource,
} from '../../services/workflowScriptBaseline.js';

export { beijingNow, beijingToday, queryOne, queryAll, execute, executeInsert, runInTransaction };
export { createHash };
export { authenticate };
export { noStoreResponse };
export { requireAllPermissions, requirePermission, userHasPermission };
export { canEditAllContent, canEditProduction, canViewAllContent, canAccessTopic, getTopicScopeById, getTopicScopeByProductionId, getTopicScopeByPublishingId, getTopicScopeByShootingId, resolveCommentTopicScope };
export { hasPublishedArchiveScriptDrift, syncPublishedArchive };
export { resolveProductionVersionAction };
export { advancePublishingTopicIfResolved };
export { canTransitionTopicStatus, isTopicAtOrBeyondStage };
export { insertTopicOutlineOriginSnapshot };
export { publishingMetricJoins, publishingMetricSelect };
export { createProductionReviewReply, createProductionReviewReplyWithRequest, createProductionReviewThread, createProductionReviewThreadWithRequest, getProductionReviewReplyRequestStatus, getProductionReviewStatusRequestStatus, getProductionReviewThreadRequestStatus, getProductionReviewThread, listProductionReviewThreads, updateProductionReviewStatus, updateProductionReviewStatusWithRequest };
export type { ProductionReviewKind, ProductionReviewStatus };
export { buildWorkflowRuntimeContext };
export { broadcastToRoom, getSocketIO };
export { getCollaborationRoomId, getProductionVersionRoomId, COLLABORATION_EVENTS };
export type { VersionSupersededPayload };
export { getPublishingDouyinCandidates, reconcilePublishingDouyinLinks, setPublishingDouyinLink };
export { apiLogger };
export { isBjtDateKey };
export { getApprovedWorkflowScriptSource, isApprovedWorkflowScriptSource, parseWorkflowScriptSourceReference };
export { deleteWorkflowDocumentVersionsForDocument, listWorkflowDocumentVersions, recordWorkflowDocumentVersion };
export { getWorkflowScriptBaseline, matchesWorkflowScriptBaseline, parseExpectedWorkflowScriptBaselineSource };

export type VersionAction = 'minor' | 'major' | 'none';
export type ArchiveSyncFeedback = 'synced' | 'pending' | 'skipped' | 'not_required';

export type VersionParts = {
  major: number;
  minor: number;
};

export type VersionRow = {
  id?: number | string | null;
  version?: string | null;
  created_at?: string | null;
};

export const LIST_PAGE_SIZE_DEFAULT = 50;
export const LIST_PAGE_SIZE_MAX = 100;
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SHA256_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/i;
export const SHOOTING_STATUS_TEXT: Record<string, string> = {
  planned: '计划中',
  in_progress: '制作中',
  completed: '已完成',
  cancelled: '已取消',
};
export const SHOOTING_STATUSES = new Set(Object.keys(SHOOTING_STATUS_TEXT));
export const PRODUCTION_STATUS_TEXT: Record<string, string> = {
  draft: '草稿',
  review: '审核中',
  approved: '已通过',
  rejected: '已驳回',
};
export const PRODUCTION_STATUSES = new Set(Object.keys(PRODUCTION_STATUS_TEXT));
export const PUBLISHING_STATUS_TEXT: Record<string, string> = {
  pending: '待发布',
  published: '已发布',
  failed: '发布异常',
  scheduled: '已定时',
};
export const PUBLISHING_STATUSES = new Set(Object.keys(PUBLISHING_STATUS_TEXT));
export const PUBLISHING_METRIC_FIELDS = ['views', 'likes', 'shares', 'comments'] as const;
export const PUBLISHING_EDIT_BASELINE_FIELDS = ['platform', 'url', 'status', 'publish_time', ...PUBLISHING_METRIC_FIELDS] as const;
export const DOUYIN_AUTHORITATIVE_FIELDS = ['platform', 'status', 'publish_time'] as const;
export const TOPIC_STAGE_TEXT: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  production: '创作中',
  shooting: '成片制作',
  publishing: '发布中',
  completed: '已完成',
};

export async function attemptPublishedArchiveSync(
  topicId: number,
  operatorId: number | undefined,
  module: 'shooting' | 'publishing',
  operation: string,
): Promise<ArchiveSyncFeedback> {
  try {
    const result = await syncPublishedArchive(topicId, operatorId);
    return result.action === 'skipped' ? 'skipped' : 'synced';
  } catch (error) {
    apiLogger.error({
      module,
      operation,
      error: { code: 'ARCHIVE_SYNC_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
    }, `api.${module}.archive_sync_failed`);
    return 'pending';
  }
}

export type WorkflowTransaction = {
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<number>;
  executeInsert(sql: string, params?: unknown[]): Promise<number>;
};

export function workflowStageConflictMessage(actualStatus: unknown, expectedStatus: string, action: string) {
  const actual = TOPIC_STAGE_TEXT[String(actualStatus)] || '未知阶段';
  const expected = TOPIC_STAGE_TEXT[expectedStatus] || expectedStatus;
  return `选题当前处于“${actual}”，需进入“${expected}”后才能${action}`;
}

export async function recordTopicStageTransition(
  tx: WorkflowTransaction,
  topicId: number | string,
  topicTitle: string,
  fromStatus: string,
  toStatus: string,
  operatorId: number | undefined,
  reason: string,
  recordedAt = beijingNow(),
) {
  const fromLabel = TOPIC_STAGE_TEXT[fromStatus] || fromStatus;
  const toLabel = TOPIC_STAGE_TEXT[toStatus] || toStatus;
  await tx.execute(
    `INSERT INTO topic_history(topic_id,action,comment,operator_id,created_at) VALUES(?,?,?,?,?)`,
    [topicId, `status_${toStatus}`, `${reason}：选题由「${fromLabel}」流转为「${toLabel}」`, operatorId ?? null, recordedAt],
  );
  await tx.execute(
    `INSERT INTO activity_log(user_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
    [operatorId ?? null, 'status_change', 'topic', `选题「${topicTitle}」状态由「${fromLabel}」变更为「${toLabel}」（${reason}）`, recordedAt],
  );
}

export async function recordPublishingStatusCorrection(
  tx: WorkflowTransaction,
  topicId: number | string,
  topicTitle: string,
  publishingId: number | string,
  fromStatus: string,
  toStatus: string,
  operatorId: number | undefined,
) {
  const fromLabel = PUBLISHING_STATUS_TEXT[fromStatus] || fromStatus;
  const toLabel = PUBLISHING_STATUS_TEXT[toStatus] || toStatus;
  const change = `发布记录 #${publishingId} 状态由「${fromLabel}」更正为「${toLabel}」`;
  const recordedAt = beijingNow();
  await tx.execute(
    `INSERT INTO topic_history(topic_id,action,comment,operator_id,created_at) VALUES(?,?,?,?,?)`,
    [topicId, 'publishing_status_changed', change, operatorId ?? null, recordedAt],
  );
  await tx.execute(
    `INSERT INTO activity_log(user_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
    [operatorId ?? null, 'status_change', 'publishing', `选题「${topicTitle}」的${change}`, recordedAt],
  );
}

export async function recordShootingStatusCorrection(
  tx: WorkflowTransaction,
  topicId: number | string,
  topicTitle: string,
  shootingId: number | string,
  fromStatus: string,
  toStatus: string,
  operatorId: number | undefined,
) {
  const fromLabel = SHOOTING_STATUS_TEXT[fromStatus] || fromStatus;
  const toLabel = SHOOTING_STATUS_TEXT[toStatus] || toStatus;
  const change = `成片记录 #${shootingId} 状态由「${fromLabel}」更正为「${toLabel}」`;
  const recordedAt = beijingNow();
  await tx.execute(
    `INSERT INTO topic_history(topic_id,action,comment,operator_id,created_at) VALUES(?,?,?,?,?)`,
    [topicId, 'shooting_status_changed', change, operatorId ?? null, recordedAt],
  );
  await tx.execute(
    `INSERT INTO activity_log(user_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
    [operatorId ?? null, 'status_change', 'shooting', `选题「${topicTitle}」的${change}`, recordedAt],
  );
}

export async function recordProductionStatusCorrection(
  tx: WorkflowTransaction,
  topicId: number | string,
  topicTitle: string,
  productionId: number | string,
  fromStatus: string,
  toStatus: string,
  operatorId: number | undefined,
) {
  const fromLabel = PRODUCTION_STATUS_TEXT[fromStatus] || fromStatus;
  const toLabel = PRODUCTION_STATUS_TEXT[toStatus] || toStatus;
  const change = `创作记录 #${productionId} 状态由「${fromLabel}」变更为「${toLabel}」`;
  const recordedAt = beijingNow();
  await tx.execute(
    `INSERT INTO topic_history(topic_id,action,comment,operator_id,created_at) VALUES(?,?,?,?,?)`,
    [topicId, 'production_status_changed', change, operatorId ?? null, recordedAt],
  );
  await tx.execute(
    `INSERT INTO activity_log(user_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
    [operatorId ?? null, 'status_change', 'production', `选题「${topicTitle}」的${change}`, recordedAt],
  );
}

export async function ensureShootingForTopic(tx: WorkflowTransaction, topicId: number | string, operatorId: number | undefined) {
  const existing = await tx.queryOne<{ id: number }>('SELECT id FROM shooting WHERE topic_id=? LIMIT 1', [topicId]);
  if (!existing) {
    await tx.executeInsert(
      `INSERT INTO shooting(topic_id,status,operator_id) VALUES(?,?,?)`,
      [topicId, 'planned', operatorId],
    );
  }
}

export async function ensurePublishingForTopic(
  tx: WorkflowTransaction,
  topicId: number | string,
  operatorId: number | undefined,
  scriptContent: string | null,
) {
  const existing = await tx.queryOne<{ id: number; script_content?: string | null }>(
    'SELECT id,script_content FROM publishing WHERE topic_id=? ORDER BY id LIMIT 1',
    [topicId],
  );
  if (!existing) {
    await tx.executeInsert(
      `INSERT INTO publishing(topic_id,status,operator_id,script_content) VALUES(?,?,?,?)`,
      [topicId, 'pending', operatorId, scriptContent],
    );
    return;
  }
  if (scriptContent && !existing.script_content) {
    const updatedAt = beijingNow();
    await tx.execute(
      `UPDATE publishing SET script_content=?,updated_at=? WHERE id=? AND (script_content IS NULL OR script_content='')`,
      [scriptContent, updatedAt, existing.id],
    );
  }
}

export async function completeShootingHandoff(
  tx: WorkflowTransaction,
  topicId: number | string,
  operatorId: number | undefined,
  scriptContent: string | null,
) {
  const topic = await tx.queryOne<{ status: string; title: string }>(
    'SELECT status,title FROM topics WHERE id=?',
    [topicId],
  );
  if (!topic || !isTopicAtOrBeyondStage(topic.status, 'shooting')) {
    return { ok: false as const, status: topic?.status };
  }

  if (topic.status === 'shooting') {
    if (!canTransitionTopicStatus(topic.status, 'publishing')) {
      return { ok: false as const, status: topic.status };
    }
    const recordedAt = beijingNow();
    const changed = await tx.execute(
      `UPDATE topics SET status='publishing', stage_entered_at=?, updated_at=? WHERE id=? AND status='shooting'`,
      [recordedAt, recordedAt, topicId],
    );
    if (changed > 0) {
      await recordTopicStageTransition(tx, topicId, topic.title, 'shooting', 'publishing', operatorId, '成片制作完成', recordedAt);
      await tx.execute(
        `INSERT INTO messages(user_id,title,content,type,created_at) VALUES(?,?,?,?,?)`,
        [operatorId, '成片制作完成', `选题「${topic.title}」成片制作已完成，进入发布管理环节`, 'success', beijingNow()],
      );
    }
  }

  await ensurePublishingForTopic(tx, topicId, operatorId, scriptContent);
  await advancePublishingTopicIfResolved(tx, topicId, operatorId);
  return { ok: true as const };
}

export function parsePositiveId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function hasProductionReviewVersion(productionId: number, version: string, currentVersion: string) {
  if (version === currentVersion) return true;
  const historical = await queryOne<{ found: number }>(
    'SELECT 1 AS found FROM production_history WHERE production_id=? AND version=? LIMIT 1',
    [productionId, version],
  );
  return Boolean(historical);
}

export function parsePublishingMetric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function publishingDateKey(value: unknown): string | null {
  if (value == null || value === '') return beijingToday();
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T].*)?$/);
  if (!match) return null;
  return isBjtDateKey(match[1]) ? match[1] : null;
}

export function parseListPagination(query: Record<string, unknown>) {
  const pageCandidate = Number.parseInt(String(query.page ?? 1), 10);
  const limitCandidate = Number.parseInt(String(query.limit ?? LIST_PAGE_SIZE_DEFAULT), 10);
  const page = Number.isFinite(pageCandidate) && pageCandidate > 0 ? pageCandidate : 1;
  const limit = Number.isFinite(limitCandidate) && limitCandidate > 0
    ? Math.min(limitCandidate, LIST_PAGE_SIZE_MAX)
    : LIST_PAGE_SIZE_DEFAULT;
  return { page, limit, offset: (page - 1) * limit };
}

export function parseVersionParts(version: string | undefined): VersionParts | null {
  const normalized = String(version || 'v1.0');
  const match = normalized.match(/^v?(\d+)\.(\d+)$/);

  if (!match) {
    return null;
  }

  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
  };
}

export function formatVersion(parts: VersionParts): string {
  return `v${parts.major}.${parts.minor}`;
}

export function isNewerVersionRow<T extends VersionRow>(
  candidate: T,
  candidateParts: VersionParts,
  existing: T,
  existingParts: VersionParts,
): boolean {
  if (candidateParts.minor !== existingParts.minor) {
    return candidateParts.minor > existingParts.minor;
  }

  const candidateTime = candidate.created_at ? new Date(candidate.created_at).getTime() : 0;
  const existingTime = existing.created_at ? new Date(existing.created_at).getTime() : 0;

  if (candidateTime !== existingTime) {
    return candidateTime > existingTime;
  }

  return Number(candidate.id || 0) > Number(existing.id || 0);
}

export function getLatestHistoryRowsByMajor<T extends VersionRow>(
  historyRows: T[],
  currentVersion?: string,
): T[] {
  const latestByMajor = new Map<number, { row: T; parts: VersionParts }>();
  const currentParts = parseVersionParts(currentVersion);

  for (const row of historyRows) {
    const parts = parseVersionParts(row.version || undefined);

    if (!parts) {
      continue;
    }

    if (currentParts?.major === parts.major && currentParts.minor >= parts.minor) {
      continue;
    }

    const existing = latestByMajor.get(parts.major);

    if (!existing || isNewerVersionRow(row, parts, existing.row, existing.parts)) {
      latestByMajor.set(parts.major, { row, parts });
    }
  }

  return Array.from(latestByMajor.values())
    .sort((a, b) => {
      if (a.parts.major !== b.parts.major) {
        return b.parts.major - a.parts.major;
      }

      return b.parts.minor - a.parts.minor;
    })
    .map(({ row }) => row);
}

export function getNextVersion(
  currentVersion: string | undefined,
  versionAction: VersionAction,
  versions: Array<{ version?: string | null }>,
): string {
  const parsedVersions = versions
    .map((row) => parseVersionParts(row.version || undefined))
    .filter((parts): parts is VersionParts => Boolean(parts));
  const currentParts = parseVersionParts(currentVersion) || { major: 1, minor: 0 };

  if (versionAction === 'none') {
    return formatVersion(currentParts);
  }

  if (versionAction === 'major') {
    const maxMajor = parsedVersions.reduce(
      (max, parts) => Math.max(max, parts.major),
      currentParts.major,
    );
    return formatVersion({ major: maxMajor + 1, minor: 0 });
  }

  if (versionAction === 'minor') {
    const maxMinorInCurrentMajor = parsedVersions.reduce(
      (max, parts) => (parts.major === currentParts.major ? Math.max(max, parts.minor) : max),
      currentParts.minor,
    );
    return formatVersion({ major: currentParts.major, minor: maxMinorInCurrentMajor + 1 });
  }

  return formatVersion(currentParts);
}

export async function cleanupProductionHistoryToLatestMinor(productionId: string | number, currentVersion: string) {
  const historyRows = await queryAll<VersionRow>(
    `SELECT id, version, created_at FROM production_history WHERE production_id = ?`,
    [productionId],
  );
  const referencedSources = await queryAll<{ script_source_version: string }>(
    `SELECT script_source_version FROM shooting
     WHERE script_source_production_id=? AND script_source_version IS NOT NULL
     UNION
     SELECT script_source_version FROM publishing
     WHERE script_source_production_id=? AND script_source_version IS NOT NULL
     UNION
     SELECT source_production_version AS script_source_version FROM workflow_document_versions
     WHERE source_production_id=? AND source_production_version IS NOT NULL
       AND document_type IN ('shooting_script','publishing_script')`,
    [productionId, productionId, productionId],
  );
  const referencedVersions = new Set(referencedSources.map((row) => row.script_source_version));
  const latestByMajor = new Map<number, { source: 'current' | 'history'; row?: VersionRow; parts: VersionParts }>();
  const currentParts = parseVersionParts(currentVersion);

  if (currentParts) {
    latestByMajor.set(currentParts.major, { source: 'current', parts: currentParts });
  }

  for (const row of historyRows) {
    const parts = parseVersionParts(row.version || undefined);

    if (!parts) {
      continue;
    }

    const existing = latestByMajor.get(parts.major);

    if (!existing) {
      latestByMajor.set(parts.major, { source: 'history', row, parts });
      continue;
    }

    const currentRow = existing.row || {};
    const shouldReplace =
      parts.minor > existing.parts.minor ||
      (parts.minor === existing.parts.minor &&
        existing.source !== 'current' &&
        isNewerVersionRow(row, parts, currentRow, existing.parts));

    if (shouldReplace) {
      latestByMajor.set(parts.major, { source: 'history', row, parts });
    }
  }

  const deleteIds = historyRows
    .filter((row) => {
      if (row.version && referencedVersions.has(row.version)) return false;
      const parts = parseVersionParts(row.version || undefined);
      const latest = parts ? latestByMajor.get(parts.major) : null;

      if (!parts || !latest) {
        return false;
      }

      if (latest.source === 'current') {
        return parts.minor <= latest.parts.minor;
      }

      return parts.minor < latest.parts.minor || row.id !== latest.row?.id;
    })
    .map((row) => row.id)
    .filter((id): id is number | string => id !== null && id !== undefined);

  for (const historyId of deleteIds) {
    await execute(
      `DELETE FROM production_history
       WHERE id=? AND production_id=?
         AND NOT EXISTS (
           SELECT 1 FROM shooting
           WHERE script_source_production_id=? AND script_source_version=production_history.version
         )
         AND NOT EXISTS (
           SELECT 1 FROM publishing
           WHERE script_source_production_id=? AND script_source_version=production_history.version
         )
         AND NOT EXISTS (
           SELECT 1 FROM workflow_document_versions
           WHERE document_type IN ('shooting_script','publishing_script')
             AND source_production_id=?
             AND source_production_version=production_history.version
         )`,
      [historyId, productionId, productionId, productionId, productionId],
    );
  }
}
