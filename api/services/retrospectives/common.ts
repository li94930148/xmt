import { createHash } from 'node:crypto';
import type { User } from '../../types/index.js';
import { beijingNow, queryAll, queryOne } from '../../database/utils.js';
import { createMessage } from '../../utils/messageHelper.js';
import type { RetroActionStatus, RetrospectiveScopeType, RetrospectiveStatus, RetroTemplateCategory, UpdateRetroActionInput, UpdateRetrospectiveInput } from '../../types/retrospectives.js';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TEMPLATE_CATEGORIES: RetroTemplateCategory[] = ['weekly', 'project', 'channel', 'topic', 'daily', 'custom'];
const SCOPE_TYPES: RetrospectiveScopeType[] = ['team', 'project', 'topic', 'channel', 'user', 'daily_report', 'custom'];
const RETRO_STATUSES: RetrospectiveStatus[] = ['draft', 'published', 'archived'];
const ACTION_STATUSES: RetroActionStatus[] = ['todo', 'doing', 'done', 'cancelled'];
export const MAX_RETRO_RANGE_DAYS = 366;
export const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const RETRO_STATUS_LABELS: Record<RetrospectiveStatus, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

export const ACTION_STATUS_LABELS: Record<RetroActionStatus, string> = {
  todo: '待处理',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
};

export const RETRO_CATEGORY_LABELS: Record<RetroTemplateCategory, string> = {
  weekly: '周复盘',
  project: '项目复盘',
  channel: '渠道复盘',
  topic: '选题复盘',
  daily: '日报复盘',
  custom: '自定义',
};

export const METRIC_LABELS: Record<string, string> = {
  topics_count: '选题数量',
  production_count: '创作数量',
  publishing_count: '发布数量',
  daily_reports_submitted_count: '日报提交数',
  daily_reports_reviewed_count: '日报审核数',
  daily_reports_rejected_count: '日报退回数',
  daily_reports_risk_count: '日报风险数',
  daily_report_risk_section_nonempty: '日报风险分段数',
  daily_report_tomorrow_section_nonempty: '日报明日计划分段数',
  retro_actions_count: '复盘行动项数',
  retro_actions_done_count: '已完成行动项数',
};

export type Row = Record<string, unknown>;

export type RetrospectiveRow = Row & {
  id: number;
  template_id: number | null;
  title: string;
  scope_type: string;
  scope_id: number | null;
  period_start: string;
  period_end: string;
  status: string;
  summary_md: string | null;
  owner_id: number | null;
  published_at: string | null;
  archived_at: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export class RetrospectiveServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'RetrospectiveServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function assertAuthenticated(user?: User): asserts user is User {
  if (!user) {
    throw new RetrospectiveServiceError(401, 'UNAUTHENTICATED', '请先登录');
  }
}

export function isManager(user: User) {
  return user.role === 'admin' || user.role === 'director';
}

export async function retrospectiveVisibilityScope(user: User) {
  if (isManager(user) || await hasPermissionCode(user, 'analytics:retro:view')) {
    return { condition: null as string | null, params: [] as unknown[] };
  }
  return {
    condition: `(r.status = 'published' OR r.owner_id = ? OR r.created_by = ? OR EXISTS (
      SELECT 1 FROM retro_actions va WHERE va.retro_id = r.id AND va.owner_id = ?
    ))`,
    params: [user.id, user.id, user.id],
  };
}

export async function hasPermissionCode(user: User, code: string) {
  if (user.role === 'admin') {
    return true;
  }

  const rows = await queryAll<{ code: string }>(
    `SELECT DISTINCT p.code
     FROM permissions p
     JOIN role_permissions rp ON p.id = rp.permission_id
     JOIN user_roles ur ON rp.role_id = ur.role_id
     WHERE ur.user_id = ? AND p.code = ?`,
    [user.id, code],
  );
  return rows.length > 0;
}

export async function canUsePermission(user: User, code: string) {
  return isManager(user) || await hasPermissionCode(user, code);
}

export function parseDate(value?: string, field = 'date') {
  const date = String(value || '').trim();
  if (!DATE_RE.test(date)) {
    throw new RetrospectiveServiceError(400, 'INVALID_DATE', `${field} 必须使用 YYYY-MM-DD 格式`);
  }
  return date;
}

