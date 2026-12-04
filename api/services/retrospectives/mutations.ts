import type { User } from '../../types/index.js';
import { beijingNow, queryOne, runInTransaction } from '../../database/utils.js';
import type { CreateRetroActionInput, CreateRetrospectiveInput, RetroActionStatus, UpdateRetroActionInput, UpdateRetrospectiveInput } from '../../types/retrospectives.js';
import { RetrospectiveServiceError, assertAuthenticated, canUsePermission, parseDate, ensureDateRange, parseScopeType, parseActionStatus, getRetrospectiveRow, notifyRetrospectivePublished, notifyRetrospectiveArchived, notifyActionAssigned, notifyActionUpdated, userCanEdit, userCanPublish, userCanArchive, userCanManageActions, parseId, normalizeCreateRequestId, normalizeRetroActionCreateRequestId, normalizeRetroActionUpdateRequestId, normalizeRetrospectiveUpdateRequestId, retrospectiveUpdateFingerprint, retroActionUpdateFingerprint, retroActionCreateFingerprint, resolveExistingRetroActionCreateRequest, retrospectiveCreateFingerprint, resolveExistingRetrospectiveCreateRequest, recordAudit, type Row } from './common.js';
import { getRetrospectiveDetail } from './read.js';
import { countOne } from './metrics.js';

