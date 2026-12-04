import type { User } from '../../types/index.js';
import { beijingNow, executeInsert, queryAll, queryOne } from '../../database/utils.js';
import type { CreateRetroTemplateInput, RetrospectiveListFilters } from '../../types/retrospectives.js';
import { RetrospectiveServiceError, assertAuthenticated, retrospectiveVisibilityScope, canUsePermission, parseDate, stringifyJson, parseCategory, parseStatus, parseActionStatus, formatTemplate, loadTemplate, formatAction, formatRetrospective, getRetrospectiveRow, loadSnapshots, loadActions, userCanView, userCanEdit, userCanPublish, userCanArchive, userCanManageActions, parseId, normalizeCreateRequestId, normalizeRetrospectiveUpdateRequestId, type Row } from './common.js';

export async function listRetroTemplates(user: User | undefined, includeDisabled = false) {
  assertAuthenticated(user);
  const canManageTemplates = await canUsePermission(user, 'analytics:retro:template_manage');
  const rows = await queryAll<Row>(
    `SELECT * FROM retro_templates
     WHERE status = 'active' OR ? = 1
     ORDER BY category ASC, id ASC`,
    [includeDisabled && canManageTemplates ? 1 : 0],
  );
  return { templates: await Promise.all(rows.map(formatTemplate)) };
}

export async function createRetroTemplate(user: User | undefined, input: CreateRetroTemplateInput) {
  assertAuthenticated(user);
  if (!await canUsePermission(user, 'analytics:retro:template_manage')) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号没有管理复盘模板的权限');
  }

  const name = String(input.name || '').trim();
  if (!name) {
    throw new RetrospectiveServiceError(400, 'INVALID_NAME', '请填写模板名称');
  }
  const category = parseCategory(input.category || 'custom') || 'custom';
  const now = beijingNow();
  const templateId = await executeInsert(
    `INSERT INTO retro_templates
       (name, category, description, schema_json, metric_bindings_json, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    [
      name,
      category,
      String(input.description || '').trim(),
      stringifyJson(input.schemaJson || {}),
      stringifyJson(input.metricBindingsJson || {}),
      user.id,
      now,
      now,
    ],
  );

  const row = await queryOne<Row>(`SELECT * FROM retro_templates WHERE id = ?`, [templateId]);
  return formatTemplate(row);
}

export async function listRetrospectives(user: User | undefined, filters: RetrospectiveListFilters) {
  assertAuthenticated(user);
  const status = parseStatus(filters.status);
  const category = parseCategory(filters.category);
  const params: unknown[] = [];
  const where: string[] = [];
  const visibility = await retrospectiveVisibilityScope(user);
  if (visibility.condition) {
    where.push(visibility.condition);
    params.push(...visibility.params);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  if (category) {
    where.push('t.category = ?');
    params.push(category);
  }
  if (filters.start) {
    const start = parseDate(filters.start, 'start');
    where.push('r.period_end >= ?');
    params.push(start);
  }
  if (filters.end) {
    const end = parseDate(filters.end, 'end');
    where.push('r.period_start <= ?');
    params.push(end);
  }
  if (filters.ownerId) {
    where.push('r.owner_id = ?');
    params.push(parseId(filters.ownerId, 'ownerId'));
  }
  const keyword = String(filters.keyword || '').trim();
  if (keyword) {
    if (Array.from(keyword).length < 2 || Array.from(keyword).length > 100) throw new RetrospectiveServiceError(400, 'INVALID_SEARCH', '搜索词需为 2–100 个字符');
    const pattern = `%${keyword.replace(/[\\%_]/g, '\\$&')}%`;
    where.push(`(r.title LIKE ? ESCAPE '\\' OR r.summary_md LIKE ? ESCAPE '\\' OR EXISTS (
      SELECT 1 FROM retro_actions sa WHERE sa.retro_id = r.id AND
        (sa.title LIKE ? ESCAPE '\\' OR sa.description_md LIKE ? ESCAPE '\\' OR sa.result_md LIKE ? ESCAPE '\\')
    ) OR EXISTS (SELECT 1 FROM retro_metric_snapshots sm WHERE sm.retro_id = r.id AND (sm.metric_name LIKE ? ESCAPE '\\' OR sm.value_text LIKE ? ESCAPE '\\')))`);
    params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const rows = await queryAll<Row>(
    `SELECT r.*, t.name AS template_name, t.category AS template_category,
            owner.name AS owner_name, owner.username AS owner_username,
            creator.name AS creator_name, creator.username AS creator_username,
            (SELECT COUNT(*) FROM retro_metric_snapshots s WHERE s.retro_id = r.id) AS snapshot_count,
            (SELECT COUNT(*) FROM retro_actions a WHERE a.retro_id = r.id) AS action_count
     FROM retrospectives r
     LEFT JOIN retro_templates t ON t.id = r.template_id
     LEFT JOIN users owner ON owner.id = r.owner_id
     LEFT JOIN users creator ON creator.id = r.created_by
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.period_start DESC, r.updated_at DESC, r.id DESC${keyword ? ' LIMIT ?' : ''}`,
    keyword ? [...params, Math.max(1, Math.min(12, Math.floor(filters.limit ?? 8)))] : params,
  );

  return { retrospectives: rows.map((row) => formatRetrospective(row)) };
}

export async function getHomeRetrospectiveSummary(user: User | undefined) {
  assertAuthenticated(user);
  const visibility = await retrospectiveVisibilityScope(user);
  const where = visibility.condition ? `WHERE ${visibility.condition}` : '';
  const [count, rows] = await Promise.all([
    queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM retrospectives r ${where}`,
      visibility.params,
    ),
    queryAll<Row>(
      `SELECT r.id, r.title, r.period_start, r.period_end, r.status, r.updated_at
       FROM retrospectives r
       ${where}
       ORDER BY r.period_start DESC, r.updated_at DESC, r.id DESC
       LIMIT 3`,
      visibility.params,
    ),
  ]);

  return {
    available: true,
    total: Number(count?.total || 0),
    tasks: rows.map((row) => ({
      id: Number(row.id),
      title: String(row.title || ''),
      period_start: String(row.period_start || ''),
      period_end: String(row.period_end || ''),
      status: String(row.status || 'draft'),
      updated_at: String(row.updated_at || ''),
    })),
  };
}