export function ensureDateRange(start: string, end: string) {
  const startTime = new Date(`${start}T00:00:00+08:00`).getTime();
  const endTime = new Date(`${end}T00:00:00+08:00`).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime > endTime) {
    throw new RetrospectiveServiceError(400, 'INVALID_RANGE', '复盘周期不合法');
  }

  const days = Math.floor((endTime - startTime) / 86_400_000) + 1;
  if (days > MAX_RETRO_RANGE_DAYS) {
    throw new RetrospectiveServiceError(400, 'RANGE_TOO_LARGE', '复盘周期不能超过 366 天');
  }
}

export function parseJson(raw?: string | null) {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function stringifyJson(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }
  return JSON.stringify(value);
}

export function parseCategory(value?: string): RetroTemplateCategory | undefined {
  if (!value) {
    return undefined;
  }
  if (!TEMPLATE_CATEGORIES.includes(value as RetroTemplateCategory)) {
    throw new RetrospectiveServiceError(400, 'INVALID_CATEGORY', '复盘模板类型不合法');
  }
  return value as RetroTemplateCategory;
}

export function parseStatus(value?: string): RetrospectiveStatus | undefined {
  if (!value) {
    return undefined;
  }
  if (!RETRO_STATUSES.includes(value as RetrospectiveStatus)) {
    throw new RetrospectiveServiceError(400, 'INVALID_STATUS', '复盘状态不合法');
  }
  return value as RetrospectiveStatus;
}

export function parseScopeType(value?: string): RetrospectiveScopeType {
  const scopeType = value || 'custom';
  if (!SCOPE_TYPES.includes(scopeType as RetrospectiveScopeType)) {
    throw new RetrospectiveServiceError(400, 'INVALID_SCOPE_TYPE', '复盘范围不合法');
  }
  return scopeType as RetrospectiveScopeType;
}

export function parseActionStatus(value?: string): RetroActionStatus | undefined {
  if (!value) {
    return undefined;
  }
  if (!ACTION_STATUSES.includes(value as RetroActionStatus)) {
    throw new RetrospectiveServiceError(400, 'INVALID_ACTION_STATUS', '行动项状态不合法');
  }
  return value as RetroActionStatus;
}