export async function createRetrospective(
  user: User | undefined,
  input: CreateRetrospectiveInput,
  requestIdValue?: string,
) {
  assertAuthenticated(user);
  const requestId = normalizeCreateRequestId(requestIdValue);

  // Preserve the legacy no-key permission and validation order. A keyed replay is
  // a read of the result already created by this actor, so it remains recoverable
  // even if create permission was revoked after the original request.
  if (!requestId && !await canUsePermission(user, 'analytics:retro:create')) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号没有创建复盘的权限');
  }

  const title = String(input.title || '').trim();
  if (!title) {
    throw new RetrospectiveServiceError(400, 'INVALID_TITLE', '请填写复盘标题');
  }
  const periodStart = parseDate(input.periodStart, 'periodStart');
  const periodEnd = parseDate(input.periodEnd, 'periodEnd');
  ensureDateRange(periodStart, periodEnd);
  const scopeType = parseScopeType(input.scopeType);
  const templateId = input.templateId ? parseId(input.templateId, 'templateId') : null;
  const ownerId = input.ownerId ? parseId(input.ownerId, 'ownerId') : user.id;
  const scopeId = input.scopeId === undefined || input.scopeId === null ? null : parseId(input.scopeId, 'scopeId');
  const fingerprint = requestId
    ? retrospectiveCreateFingerprint({ title, templateId, scopeType, scopeId, periodStart, periodEnd, ownerId })
    : undefined;

  if (requestId && fingerprint) {
    const existingId = await resolveExistingRetrospectiveCreateRequest(
      (sql, params) => queryOne<Row>(sql, params),
      user.id,
      requestId,
      fingerprint,
    );
    if (existingId !== null) {
      return getRetrospectiveDetail(user, existingId);
    }
    if (!await canUsePermission(user, 'analytics:retro:create')) {
      throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号没有创建复盘的权限');
    }
  }

  if (templateId) {
    const template = await queryOne<Row>(`SELECT id FROM retro_templates WHERE id = ?`, [templateId]);
    if (!template) {
      throw new RetrospectiveServiceError(404, 'TEMPLATE_NOT_FOUND', '复盘模板不存在');
    }
  }

  const retroId = await runInTransaction(async (tx) => {
    if (requestId && fingerprint) {
      const existingId = await resolveExistingRetrospectiveCreateRequest(
        (sql, params) => tx.queryOne<Row>(sql, params),
        user.id,
        requestId,
        fingerprint,
      );
      if (existingId !== null) {
        return existingId;
      }
    }

    const now = beijingNow();
    const createdId = await tx.executeInsert(
      `INSERT INTO retrospectives
         (template_id, title, scope_type, scope_id, period_start, period_end, status, summary_md, owner_id, created_by, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', '', ?, ?, ?, ?, 1)`,
      [templateId, title, scopeType, scopeId, periodStart, periodEnd, ownerId, user.id, now, now],
    );
    await recordAudit(tx, createdId, user.id, 'create', undefined, 'draft');
    if (requestId && fingerprint) {
      await tx.execute(
        `INSERT INTO retrospective_create_request_keys
           (client_request_id, actor_id, retrospective_id, request_fingerprint, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [requestId, user.id, createdId, fingerprint, beijingNow()],
      );
    }
    return createdId;
  });
  return getRetrospectiveDetail(user, retroId);
}

export async function updateRetrospective(
  user: User | undefined,
  retroIdValue: number,
  input: UpdateRetrospectiveInput,
  requestIdValue?: string,
) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const requestId = normalizeRetrospectiveUpdateRequestId(requestIdValue);
  if (requestId && input.version === undefined) {
    throw new RetrospectiveServiceError(400, 'VERSION_REQUIRED', '复盘结论更新需要提供当前版本号');
  }
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanEdit(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前复盘不可编辑');
  }
  const currentVersion = Number(row.version || 1);
  if (!requestId && input.version !== undefined && Number(input.version) !== currentVersion) {
    throw new RetrospectiveServiceError(409, 'VERSION_CONFLICT', '复盘已被更新，请刷新后重试');
  }

  const title = input.title === undefined ? String(row.title) : String(input.title || '').trim();
  if (!title) {
    throw new RetrospectiveServiceError(400, 'INVALID_TITLE', '请填写复盘标题');
  }
  const summaryMd = input.summaryMd === undefined ? String(row.summary_md || '') : String(input.summaryMd || '');
  const expectedVersion = input.version === undefined ? currentVersion : Number(input.version);
  const requestFingerprint = requestId ? retrospectiveUpdateFingerprint(input) : undefined;

  let conflictDetected = false;
  await runInTransaction(async (tx) => {
    if (requestId && requestFingerprint) {
      const existing = await tx.queryOne<{ request_fingerprint: string; outcome: string }>(
        `SELECT request_fingerprint, outcome FROM retrospective_update_request_keys
         WHERE actor_id = ? AND retrospective_id = ? AND client_request_id = ?`,
        [user.id, retroId, requestId],
      );
      if (existing) {
        if (String(existing.request_fingerprint) !== requestFingerprint) {
          throw new RetrospectiveServiceError(409, 'RETROSPECTIVE_UPDATE_REQUEST_CONFLICT', '复盘更新请求编号已用于其他内容，请先核实原请求');
        }
        conflictDetected = String(existing.outcome) === 'conflict';
        return;
      }
    }

    const changed = await tx.execute(
      `UPDATE retrospectives
       SET title = ?, summary_md = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
      [title, summaryMd, beijingNow(), retroId, expectedVersion],
    );
    if (changed !== 1) {
      if (requestId && requestFingerprint) {
        await tx.execute(
          `INSERT INTO retrospective_update_request_keys
            (actor_id, retrospective_id, client_request_id, request_fingerprint, outcome, created_at)
           VALUES (?, ?, ?, ?, 'conflict', ?)
           ON CONFLICT (actor_id, retrospective_id, client_request_id) DO NOTHING`,
          [user.id, retroId, requestId, requestFingerprint, beijingNow()],
        );
        const receipt = await tx.queryOne<{ request_fingerprint: string; outcome: string }>(
          `SELECT request_fingerprint, outcome FROM retrospective_update_request_keys
           WHERE actor_id = ? AND retrospective_id = ? AND client_request_id = ?`,
          [user.id, retroId, requestId],
        );
        if (!receipt || String(receipt.request_fingerprint) !== requestFingerprint) {
          throw new RetrospectiveServiceError(409, 'RETROSPECTIVE_UPDATE_REQUEST_CONFLICT', '复盘更新请求编号已用于其他内容，请先核实原请求');
        }
        conflictDetected = String(receipt.outcome) === 'conflict';
        return;
      }
      throw new RetrospectiveServiceError(409, 'VERSION_CONFLICT', '复盘已被更新，请刷新后重试');
    }
    await recordAudit(tx, retroId, user.id, 'update', String(row.status), String(row.status));
    if (requestId && requestFingerprint) {
      await tx.execute(
        `INSERT INTO retrospective_update_request_keys
          (actor_id, retrospective_id, client_request_id, request_fingerprint, outcome, created_at)
         VALUES (?, ?, ?, ?, 'processed', ?)
         ON CONFLICT (actor_id, retrospective_id, client_request_id) DO NOTHING`,
        [user.id, retroId, requestId, requestFingerprint, beijingNow()],
      );
      const receipt = await tx.queryOne<{ request_fingerprint: string; outcome: string }>(
        `SELECT request_fingerprint, outcome FROM retrospective_update_request_keys
         WHERE actor_id = ? AND retrospective_id = ? AND client_request_id = ?`,
        [user.id, retroId, requestId],
      );
      if (!receipt || String(receipt.request_fingerprint) !== requestFingerprint) {
        throw new RetrospectiveServiceError(409, 'RETROSPECTIVE_UPDATE_REQUEST_CONFLICT', '复盘更新请求编号已用于其他内容，请先核实原请求');
      }
      conflictDetected = String(receipt.outcome) === 'conflict';
    }
  });
  if (conflictDetected) {
    throw new RetrospectiveServiceError(409, 'VERSION_CONFLICT', '复盘已被更新，请刷新并核对结论后再保存');
  }
  return getRetrospectiveDetail(user, retroId);
}