export async function getHomeMyRetroActionSummary(user: User | undefined) {
  assertAuthenticated(user);
  const [count, rows] = await Promise.all([
    queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM retro_actions
       WHERE owner_id = ? AND status IN ('todo', 'doing')`,
      [user.id],
    ),
    queryAll<Row>(
      `SELECT a.id, a.retro_id, a.title, a.due_date, a.status, r.title AS retro_title
       FROM retro_actions a
       JOIN retrospectives r ON r.id = a.retro_id
       WHERE a.owner_id = ? AND a.status IN ('todo', 'doing')
       ORDER BY CASE a.status WHEN 'todo' THEN 0 ELSE 1 END,
                CASE WHEN a.due_date IS NULL THEN 1 ELSE 0 END,
                a.due_date ASC,
                datetime(a.updated_at) DESC,
                a.id DESC
       LIMIT 3`,
      [user.id],
    ),
  ]);

  return {
    available: true,
    total: Number(count?.total || 0),
    tasks: rows.map((row) => ({
      id: Number(row.id),
      retro_id: Number(row.retro_id),
      title: String(row.title || ''),
      retro_title: String(row.retro_title || ''),
      due_date: row.due_date === null || row.due_date === undefined ? null : String(row.due_date),
      status: String(row.status || 'todo'),
    })),
  };
}

export async function listMyRetroActions(user: User | undefined, statusValue?: string) {
  assertAuthenticated(user);
  const params: unknown[] = [user.id];
  const where = ['a.owner_id = ?'];
  const status = statusValue === 'open' || statusValue === 'all' ? undefined : parseActionStatus(statusValue);

  if (statusValue === 'open' || !statusValue) {
    where.push(`a.status NOT IN ('done', 'cancelled')`);
  } else if (status) {
    where.push('a.status = ?');
    params.push(status);
  }

  const rows = await queryAll<Row>(
    `SELECT a.*, r.title AS retro_title,
            owner.name AS owner_name, owner.username AS owner_username,
            creator.name AS creator_name, creator.username AS creator_username
     FROM retro_actions a
     JOIN retrospectives r ON r.id = a.retro_id
     LEFT JOIN users owner ON owner.id = a.owner_id
     LEFT JOIN users creator ON creator.id = a.created_by
     WHERE ${where.join(' AND ')}
     ORDER BY CASE a.status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
              CASE WHEN a.due_date IS NULL THEN 1 ELSE 0 END,
              a.due_date ASC,
              a.updated_at DESC`,
    params,
  );

  return { actions: rows.map(formatAction) };
}

export async function listRetrospectiveDailyRisks(user: User | undefined, retroIdValue: number) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanView(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能查看该复盘的日报风险');
  }

  const rows = await queryAll<Row>(
    `SELECT i.id AS item_id, i.report_id, i.section_key, i.content_md,
            r.report_date, r.user_id, r.risk_level, r.status,
            u.name AS user_name, u.username AS username
     FROM daily_report_items i
     JOIN daily_reports r ON r.id = i.report_id
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.report_date BETWEEN ? AND ?
       AND i.section_key IN ('risk', 'risks', 'blocker', 'blockers')
       AND TRIM(COALESCE(i.content_md, '')) != ''
     ORDER BY r.report_date DESC, r.user_id ASC, i.id ASC`,
    [row.period_start, row.period_end],
  );

  return {
    risks: rows.map((item) => ({
      itemId: Number(item.item_id),
      reportId: Number(item.report_id),
      reportDate: String(item.report_date || ''),
      userId: Number(item.user_id),
      userName: String(item.user_name || item.username || ''),
      sectionKey: String(item.section_key || ''),
      contentMd: String(item.content_md || ''),
      riskLevel: String(item.risk_level || 'normal'),
      reportStatus: String(item.status || ''),
    })),
  };
}

export async function getRetrospectiveCreateRequestStatus(user: User | undefined, requestIdValue: string) {
  assertAuthenticated(user);
  const requestId = normalizeCreateRequestId(requestIdValue);
  if (!requestId) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '复盘创建请求编号无效');
  }

  const request = await queryOne<{ retrospective_id: number }>(
    `SELECT retrospective_id FROM retrospective_create_request_keys
     WHERE client_request_id = ? AND actor_id = ?`,
    [requestId, user.id],
  );
  if (!request) {
    return { state: 'not_found' as const };
  }

  const retrospective = await queryOne<{ id: number }>(
    'SELECT id FROM retrospectives WHERE id = ?',
    [request.retrospective_id],
  );
  if (!retrospective) {
    return { state: 'not_found' as const };
  }
  return { state: 'created' as const, retrospectiveId: Number(retrospective.id) };
}

export async function getRetrospectiveDetail(user: User | undefined, retroIdValue: number) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanView(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能查看该复盘');
  }

  const [template, snapshots, actions] = await Promise.all([
    loadTemplate(row.template_id),
    loadSnapshots(retroId),
    loadActions(retroId),
  ]);

  return {
    retrospective: formatRetrospective(row, { snapshotCount: snapshots.length, actionCount: actions.length }),
    template,
    snapshots,
    actions,
    permissions: {
      canEdit: await userCanEdit(user, row),
      canPublish: await userCanPublish(user, row),
      canArchive: await userCanArchive(user, row),
      canManageActions: await userCanManageActions(user),
    },
  };
}

export async function getRetrospectiveUpdateRequestStatus(
  user: User | undefined,
  retroIdValue: number,
  requestIdValue: string,
) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const requestId = normalizeRetrospectiveUpdateRequestId(requestIdValue);
  if (!requestId) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '复盘更新请求编号无效');
  }

  const request = await queryOne<{ outcome: string }>(
    `SELECT outcome FROM retrospective_update_request_keys
     WHERE actor_id = ? AND retrospective_id = ? AND client_request_id = ?`,
    [user.id, retroId, requestId],
  );
  if (!request) return { state: 'not_found' as const };
  return { state: String(request.outcome) === 'conflict' ? 'conflict' as const : 'processed' as const };
}

export type RetrospectiveDetail = Awaited<ReturnType<typeof getRetrospectiveDetail>>;