export async function formatTemplate(row: Row | null) {
  if (!row) {
    return null;
  }
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    category: String(row.category || 'custom'),
    description: String(row.description || ''),
    schemaJson: parseJson(String(row.schema_json || '')),
    metricBindingsJson: parseJson(String(row.metric_bindings_json || '')),
    status: String(row.status || 'active'),
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function loadTemplate(templateId?: number | null) {
  if (!templateId) {
    return null;
  }
  const row = await queryOne<Row>(`SELECT * FROM retro_templates WHERE id = ?`, [templateId]);
  return formatTemplate(row);
}

export function formatSnapshot(row: Row) {
  return {
    id: Number(row.id),
    retroId: Number(row.retro_id),
    metricKey: String(row.metric_key || ''),
    metricName: String(row.metric_name || ''),
    valueNum: row.value_num === null || row.value_num === undefined ? null : Number(row.value_num),
    valueText: row.value_text === null || row.value_text === undefined ? null : String(row.value_text),
    compareValueNum: row.compare_value_num === null || row.compare_value_num === undefined ? null : Number(row.compare_value_num),
    dimensionJson: parseJson(String(row.dimension_json || '')),
    sourceRefJson: parseJson(String(row.source_ref_json || '')),
    capturedAt: String(row.captured_at || ''),
    createdAt: String(row.created_at || ''),
  };
}

export function formatAction(row: Row) {
  return {
    id: Number(row.id),
    retroId: Number(row.retro_id),
    title: String(row.title || ''),
    descriptionMd: String(row.description_md || ''),
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
    ownerName: String(row.owner_name || row.owner_username || ''),
    dueDate: row.due_date === null || row.due_date === undefined ? null : String(row.due_date),
    status: String(row.status || 'todo') as RetroActionStatus,
    resultMd: String(row.result_md || ''),
    closedAt: row.closed_at ? String(row.closed_at) : null,
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    creatorName: String(row.creator_name || row.creator_username || ''),
    retroTitle: String(row.retro_title || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export function formatRetrospective(row: Row, counts?: { snapshotCount?: number; actionCount?: number }) {
  return {
    id: Number(row.id),
    templateId: row.template_id === null || row.template_id === undefined ? null : Number(row.template_id),
    templateName: String(row.template_name || ''),
    templateCategory: String(row.template_category || ''),
    title: String(row.title || ''),
    scopeType: String(row.scope_type || 'custom'),
    scopeId: row.scope_id === null || row.scope_id === undefined ? null : Number(row.scope_id),
    periodStart: String(row.period_start || ''),
    periodEnd: String(row.period_end || ''),
    status: String(row.status || 'draft') as RetrospectiveStatus,
    summaryMd: String(row.summary_md || ''),
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
    ownerName: String(row.owner_name || row.owner_username || ''),
    publishedAt: row.published_at ? String(row.published_at) : null,
    archivedAt: row.archived_at ? String(row.archived_at) : null,
    createdBy: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    creatorName: String(row.creator_name || row.creator_username || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
    version: Number(row.version || 1),
    snapshotCount: Number(counts?.snapshotCount ?? row.snapshot_count ?? 0),
    actionCount: Number(counts?.actionCount ?? row.action_count ?? 0),
  };
}

export async function getRetrospectiveRow(id: number) {
  return queryOne<RetrospectiveRow>(
    `SELECT r.*, t.name AS template_name, t.category AS template_category,
            owner.name AS owner_name, owner.username AS owner_username,
            creator.name AS creator_name, creator.username AS creator_username
     FROM retrospectives r
     LEFT JOIN retro_templates t ON t.id = r.template_id
     LEFT JOIN users owner ON owner.id = r.owner_id
     LEFT JOIN users creator ON creator.id = r.created_by
     WHERE r.id = ?`,
    [id],
  );
}

export async function loadSnapshots(retroId: number) {
  const rows = await queryAll<Row>(
    `SELECT * FROM retro_metric_snapshots WHERE retro_id = ? ORDER BY metric_key ASC, id ASC`,
    [retroId],
  );
  return rows.map(formatSnapshot);
}

export async function loadActions(retroId: number) {
  const rows = await queryAll<Row>(
    `SELECT a.*, r.title AS retro_title,
            owner.name AS owner_name, owner.username AS owner_username,
            creator.name AS creator_name, creator.username AS creator_username
     FROM retro_actions a
     JOIN retrospectives r ON r.id = a.retro_id
     LEFT JOIN users owner ON owner.id = a.owner_id
     LEFT JOIN users creator ON creator.id = a.created_by
     WHERE a.retro_id = ?
     ORDER BY a.status ASC, a.due_date ASC, a.id ASC`,
    [retroId],
  );
  return rows.map(formatAction);
}

export async function loadManagerUsers() {
  return queryAll<{ id: number }>(
    `SELECT id FROM users WHERE enabled = 1 AND role IN ('admin', 'director')`,
    [],
  );
}

export function notifyUser(
  userId: number | null | undefined,
  title: string,
  content: string,
  type: 'info' | 'success' | 'warning' | 'error' = 'info',
  link?: string,
) {
  if (!userId) return;
  createMessage(userId, title, content, type, link);
}

export async function notifyRetrospectivePublished(retro: RetrospectiveRow, actorId: number) {
  const recipients = new Set<number>();
  if (retro.owner_id) recipients.add(Number(retro.owner_id));
  if (retro.created_by) recipients.add(Number(retro.created_by));
  for (const manager of await loadManagerUsers()) {
    recipients.add(Number(manager.id));
  }
  recipients.delete(actorId);
  for (const userId of recipients) {
    notifyUser(
      userId,
      '复盘已发布',
      `复盘「${retro.title}」已发布，可进入详情查看结论与行动项。`,
      'success',
      `/retrospectives/${retro.id}`,
    );
  }
}

export async function notifyRetrospectiveArchived(retro: RetrospectiveRow, actorId: number) {
  const recipients = new Set<number>();
  if (retro.owner_id) recipients.add(Number(retro.owner_id));
  if (retro.created_by) recipients.add(Number(retro.created_by));
  for (const manager of await loadManagerUsers()) {
    recipients.add(Number(manager.id));
  }
  recipients.delete(actorId);
  for (const userId of recipients) {
    notifyUser(
      userId,
      '复盘已归档',
      `复盘「${retro.title}」已归档，后续仅保留查看与行动项结果更新。`,
      'info',
      `/retrospectives/${retro.id}`,
    );
  }
}

export function notifyActionAssigned(retro: RetrospectiveRow, actionTitle: string, ownerId: number | null, actorId: number) {
  if (!ownerId || ownerId === actorId) return;
  notifyUser(
    ownerId,
    '你有新的复盘行动项',
    `复盘「${retro.title}」分配了行动项「${actionTitle}」。`,
    'warning',
    `/retrospectives/${retro.id}`,
  );
}

export async function notifyActionUpdated(retroId: number, action: Row, actorId: number, beforeStatus: string, afterStatus: string) {
  const retro = await getRetrospectiveRow(retroId);
  if (!retro) return;

  const recipients = new Set<number>();
  if (retro.owner_id) recipients.add(Number(retro.owner_id));
  if (retro.created_by) recipients.add(Number(retro.created_by));
  if (action.created_by) recipients.add(Number(action.created_by));
  recipients.delete(actorId);

  const changed = beforeStatus !== afterStatus;
  for (const userId of recipients) {
    notifyUser(
      userId,
      changed ? '复盘行动项状态已更新' : '复盘行动项已更新',
      `复盘「${retro.title}」的行动项「${action.title || ''}」已更新${changed ? `：从${ACTION_STATUS_LABELS[beforeStatus as RetroActionStatus] || '未知状态'}调整为${ACTION_STATUS_LABELS[afterStatus as RetroActionStatus] || '未知状态'}` : '。'}`,
      changed && afterStatus === 'done' ? 'success' : 'info',
      `/retrospectives/${retro.id}`,
    );
  }
}

export async function userCanView(user: User, retro: RetrospectiveRow) {
  if (isManager(user) || await hasPermissionCode(user, 'analytics:retro:view')) {
    return true;
  }
  if (String(retro.status) === 'published') {
    return true;
  }
  if (Number(retro.owner_id) === user.id || Number(retro.created_by) === user.id) {
    return true;
  }
  const action = await queryOne<Row>(
    `SELECT id FROM retro_actions WHERE retro_id = ? AND owner_id = ? LIMIT 1`,
    [Number(retro.id), user.id],
  );
  return Boolean(action);
}

export async function userCanEdit(user: User, retro: RetrospectiveRow) {
  if (String(retro.status) !== 'draft') {
    return false;
  }
  return Number(retro.owner_id) === user.id ||
    Number(retro.created_by) === user.id ||
    await canUsePermission(user, 'analytics:retro:create');
}

export async function userCanPublish(user: User, retro: RetrospectiveRow) {
  return String(retro.status) === 'draft' && await canUsePermission(user, 'analytics:retro:publish');
}

export async function userCanArchive(user: User, retro: RetrospectiveRow) {
  return String(retro.status) === 'published' && await canUsePermission(user, 'analytics:retro:archive');
}

export async function userCanManageActions(user: User) {
  return await canUsePermission(user, 'analytics:retro:action_manage');
}

export function parseId(value: number | string, field = 'id') {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new RetrospectiveServiceError(400, 'INVALID_ID', `${field} 不合法`);
  }
  return id;
}

export function normalizeCreateRequestId(value?: string) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const requestId = String(value).trim().toLowerCase();
  if (!REQUEST_ID_RE.test(requestId)) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '复盘创建请求编号无效');
  }
  return requestId;
}

export function normalizeRetroActionCreateRequestId(value?: string) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const requestId = String(value).trim().toLowerCase();
  if (!REQUEST_ID_RE.test(requestId)) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '行动项创建请求编号无效');
  }
  return requestId;
}