export async function publishRetrospective(user: User | undefined, retroIdValue: number) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanPublish(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能发布该复盘');
  }

  const snapshotCount = await countOne(`SELECT COUNT(*) AS count FROM retro_metric_snapshots WHERE retro_id = ?`, [retroId]);
  const actionCount = await countOne(`SELECT COUNT(*) AS count FROM retro_actions WHERE retro_id = ?`, [retroId]);
  if (!String(row.summary_md || '').trim() && snapshotCount === 0 && actionCount === 0) {
    throw new RetrospectiveServiceError(400, 'EMPTY_RETRO', '发布前请先填写结论、生成快照或创建行动项');
  }

  await runInTransaction(async (tx) => {
    const now = beijingNow();
    const changed = await tx.execute(
      `UPDATE retrospectives
       SET status = 'published', published_at = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND status = ? AND version = ?`,
      [now, now, retroId, String(row.status), Number(row.version || 1)],
    );
    if (changed !== 1) {
      throw new RetrospectiveServiceError(409, 'RETRO_CHANGED', '复盘状态已变化，请刷新后重试');
    }
    await recordAudit(tx, retroId, user.id, 'publish', String(row.status), 'published');
  });
  void notifyRetrospectivePublished(row, user.id);
  return getRetrospectiveDetail(user, retroId);
}

export async function archiveRetrospective(user: User | undefined, retroIdValue: number) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanArchive(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能归档该复盘');
  }

  await runInTransaction(async (tx) => {
    const now = beijingNow();
    const changed = await tx.execute(
      `UPDATE retrospectives
       SET status = 'archived', archived_at = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND status = ? AND version = ?`,
      [now, now, retroId, String(row.status), Number(row.version || 1)],
    );
    if (changed !== 1) {
      throw new RetrospectiveServiceError(409, 'RETRO_CHANGED', '复盘状态已变化，请刷新后重试');
    }
    await recordAudit(tx, retroId, user.id, 'archive', String(row.status), 'archived');
  });
  void notifyRetrospectiveArchived(row, user.id);
  return getRetrospectiveDetail(user, retroId);
}