export function normalizeRetroActionUpdateRequestId(value?: string) {
  if (value === undefined) {
    return undefined;
  }
  const requestId = String(value).trim().toLowerCase();
  if (!REQUEST_ID_RE.test(requestId)) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '行动项更新请求编号无效');
  }
  return requestId;
}

export function normalizeRetrospectiveUpdateRequestId(value?: string) {
  if (value === undefined) return undefined;
  const requestId = String(value).trim().toLowerCase();
  if (!REQUEST_ID_RE.test(requestId)) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '复盘更新请求编号无效');
  }
  return requestId;
}

export function retrospectiveUpdateFingerprint(input: UpdateRetrospectiveInput) {
  const normalizedInput = {
    title: input.title === undefined
      ? { provided: false, value: null }
      : { provided: true, value: String(input.title || '').trim() },
    summaryMd: input.summaryMd === undefined
      ? { provided: false, value: null }
      : { provided: true, value: String(input.summaryMd || '') },
    version: Number(input.version),
  };
  return createHash('sha256').update(JSON.stringify(normalizedInput)).digest('hex');
}

export function retroActionUpdateFingerprint(input: UpdateRetroActionInput) {
  const normalizedInput: Record<string, unknown> = {
    status: parseActionStatus(input.status) || null,
    resultMd: input.resultMd === undefined
      ? { provided: false, value: null }
      : { provided: true, value: String(input.resultMd || '') },
    title: input.title === undefined
      ? { provided: false, value: null }
      : { provided: true, value: String(input.title || '').trim() },
    descriptionMd: input.descriptionMd === undefined
      ? { provided: false, value: null }
      : { provided: true, value: String(input.descriptionMd || '') },
    ownerId: input.ownerId === undefined
      ? { provided: false, value: null }
      : {
        provided: true,
        value: input.ownerId === null || !input.ownerId ? null : String(input.ownerId).trim(),
      },
    dueDate: input.dueDate === undefined
      ? { provided: false, value: null }
      : {
        provided: true,
        value: input.dueDate === null || !input.dueDate ? null : String(input.dueDate).trim(),
      },
  };

  return createHash('sha256').update(JSON.stringify(normalizedInput)).digest('hex');
}