export async function createRetroAction(user: User | undefined, retroIdValue: number, input: CreateRetroActionInput) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  const requestId = normalizeRetroActionCreateRequestId(input.client_request_id);
  if (!requestId && String(row.status) === 'archived') {
    throw new RetrospectiveServiceError(409, 'RETRO_ARCHIVED', '复盘已归档，不能新增行动项');
  }
  if (!await userCanManageActions(user)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能创建行动项');
  }

  const title = String(input.title || '').trim();
  if (!title) {
    throw new RetrospectiveServiceError(400, 'INVALID_ACTION_TITLE', '请填写行动项标题');
  }
  const dueDate = input.dueDate ? parseDate(input.dueDate, 'dueDate') : null;
  const ownerId = input.ownerId ? parseId(input.ownerId, 'ownerId') : user.id;
  const descriptionMd = String(input.descriptionMd || '');
  const fingerprint = retroActionCreateFingerprint({ title, descriptionMd, ownerId, dueDate });

  let actionId = 0;
  let created = false;
  await runInTransaction(async (tx) => {
    if (requestId) {
      const existingId = await resolveExistingRetroActionCreateRequest(
        (sql, params) => tx.queryOne<Row>(sql, params), user.id, retroId, requestId, fingerprint,
      );
      if (existingId) {
        actionId = existingId;
        return;
      }
    }
    if (String(row.status) === 'archived') {
      throw new RetrospectiveServiceError(409, 'RETRO_ARCHIVED', '复盘已归档，不能新增行动项');
    }

    const now = beijingNow();
    actionId = await tx.executeInsert(
      `INSERT INTO retro_actions
         (retro_id, title, description_md, owner_id, due_date, status, result_md, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'todo', '', ?, ?, ?)`,
      [retroId, title, descriptionMd, ownerId, dueDate, user.id, now, now],
    );
    await recordAudit(tx, retroId, user.id, 'action_create', String(row.status), String(row.status), `action=${actionId}`);
    if (requestId) {
      await tx.execute(
        `INSERT INTO retro_action_create_request_keys
          (client_request_id, actor_id, retro_id, action_id, request_fingerprint, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [requestId, user.id, retroId, actionId, fingerprint, beijingNow()],
      );
    }
    created = true;
  });
  if (created) notifyActionAssigned(row, title, ownerId, user.id);
  return getRetrospectiveDetail(user, retroId);
}

export async function getRetroActionCreateRequestStatus(user: User | undefined, retroIdValue: number, requestIdValue: string) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue, 'retroId');
  const requestId = normalizeRetroActionCreateRequestId(requestIdValue);
  if (!requestId) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '行动项创建请求编号无效');
  }
  if (!await userCanManageActions(user)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能核实行动项创建结果');
  }

  const ledger = await queryOne<Row>(
    `SELECT action_id FROM retro_action_create_request_keys
     WHERE client_request_id = ? AND actor_id = ? AND retro_id = ?`,
    [requestId, user.id, retroId],
  );
  if (!ledger) return { state: 'not_found' as const };
  const action = await queryOne<Row>(
    'SELECT id FROM retro_actions WHERE id = ? AND retro_id = ?',
    [Number(ledger.action_id), retroId],
  );
  if (!action) return { state: 'deleted' as const };
  return { state: 'created' as const, actionId: Number(action.id) };
}

export async function getRetroActionUpdateRequestStatus(
  user: User | undefined,
  actionIdValue: number,
  requestIdValue: string,
) {
  assertAuthenticated(user);
  const actionId = parseId(actionIdValue, 'actionId');
  const requestId = normalizeRetroActionUpdateRequestId(requestIdValue);
  if (!requestId) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', '行动项更新请求编号无效');
  }

  const request = await queryOne<{ outcome: string }>(
    `SELECT outcome FROM retro_action_update_request_keys
     WHERE actor_id = ? AND action_id = ? AND client_request_id = ?`,
    [user.id, actionId, requestId],
  );
  if (!request) return { state: 'not_found' as const };
  return { state: String(request.outcome) === 'conflict' ? 'conflict' as const : 'processed' as const };
}

export async function updateRetroAction(
  user: User | undefined,
  actionIdValue: number,
  input: UpdateRetroActionInput,
  requestIdValue?: string,
) {
  assertAuthenticated(user);
  const actionId = parseId(actionIdValue, 'actionId');
  const requestId = normalizeRetroActionUpdateRequestId(requestIdValue);
  const action = await queryOne<Row>(
    `SELECT a.*, r.status AS retro_status, r.id AS parent_retro_id
     FROM retro_actions a
     JOIN retrospectives r ON r.id = a.retro_id
     WHERE a.id = ?`,
    [actionId],
  );
  if (!action) {
    throw new RetrospectiveServiceError(404, 'ACTION_NOT_FOUND', '行动项不存在或不可访问');
  }

  const canManage = await userCanManageActions(user);
  const isOwner = Number(action.owner_id) === user.id;
  if (!canManage && !isOwner) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能更新该行动项');
  }

  const nextStatus = parseActionStatus(input.status) || String(action.status || 'todo') as RetroActionStatus;
  const title = input.title === undefined || !canManage ? String(action.title || '') : String(input.title || '').trim();
  if (!title) {
    throw new RetrospectiveServiceError(400, 'INVALID_ACTION_TITLE', '请填写行动项标题');
  }
  const dueDate = input.dueDate === undefined || !canManage
    ? action.due_date === null || action.due_date === undefined ? null : String(action.due_date)
    : input.dueDate ? parseDate(input.dueDate, 'dueDate') : null;
  const ownerId = input.ownerId === undefined || !canManage
    ? action.owner_id === null || action.owner_id === undefined ? null : Number(action.owner_id)
    : input.ownerId ? parseId(input.ownerId, 'ownerId') : null;
  const requestFingerprint = requestId ? retroActionUpdateFingerprint(input) : undefined;
  const wasDone = String(action.status || '') === 'done';
  const closedAt = nextStatus === 'done'
    ? wasDone && action.closed_at ? String(action.closed_at) : beijingNow()
    : null;

  const retroId = Number(action.parent_retro_id);
  let updated = false;
  let conflictDetected = false;
  await runInTransaction(async (tx) => {
    if (requestId && requestFingerprint) {
      const existing = await tx.queryOne<{ request_fingerprint: string; outcome: string }>(
        `SELECT request_fingerprint, outcome FROM retro_action_update_request_keys
         WHERE actor_id = ? AND action_id = ? AND client_request_id = ?`,
        [user.id, actionId, requestId],
      );
      if (existing) {
        if (String(existing.request_fingerprint) !== requestFingerprint) {
          throw new RetrospectiveServiceError(409, 'RETRO_ACTION_UPDATE_REQUEST_CONFLICT', '行动项更新请求编号已用于其他内容，请核实后重试');
        }
        conflictDetected = String(existing.outcome) === 'conflict';
        return;
      }
    }

    const changed = await tx.execute(
      `UPDATE retro_actions
       SET title = ?, description_md = ?, owner_id = ?, due_date = ?, status = ?, result_md = ?, closed_at = ?, updated_at = ?
       WHERE id = ?
         AND status IS ?
         AND title IS ?
         AND description_md IS ?
         AND owner_id IS ?
         AND due_date IS ?
         AND result_md IS ?
         AND closed_at IS ?`,
      [
        title,
        input.descriptionMd === undefined || !canManage ? String(action.description_md || '') : String(input.descriptionMd || ''),
        ownerId,
        dueDate,
        nextStatus,
        input.resultMd === undefined ? String(action.result_md || '') : String(input.resultMd || ''),
        closedAt,
        beijingNow(),
        actionId,
        action.status,
        action.title,
        action.description_md,
        action.owner_id,
        action.due_date,
        action.result_md,
        action.closed_at,
      ],
    );
    if (changed !== 1) {
      if (requestId && requestFingerprint) {
        await tx.execute(
          `INSERT INTO retro_action_update_request_keys
            (actor_id, action_id, client_request_id, request_fingerprint, outcome, created_at)
           VALUES (?, ?, ?, ?, 'conflict', ?)`,
          [user.id, actionId, requestId, requestFingerprint, beijingNow()],
        );
        conflictDetected = true;
        return;
      }
      throw new RetrospectiveServiceError(409, 'ACTION_CHANGED', '行动项状态已变化，请刷新后重试');
    }
    await recordAudit(tx, retroId, user.id, 'action_update', String(action.retro_status || ''), String(action.retro_status || ''), `action=${actionId}`);
    if (requestId && requestFingerprint) {
      await tx.execute(
        `INSERT INTO retro_action_update_request_keys
          (actor_id, action_id, client_request_id, request_fingerprint, outcome, created_at)
         VALUES (?, ?, ?, ?, 'processed', ?)`,
        [user.id, actionId, requestId, requestFingerprint, beijingNow()],
      );
    }
    updated = true;
  });
  if (conflictDetected) {
    throw new RetrospectiveServiceError(409, 'ACTION_CHANGED', '行动项内容已变化，请刷新并重新编辑');
  }
  if (updated) {
    void notifyActionUpdated(retroId, action, user.id, String(action.status || ''), nextStatus);
  }
  return getRetrospectiveDetail(user, retroId);
}