export function retroActionCreateFingerprint(input: {
  title: string;
  descriptionMd: string;
  ownerId: number;
  dueDate: string | null;
}) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function resolveExistingRetroActionCreateRequest(
  query: (sql: string, params?: unknown[]) => Promise<Row | null>,
  actorId: number,
  retroId: number,
  requestId: string,
  fingerprint: string,
) {
  const existing = await query(
    `SELECT actor_id, retro_id, action_id, request_fingerprint
     FROM retro_action_create_request_keys WHERE client_request_id = ?`,
    [requestId],
  );
  if (!existing) return null;
  if (Number(existing.actor_id) !== actorId || Number(existing.retro_id) !== retroId
    || String(existing.request_fingerprint) !== fingerprint) {
    throw new RetrospectiveServiceError(409, 'RETRO_ACTION_CREATE_REQUEST_CONFLICT', '行动项创建请求编号已用于其他内容，请先核实原请求');
  }

  const action = await query(
    'SELECT id FROM retro_actions WHERE id = ? AND retro_id = ?',
    [Number(existing.action_id), retroId],
  );
  if (!action) {
    throw new RetrospectiveServiceError(410, 'RETRO_ACTION_CREATE_REQUEST_DELETED', '该请求对应的行动项已不存在，不会因为重试而重新创建');
  }
  return Number(action.id);
}

export function retrospectiveCreateFingerprint(input: {
  title: string;
  templateId: number | null;
  scopeType: RetrospectiveScopeType;
  scopeId: number | null;
  periodStart: string;
  periodEnd: string;
  ownerId: number;
}) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export async function resolveExistingRetrospectiveCreateRequest(
  query: (sql: string, params?: unknown[]) => Promise<Row | null>,
  actorId: number,
  requestId: string,
  fingerprint: string,
) {
  const existing = await query(
    `SELECT actor_id, retrospective_id, request_fingerprint
     FROM retrospective_create_request_keys WHERE client_request_id = ?`,
    [requestId],
  );
  if (!existing) {
    return null;
  }
  if (Number(existing.actor_id) !== actorId || String(existing.request_fingerprint) !== fingerprint) {
    throw new RetrospectiveServiceError(409, 'RETRO_CREATE_REQUEST_CONFLICT', '复盘创建请求编号已用于其他内容，请核实后重试');
  }

  const retrospectiveId = Number(existing.retrospective_id);
  const retrospective = await query('SELECT id FROM retrospectives WHERE id = ?', [retrospectiveId]);
  if (!retrospective) {
    throw new RetrospectiveServiceError(410, 'RETRO_CREATE_REQUEST_DELETED', '该请求对应的复盘已不存在，不会因为重试而重新创建');
  }
  return retrospectiveId;
}

export type RetrospectiveAuditWriter = {
  execute(sql: string, params?: unknown[]): Promise<number>;
};

export async function recordAudit(
  tx: RetrospectiveAuditWriter,
  retroId: number,
  actorId: number,
  action: string,
  beforeStatus?: string,
  afterStatus?: string,
  comment?: string,
) {
  await tx.execute(
    `INSERT INTO retro_audit_logs (retro_id, actor_id, action, before_status, after_status, comment, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [retroId, actorId, action, beforeStatus || null, afterStatus || null, comment || null, beijingNow()],
  );
}
