import { createAsyncRouter } from '../../middleware/async-router.js';
import type { Response } from 'express';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../../utils/response.js';
import * as workflowCommon from './common.js';
import { parseWorkflowListSearch } from '../../utils/workflow-list-search.js';
const {
  COLLABORATION_EVENTS,
  PRODUCTION_STATUSES,
  apiLogger,
  authenticate,
  beijingNow,
  broadcastToRoom,
  canAccessTopic,
  canEditProduction,
  canTransitionTopicStatus,
  canViewAllContent,
  cleanupProductionHistoryToLatestMinor,
  createHash,
  ensureShootingForTopic,
  getCollaborationRoomId,
  getLatestHistoryRowsByMajor,
  getNextVersion,
  getProductionVersionRoomId,
  getSocketIO,
  getTopicScopeById,
  getTopicScopeByProductionId,
  insertTopicOutlineOriginSnapshot,
  isTopicAtOrBeyondStage,
  noStoreResponse,
  parsePositiveId,
  queryAll,
  queryOne,
  recordProductionStatusCorrection,
  recordTopicStageTransition,
  requirePermission,
  resolveProductionVersionAction,
  runInTransaction,
  workflowStageConflictMessage,
} = workflowCommon;
type VersionAction = workflowCommon.VersionAction;
type VersionRow = workflowCommon.VersionRow;
type VersionSupersededPayload = workflowCommon.VersionSupersededPayload;
type WorkflowTransaction = workflowCommon.WorkflowTransaction;
const router = createAsyncRouter();

function sendCompatibleSuccess<T extends Record<string, unknown>>(res: Response, data: T) {
  return sendSuccess(res, data, undefined, 200, data);
}

router.get('/production', noStoreResponse, authenticate, requirePermission('production:view'), async (req, res) => {
  try {
    const { topic_id } = req.query;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    if (search && Array.from(search).length < 2) return sendCompatibleApiError(res, '搜索词至少需要 2 个字符', 400, 'VALIDATION_ERROR');
    if (search) {
      const canViewAll = canViewAllContent(req.user);
      const query = `SELECT p.id, p.topic_id, p.version, p.status, p.updated_at, t.title AS topic_title FROM production p
                     LEFT JOIN topics t ON t.id = p.topic_id WHERE 1=1${topic_id ? ' AND p.topic_id = ?' : ''}
                     AND INSTR(LOWER(COALESCE(NULLIF(p.content_markdown, ''), p.content, '')), LOWER(?)) > 0${canViewAll ? '' : ' AND (t.creator_id = ? OR t.assignee_id = ? OR p.operator_id = ?)'}
                     ORDER BY p.updated_at DESC, p.id DESC LIMIT ?`;
      const searchParams: unknown[] = topic_id ? [topic_id, search] : [search];
      if (!canViewAll) searchParams.push(req.user!.id, req.user!.id, req.user!.id);
      searchParams.push(8);
      const results = await queryAll(query, searchParams);
      return sendSuccessWithPagination(res, results, results.length, 1, 8);
    }
    const listSearch = parseWorkflowListSearch(req.query.list_query);
    if (listSearch === null) return sendCompatibleApiError(res, '搜索内容无效', 400, 'VALIDATION_ERROR');
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
    let query = `SELECT p.*, COALESCE(p.content_markdown, p.content) as contentMarkdown, COALESCE(p.content_json, p.content) as contentJson, u.name as operator_name, t.title as topic_title, t.status as topic_status FROM production p
                 LEFT JOIN users u ON p.operator_id = u.id
                 LEFT JOIN topics t ON p.topic_id = t.id WHERE 1=1`;
    let countQuery = `SELECT COUNT(*) as total FROM production p
                      LEFT JOIN topics t ON p.topic_id = t.id WHERE 1=1`;
    const params: any[] = [];
    const countParams: any[] = [];
    if (topic_id) {
      query += ` AND p.topic_id = ?`;
      countQuery += ` AND p.topic_id = ?`;
      params.push(topic_id);
      countParams.push(topic_id);
    }
    if (listSearch) {
      const condition = ` AND (instr(lower(COALESCE(t.title, '')), lower(?)) > 0 OR instr(lower(COALESCE(p.version, '')), lower(?)) > 0)`;
      query += condition;
      countQuery += condition;
      params.push(listSearch, listSearch);
      countParams.push(listSearch, listSearch);
    }
    if (!canViewAllContent(req.user)) {
      const userId = req.user!.id;
      query += ` AND (t.creator_id = ? OR t.assignee_id = ? OR p.operator_id = ?)`;
      countQuery += ` AND (t.creator_id = ? OR t.assignee_id = ? OR p.operator_id = ?)`;
      params.push(userId, userId, userId);
      countParams.push(userId, userId, userId);
    }
    query += ` ORDER BY p.created_at DESC, p.id DESC`;
    if (hasPagination) query += ` LIMIT ? OFFSET ?`;
    if (hasPagination) params.push(limit, (page - 1) * limit);
    const productions = await queryAll(query, params);
    if (!hasPagination) return sendSuccess(res, productions);
    const totalRow = await queryOne<{ total: number }>(countQuery, countParams);
    return sendSuccessWithPagination(res, productions, Number(totalRow?.total || 0), page, limit);
  } catch (error) {
    return sendSafeServerError(res, '获取创作列表失败', 'workflow.production.list', error);
  }
});

router.get('/production/create-request/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return sendCompatibleApiError(res, '创作请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const request = await queryOne<{ production_id: number; topic_id: number | null }>(
      `SELECT k.production_id,p.topic_id
       FROM production_create_request_keys k
       LEFT JOIN production p ON p.id=k.production_id
       WHERE k.client_request_id=? AND k.creator_id=?`,
      [requestId, Number(req.user?.id)],
    );
    if (!request) return sendCompatibleApiError(res, '尚未找到对应创作记录', 404, 'RESOURCE_NOT_FOUND');
    if (request.topic_id === null) return sendCompatibleApiError(res, '对应创作记录已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    const topic = await getTopicScopeByProductionId(request.production_id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该创作请求状态', 403, 'PERMISSION_DENIED');
    const productionId = Number(request.production_id);
    return sendCompatibleSuccess(res, { productionId });
  } catch (error) {
    return sendSafeServerError(res, '核实创作记录创建状态失败', 'workflow.production.create_status.read', error);
  }
});

router.post('/production', authenticate, requirePermission('production:update'), async (req, res) => {
  try {
    const { topic_id, version, content, status = 'draft' } = req.body;
    if (typeof status !== 'string' || !PRODUCTION_STATUSES.has(status)) {
      return sendCompatibleApiError(res, '创作状态无效', 400, 'VALIDATION_ERROR');
    }
    const originType = req.body.origin_type;
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (originType !== undefined && originType !== 'topic_outline') {
      return sendCompatibleApiError(res, '创作来源类型无效', 400, 'VALIDATION_ERROR');
    }
    if (rawClientRequestId !== undefined && rawClientRequestId !== null
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) {
      return sendCompatibleApiError(res, '创作请求编号无效', 400, 'VALIDATION_ERROR');
    }
    if (!topic_id) return sendCompatibleApiError(res, '选题ID不能为空', 400, 'VALIDATION_ERROR');
    const topic = await getTopicScopeById(topic_id);
    if (!topic) return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限操作该选题的创作记录', 403, 'PERMISSION_DENIED');
    if (status === 'approved' && !isTopicAtOrBeyondStage(topic.status, 'approved')) {
      return sendCompatibleApiError(res, workflowStageConflictMessage(topic.status, 'approved', '创建已通过的创作记录'), 409, 'WORKFLOW_STAGE_CONFLICT');
    }
    const contentMarkdown = req.body.contentMarkdown || content;
    const contentJson = req.body.contentJson || content;
    const requestFingerprint = clientRequestId
      ? createHash('sha256').update(JSON.stringify([
        Number(topic_id), version ?? null, content ?? null, contentMarkdown ?? null, contentJson ?? null,
        String(status), originType ?? null,
      ])).digest('hex')
      : '';
    const creation = await runInTransaction(async (tx) => {
      if (clientRequestId) {
        const existing = await tx.queryOne<{
          production_id: number;
          creator_id: number;
          request_fingerprint: string;
        }>(
          `SELECT production_id,creator_id,request_fingerprint FROM production_create_request_keys WHERE client_request_id=?`,
          [clientRequestId],
        );
        if (existing) {
          if (Number(existing.creator_id) !== Number(req.user?.id) || existing.request_fingerprint !== requestFingerprint) {
            return { conflict: true as const };
          }
          const existingProduction = await tx.queryOne<{ id: number }>(
            'SELECT id FROM production WHERE id=?',
            [existing.production_id],
          );
          return existingProduction
            ? { ok: true as const, id: Number(existing.production_id), created: false }
            : { deleted: true as const };
        }
      }
      const currentTopic = await tx.queryOne<{ status: string; title: string; outline: string | null }>(
        'SELECT status,title,outline FROM topics WHERE id=?',
        [topic_id],
      );
      if (!currentTopic) return { ok: false as const, reason: 'topic-missing' as const };
      const originOutlineSnapshot = originType === 'topic_outline' ? String(currentTopic.outline || '') : null;
      if (originOutlineSnapshot !== null && (typeof content !== 'string' || content !== originOutlineSnapshot)) {
        return { ok: false as const, reason: 'outline-changed' as const };
      }
      if (status === 'approved' && currentTopic.status !== topic.status) {
        return { ok: false as const, reason: 'stale-stage' as const, status: currentTopic.status };
      }
      if (status === 'approved' && !isTopicAtOrBeyondStage(currentTopic.status, 'approved')) {
        return { ok: false as const, reason: 'invalid-stage' as const, status: currentTopic.status };
      }
      if (status === 'approved' && currentTopic.status === 'approved') {
        if (!canTransitionTopicStatus(currentTopic.status, 'production')) {
          return { ok: false as const, reason: 'invalid-stage' as const, status: currentTopic.status };
        }
        const recordedAt = beijingNow();
        const advanced = await tx.execute(
          `UPDATE topics SET status='production', stage_entered_at=?, updated_at=? WHERE id=? AND status='approved'`,
          [recordedAt, recordedAt, topic_id],
        );
        if (advanced === 0) return { ok: false as const, reason: 'stale-stage' as const, status: currentTopic.status };
        await recordTopicStageTransition(tx, topic_id, currentTopic.title, 'approved', 'production', req.user?.id, '创作记录已通过审核', recordedAt);
      }

      const id = await tx.executeInsert(
        `INSERT INTO production (topic_id, version, content, content_markdown, content_json, status, operator_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [topic_id, version, content, contentMarkdown, contentJson, status, req.user?.id],
      );
      if (originOutlineSnapshot !== null) await insertTopicOutlineOriginSnapshot(tx, id, Number(topic_id), originOutlineSnapshot);
      if (clientRequestId) {
        await tx.execute(
          `INSERT INTO production_create_request_keys(client_request_id,creator_id,production_id,request_fingerprint,created_at)
           VALUES(?,?,?,?,?)`,
          [clientRequestId, Number(req.user?.id), id, requestFingerprint, beijingNow()],
        );
      }
      return { ok: true as const, id, created: true };
    });
    if ('conflict' in creation) {
      return sendCompatibleApiError(res, '创作请求编号已用于其他内容，请先核实原请求状态。', 409, 'PRODUCTION_CREATE_REQUEST_CONFLICT');
    }
    if ('deleted' in creation) {
      return sendCompatibleApiError(res, '该请求对应的创作记录已删除，不会因为重试而重新创建。', 410, 'PRODUCTION_MISSING', { deleted: true });
    }
    if (!creation.ok) {
      if (creation.reason === 'topic-missing') return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
      if (creation.reason === 'outline-changed') {
        return sendCompatibleApiError(res, '选题大纲已更新；请刷新选题后再开始创作。', 409, 'TOPIC_OUTLINE_CHANGED');
      }
      return sendCompatibleApiError(res,
        creation.reason === 'stale-stage'
          ? '选题阶段已发生变化，请刷新后重新创建创作记录'
          : workflowStageConflictMessage(creation.status, 'approved', '创建已通过的创作记录'),
        409, 'WORKFLOW_STAGE_CONFLICT');
    }
    if (creation.created) broadcastToRoom('production', 'production:created', { id: creation.id, topic_id: req.body.topic_id });
    return sendCompatibleSuccess(res, {
      message: '创作记录添加成功',
      productionId: creation.id,
      ...(clientRequestId ? { idempotent_replay: !creation.created } : {}),
    });
  } catch (error) {
    return sendSafeServerError(res, '添加创作记录失败', 'workflow.production.create', error);
  }
});

router.get('/production/:id', noStoreResponse, authenticate, requirePermission('production:view'), async (req, res) => {
  try {
    const production = await queryOne(`SELECT p.*, COALESCE(p.content_markdown, p.content) as contentMarkdown, COALESCE(p.content_json, p.content) as contentJson, origin.source_type as origin_source_type, origin.source_content_snapshot as origin_source_content_snapshot, origin.source_outline_version as origin_source_outline_version, origin.source_topic_id as origin_source_topic_id, origin.captured_at as origin_captured_at, u.name as operator_name, t.title as topic_title, t.status as topic_status FROM production p LEFT JOIN users u ON p.operator_id = u.id LEFT JOIN topics t ON p.topic_id = t.id LEFT JOIN production_origin_snapshots origin ON origin.production_id = p.id WHERE p.id = ?`, [req.params.id]);
    if (!production) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByProductionId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该创作记录', 403, 'PERMISSION_DENIED');
    return sendSuccess(res, { ...production, can_edit: canEditProduction(req.user, topic) });
  } catch (error) {
    return sendSafeServerError(res, '获取创作详情失败', 'workflow.production.detail', error);
  }
});

router.put('/production/:id', authenticate, requirePermission('production:update'), async (req, res) => {
  try {
    const { id } = req.params;
    const {
      topic_id,
      version,
      content,
      status,
      change_type = 'minor',
      version_action,
      expected_content,
    } = req.body;
    if (status !== undefined && (typeof status !== 'string' || !PRODUCTION_STATUSES.has(status))) {
      return sendCompatibleApiError(res, '创作状态无效', 400, 'VALIDATION_ERROR');
    }
    if (!topic_id) return sendCompatibleApiError(res, '选题ID不能为空', 400, 'VALIDATION_ERROR');
    const existingProduction = await queryOne(`SELECT * FROM production WHERE id = ?`, [id]);
    if (!existingProduction) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const originalTopic = await getTopicScopeByProductionId(id);
    if (!canEditProduction(req.user, originalTopic)) return sendCompatibleApiError(res, '无权限修改该创作记录', 403, 'PERMISSION_DENIED');
    const nextTopic = await getTopicScopeById(topic_id);
    if (!nextTopic) return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!canEditProduction(req.user, nextTopic)) return sendCompatibleApiError(res, '无权限关联到目标选题', 403, 'PERMISSION_DENIED');
    const approvalTransition = status === 'approved' && existingProduction.status !== 'approved';
    if (approvalTransition && !isTopicAtOrBeyondStage(nextTopic.status, 'production')) {
      return sendCompatibleApiError(res, workflowStageConflictMessage(nextTopic.status, 'production', '审核通过创作记录'), 409, 'WORKFLOW_STAGE_CONFLICT');
    }

    const currentVersion = String(existingProduction.version || version || 'v1.0');
    if (version && String(version) !== currentVersion) {
      return sendCompatibleApiError(res, `当前版本 ${version} 已被 ${currentVersion} 替代，请切换到最新版本后继续编辑`, 409, 'PRODUCTION_VERSION_SUPERSEDED', { currentVersion });
    }
    if (typeof expected_content === 'string' && expected_content !== String(existingProduction.content || '')) {
      if (version_action === 'none' && content === existingProduction.content && status === existingProduction.status) {
        return sendCompatibleSuccess(res, { message: '创作记录已同步', version: currentVersion });
      }
      return sendCompatibleApiError(res, '其他协作者已保存更新，你的内容尚未覆盖对方。请先复制当前编辑内容，再刷新页面核对。', 409, 'PRODUCTION_CONTENT_CONFLICT');
    }
    // Ordinary edits (including older clients omitting version_action) never create a version.
    // Only an explicit version command may do so.
    const resolvedVersionAction: VersionAction = resolveProductionVersionAction(version_action);

    const shouldCreateHistory =
      resolvedVersionAction !== 'none' && (
        version_action === 'major' ||
        version_action === 'minor' ||
        content !== existingProduction.content ||
        status !== existingProduction.status ||
        Number(topic_id) !== Number(existingProduction.topic_id)
      );

    const existingVersions = await queryAll<{ version: string | null }>(
      `SELECT version FROM production_history WHERE production_id = ?`,
      [id],
    );
    const newVersion =
      resolvedVersionAction === 'none'
        ? currentVersion
        : getNextVersion(currentVersion, resolvedVersionAction, [
            { version: currentVersion },
            ...existingVersions,
          ]);

    const contentMarkdown = req.body.contentMarkdown || content;
    const contentJson = req.body.contentJson || content;
    const guarded = typeof expected_content === 'string';
    const productionUpdatedAt = beijingNow();
    const updateProductionSql =
      `UPDATE production SET topic_id = ?, version = ?, content = ?, content_markdown = ?, content_json = ?, status = ?, operator_id = ?, updated_at = ? WHERE id = ?${guarded ? " AND COALESCE(content, '') = ? AND COALESCE(version, 'v1.0') = ?" : ''}`;
    const updateProductionParams = guarded
      ? [topic_id, newVersion, content, contentMarkdown, contentJson, status, req.user?.id, productionUpdatedAt, id, expected_content, currentVersion]
      : [topic_id, newVersion, content, contentMarkdown, contentJson, status, req.user?.id, productionUpdatedAt, id];
    const historySql = `INSERT INTO production_history (production_id, version, content, content_markdown, content_json, status, change_type, operator_id, version_state, superseded_by_version, superseded_at, material_draft_snapshot_html, source_topic_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const historyParams = [
      id,
      currentVersion,
      existingProduction.content,
      existingProduction.content_markdown || existingProduction.content,
      existingProduction.content_json || existingProduction.content,
      existingProduction.status,
      resolvedVersionAction === 'major' ? 'major' : 'minor',
      req.user?.id,
      resolvedVersionAction === 'major' ? 'superseded' : 'historical',
      null,
      resolvedVersionAction === 'major' ? beijingNow() : null,
    ];
    const persistHistorySnapshot = async (tx: WorkflowTransaction) => {
      if (!shouldCreateHistory) return;
      const materialDraft = await tx.queryOne<{ content_html: string | null }>(
        'SELECT content_html FROM production_material_drafts WHERE production_id=?',
        [id],
      );
      await tx.execute(historySql, [
        ...historyParams,
        materialDraft?.content_html ?? '',
        Number(existingProduction.topic_id),
      ]);
    };

    if (approvalTransition) {
      const handoff = await runInTransaction(async (tx) => {
        const latestProduction = await tx.queryOne<{ topic_id: number; status: string }>(
          'SELECT topic_id,status FROM production WHERE id=?',
          [id],
        );
        if (!latestProduction) return { ok: false as const, code: 'PRODUCTION_MISSING' };
        if (Number(latestProduction.topic_id) !== Number(existingProduction.topic_id)
          || latestProduction.status !== existingProduction.status) {
          return { ok: false as const, code: 'PRODUCTION_STATUS_CONFLICT' };
        }
        const topic = await tx.queryOne<{ status: string; title: string }>(
          'SELECT status,title FROM topics WHERE id=?',
          [topic_id],
        );
        if (!topic || !isTopicAtOrBeyondStage(topic.status, 'production')) {
          return { ok: false as const, code: 'WORKFLOW_STAGE_CONFLICT', status: topic?.status };
        }
        if (topic.status === 'production' && !canTransitionTopicStatus(topic.status, 'shooting')) {
          return { ok: false as const, code: 'WORKFLOW_STAGE_CONFLICT', status: topic.status };
        }
        const changed = await tx.execute(updateProductionSql, updateProductionParams);
        if (guarded && changed === 0) {
          const latest = await tx.queryOne<{ version: string; content: string; status: string }>(
            'SELECT version,content,status FROM production WHERE id=?',
            [id],
          );
          if (!(version_action === 'none' && latest?.version === newVersion && latest.content === content && latest.status === status)) {
            return { ok: false as const, code: 'PRODUCTION_CONTENT_CONFLICT' };
          }
        }
        await persistHistorySnapshot(tx);
        if (resolvedVersionAction === 'major') {
          await tx.execute(
            `UPDATE production_history SET superseded_by_version=? WHERE production_id=? AND version=? AND version_state='superseded'`,
            [newVersion, id, currentVersion],
          );
        }
        if (status !== existingProduction.status) {
          await recordProductionStatusCorrection(
            tx,
            topic_id,
            topic.title,
            id,
            String(existingProduction.status || 'draft'),
            String(status),
            req.user?.id,
          );
        }
        let advanced = false;
        const recordedAt = beijingNow();
        if (topic.status === 'production') {
          advanced = (await tx.execute(
            `UPDATE topics SET status='shooting', stage_entered_at=?, updated_at=? WHERE id=? AND status='production'`,
            [recordedAt, recordedAt, topic_id],
          )) > 0;
        }
        if (advanced) {
          await recordTopicStageTransition(tx, topic_id, topic.title, 'production', 'shooting', req.user?.id, '创作记录已通过审核', recordedAt);
        }
        await ensureShootingForTopic(tx, topic_id, req.user?.id);
        if (advanced) {
          await tx.execute(
            `INSERT INTO messages (user_id,title,content,type,created_at) VALUES (?,?,?,?,?)`,
            [req.user?.id, '创作审核通过', `选题「${topic.title}」创作已通过审核，进入成片制作环节`, 'success', beijingNow()],
          );
        }
        return { ok: true as const };
      });
      if (!handoff.ok) {
        if (handoff.code === 'PRODUCTION_MISSING') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
        const conflict = handoff.code === 'WORKFLOW_STAGE_CONFLICT';
        const conflictCode = conflict
          ? 'WORKFLOW_STAGE_CONFLICT'
          : handoff.code === 'PRODUCTION_STATUS_CONFLICT'
            ? 'PRODUCTION_STATUS_CONFLICT'
            : 'PRODUCTION_CONTENT_CONFLICT';
        return sendCompatibleApiError(res,
          conflict
            ? workflowStageConflictMessage(handoff.status, 'production', '审核通过创作记录')
            : handoff.code === 'PRODUCTION_STATUS_CONFLICT'
              ? '创作记录状态已被其他协作者修改，请刷新页面核对后重试'
              : '其他协作者已保存更新，你的内容尚未覆盖对方。请先刷新页面核对后重试。',
          409, conflictCode);
      }
    } else if (status !== undefined && status !== existingProduction.status) {
      const correction = await runInTransaction(async (tx) => {
        const latest = await tx.queryOne<{ topic_id: number; status: string }>(
          'SELECT topic_id,status FROM production WHERE id=?',
          [id],
        );
        if (!latest) return { ok: false as const, reason: 'missing' as const };
        if (Number(latest.topic_id) !== Number(existingProduction.topic_id) || latest.status !== existingProduction.status) {
          return { ok: false as const, reason: 'stale-record' as const };
        }
        const topic = await tx.queryOne<{ title: string }>('SELECT title FROM topics WHERE id=?', [topic_id]);
        if (!topic) return { ok: false as const, reason: 'missing-topic' as const };

        const changed = await tx.execute(updateProductionSql, updateProductionParams);
        if (guarded && changed === 0) {
          const current = await tx.queryOne<{ version: string; content: string; status: string }>(
            'SELECT version,content,status FROM production WHERE id=?',
            [id],
          );
          if (!(version_action === 'none' && current?.version === newVersion && current.content === content && current.status === status)) {
            return { ok: false as const, reason: 'content-conflict' as const };
          }
        } else if (changed === 0) {
          return { ok: false as const, reason: 'stale-record' as const };
        }

        await persistHistorySnapshot(tx);
        if (resolvedVersionAction === 'major') {
          await tx.execute(
            `UPDATE production_history SET superseded_by_version=? WHERE production_id=? AND version=? AND version_state='superseded'`,
            [newVersion, id, currentVersion],
          );
        }
        await recordProductionStatusCorrection(
          tx,
          topic_id,
          topic.title,
          id,
          String(existingProduction.status || 'draft'),
          String(status),
          req.user?.id,
        );
        return { ok: true as const };
      });

      if (!correction.ok) {
        if (correction.reason === 'missing') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
        if (correction.reason === 'missing-topic') return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
        return sendCompatibleApiError(res,
          correction.reason === 'content-conflict'
            ? '其他协作者已保存更新，你的内容尚未覆盖对方。请先刷新页面核对后重试。'
            : '创作记录状态已被其他协作者修改，请刷新页面核对后重试',
          409, correction.reason === 'content-conflict' ? 'PRODUCTION_CONTENT_CONFLICT' : 'PRODUCTION_STATUS_CONFLICT');
      }
    } else {
      const save = await runInTransaction(async (tx) => {
        const changed = await tx.execute(updateProductionSql, updateProductionParams);
        if (changed === 0) {
          if (guarded) {
            const latest = await tx.queryOne<{ version: string; content: string; status: string }>(
              'SELECT version,content,status FROM production WHERE id = ?',
              [id],
            );
            if (version_action === 'none' && latest?.version === newVersion && latest.content === content && latest.status === status) {
              return { ok: true as const, synced: true as const, version: latest.version };
            }
            return { ok: false as const, reason: latest ? 'content-conflict' as const : 'missing' as const };
          }
          return { ok: false as const, reason: 'missing' as const };
        }
        await persistHistorySnapshot(tx);
        if (resolvedVersionAction === 'major') {
          await tx.execute(
            `UPDATE production_history SET superseded_by_version = ? WHERE production_id = ? AND version = ? AND version_state = 'superseded'`,
            [newVersion, id, currentVersion],
          );
        }
        return { ok: true as const, synced: false as const, version: newVersion };
      });
      if (!save.ok && save.reason === 'missing') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
      if (!save.ok) {
        return sendCompatibleApiError(res, '其他协作者已保存更新，你的内容尚未覆盖对方。请先复制当前编辑内容，再刷新页面核对。', 409, 'PRODUCTION_CONTENT_CONFLICT');
      }
      if (save.synced) return sendCompatibleSuccess(res, { message: '创作记录已同步', version: save.version });
    }

    if (resolvedVersionAction !== 'none') {
      try {
        await cleanupProductionHistoryToLatestMinor(id, newVersion);
      } catch (cleanupError) {
        apiLogger.warn({
          module: 'workflow',
          operation: 'production.history_cleanup_failed',
          error: { code: 'HISTORY_CLEANUP_FAILED', name: cleanupError instanceof Error ? cleanupError.name : 'UnknownError' },
        }, 'api.workflow.production_history_cleanup_failed');
      }
    }
    broadcastToRoom('production', 'production:updated', { id: Number(req.params.id) });
    if (resolvedVersionAction === 'major') {
      const payload: VersionSupersededPayload = {
        productionId: Number(id), topicId: Number(topic_id), fromVersion: currentVersion, toVersion: newVersion, toVersionId: Number(id),
        createdBy: { id: Number(req.user?.id), name: String(req.user?.name || '协作者') }, createdAt: beijingNow(),
      };
      getSocketIO()?.to(getCollaborationRoomId('production', id)).emit(COLLABORATION_EVENTS.VERSION_SUPERSEDED, payload);
      getSocketIO()?.to(getProductionVersionRoomId(id, currentVersion)).emit(COLLABORATION_EVENTS.VERSION_SUPERSEDED, payload);
    }
    return sendCompatibleSuccess(res, { message: '创作记录更新成功', version: newVersion });
  } catch (error) {
    return sendSafeServerError(res, '更新创作记录失败', 'workflow.production.update', error);
  }
});

router.delete('/production/:id', authenticate, requirePermission('production:delete'), async (req, res) => {
  try {
    const deletion = await runInTransaction(async (tx) => {
      const production = await tx.queryOne<{
        id: number;
        topic_id: number | null;
        version: string | null;
        creator_id: number | null;
        assignee_id: number | null;
        participant_id: number | null;
        topic_title: string | null;
      }>(
        `SELECT p.id,p.topic_id,p.version,t.creator_id,t.assignee_id,p.operator_id AS participant_id,t.title AS topic_title
         FROM production p LEFT JOIN topics t ON t.id=p.topic_id WHERE p.id=?`,
        [req.params.id],
      );
      if (!production) return { ok: false as const, reason: 'missing' as const };
      if (!canEditProduction(req.user, production)) return { ok: false as const, reason: 'forbidden' as const };
      const referencedSource = await tx.queryOne<{ found: number }>(
        `SELECT 1 AS found FROM shooting WHERE script_source_production_id=?
         UNION ALL
         SELECT 1 AS found FROM publishing WHERE script_source_production_id=?
         UNION ALL
         SELECT 1 AS found FROM workflow_document_versions
         WHERE source_production_id=?
           AND source_production_version IS NOT NULL
           AND document_type IN ('shooting_script','publishing_script')
         LIMIT 1`,
        [req.params.id, req.params.id, req.params.id],
      );
      if (referencedSource) return { ok: false as const, reason: 'source-in-use' as const };
      const historyCount = Number((await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*) AS count FROM production_history WHERE production_id=?`,
        [production.id],
      ))?.count || 0);
      const deleted = await tx.execute(`DELETE FROM production WHERE id = ?`, [production.id]);
      if (deleted === 0) return { ok: false as const, reason: 'missing' as const };
      await tx.execute(`DELETE FROM production_history WHERE production_id = ?`, [production.id]);
      const recordedAt = beijingNow();
      const topicTitle = production.topic_title || '未关联选题';
      const auditDetail = `删除创作记录 #${production.id}（${production.version || '未标注版本'}），选题「${topicTitle}」；同时清除 ${historyCount} 条创作历史版本。`;
      await tx.execute(
        `INSERT INTO topic_history(topic_id,action,comment,operator_id,created_at) VALUES(?,?,?,?,?)`,
        [production.topic_id ?? null, 'production_deleted', auditDetail, req.user?.id ?? null, recordedAt],
      );
      await tx.execute(
        `INSERT INTO activity_log(user_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
        [req.user?.id ?? null, 'delete', 'production', auditDetail, recordedAt],
      );
      return { ok: true as const };
    });
    if (!deletion.ok && deletion.reason === 'source-in-use') {
      return sendCompatibleApiError(res, '该创作记录仍被成片或发布剧本引用，暂不能删除；请先处理这些来源关联。', 409, 'PRODUCTION_SCRIPT_SOURCE_IN_USE');
    }
    if (!deletion.ok && deletion.reason === 'forbidden') {
      return sendCompatibleApiError(res, '无权限删除该创作记录', 403, 'PERMISSION_DENIED');
    }
    if (!deletion.ok) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    broadcastToRoom('production', 'production:deleted', { id: Number(req.params.id) });
    return sendCompatibleSuccess(res, { message: '创作记录删除成功' });
  } catch (error) {
    return sendSafeServerError(res, '删除创作记录失败', 'workflow.production.delete', error);
  }
});

router.get('/production/:id/history', noStoreResponse, authenticate, requirePermission('production:view'), async (req, res) => {
  try {
    const topic = await getTopicScopeByProductionId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该创作记录历史', 403, 'PERMISSION_DENIED');
    const production = await queryOne<{ version: string | null }>(
      `SELECT version FROM production WHERE id = ?`,
      [req.params.id],
    );
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return sendCompatibleApiError(res, '分页参数无效', 400, 'VALIDATION_ERROR');
    const requestedVersion = typeof req.query.version === 'string' ? req.query.version.trim() : '';
    if (requestedVersion) {
      if (requestedVersion.length > 64) return sendCompatibleApiError(res, '版本编号无效', 400, 'VALIDATION_ERROR');
      const exactVersion = await queryOne<Record<string, unknown>>(
        `SELECT ph.id,ph.production_id,ph.version,ph.content,ph.content_markdown,ph.status,
                ph.change_type,ph.comment,ph.operator_id,ph.created_at,ph.version_state,
                ph.superseded_by_version,ph.superseded_at,ph.material_draft_snapshot_html,u.name AS operator_name
         FROM production_history ph
         LEFT JOIN users u ON u.id=ph.operator_id
         WHERE ph.production_id=? AND ph.version=?
         ORDER BY ph.created_at DESC,ph.id DESC
         LIMIT 1`,
        [req.params.id, requestedVersion],
      );
      if (!exactVersion) return sendCompatibleApiError(res, '指定的创作版本历史不存在', 404, 'RESOURCE_NOT_FOUND');
      return sendSuccessWithPagination(res, [exactVersion], 1, 1, 1);
    }
    // Walk small metadata batches to identify the latest minor in each major.
    // Large historical content is fetched only for the requested page.
    const metadata: Array<VersionRow & { id: number }> = [];
    let offset = 0;
    while (true) {
      const batch = await queryAll<VersionRow & { id: number }>('SELECT id, version, created_at FROM production_history WHERE production_id = ? ORDER BY created_at DESC, id DESC LIMIT 200 OFFSET ?', [req.params.id, offset]);
      metadata.push(...batch);
      if (batch.length < 200) break;
      offset += batch.length;
    }
    const selected = getLatestHistoryRowsByMajor(metadata, production?.version || undefined);
    const ids = selected.slice((page - 1) * limit, page * limit).map((row) => row.id);
    if (!ids.length) return sendSuccessWithPagination(res, [], selected.length, page, limit);
    const includeContent = req.query.include_content !== '0';
    const fields = includeContent ? 'ph.id,ph.production_id,ph.version,ph.content,ph.content_markdown,ph.status,ph.change_type,ph.comment,ph.operator_id,ph.created_at,ph.version_state,ph.superseded_by_version,ph.superseded_at,ph.material_draft_snapshot_html' : 'ph.id,ph.production_id,ph.version,ph.status,ph.change_type,ph.operator_id,ph.created_at,ph.version_state';
    const rows = await queryAll<Record<string, unknown>>(`SELECT ${fields},u.name AS operator_name FROM production_history ph LEFT JOIN users u ON ph.operator_id=u.id WHERE ph.production_id=? AND ph.id IN (${ids.map(() => '?').join(',')})`, [req.params.id, ...ids]);
    const byId = new Map(rows.map((row) => [Number(row.id), row]));
    return sendSuccessWithPagination(res, ids.map((id) => byId.get(id)).filter(Boolean), selected.length, page, limit);
  } catch (error) {
    return sendSafeServerError(res, '获取版本历史失败', 'workflow.production.history', error);
  }
});

router.get('/production/:id/source-snapshot', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('production:view'), async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const version = typeof req.query.version === 'string' ? req.query.version.trim() : '';
    const requestedSourceTopicId = req.query.source_topic_id === undefined
      ? undefined
      : typeof req.query.source_topic_id === 'string' ? parsePositiveId(req.query.source_topic_id) : null;
    if (!productionId || !version || version.length > 64
      || (req.query.source_topic_id !== undefined && requestedSourceTopicId === null)) {
      return sendCompatibleApiError(res, '创作来源版本信息不完整', 400, 'VALIDATION_ERROR');
    }

    // Resolve provenance from stored history. The stage/archive topic may differ after
    // reassignment, so client-supplied topic ids can only constrain the result, never select it.
    const sourceCandidates = await queryAll<{
      source_kind: string;
      source_topic_id: number | null;
      participant_id: number | null;
    }>(
      `SELECT 'current' AS source_kind,p.topic_id AS source_topic_id,p.operator_id AS participant_id
       FROM production p
       WHERE p.id=? AND p.version=?
       UNION ALL
       SELECT 'history' AS source_kind,ph.source_topic_id,NULL AS participant_id
       FROM production_history ph
       WHERE ph.production_id=? AND ph.source_topic_id IS NOT NULL AND ph.version=?`,
      [productionId, version, productionId, version],
    );
    const sourceTopicId = sourceCandidates.length === 1 ? parsePositiveId(sourceCandidates[0].source_topic_id) : null;
    if (!sourceTopicId || (requestedSourceTopicId !== undefined && requestedSourceTopicId !== sourceTopicId)) {
      return sendCompatibleApiError(res, '创作来源版本不可用', 404, 'RESOURCE_NOT_FOUND');
    }
    const sourceTopic = await queryOne<{
      id: number;
      title: string;
      creator_id: number | null;
      assignee_id: number | null;
      participant_id: number | null;
    }>(
      'SELECT id,title,creator_id,assignee_id FROM topics WHERE id=?',
      [sourceTopicId],
    );
    if (!sourceTopic) return sendCompatibleApiError(res, '创作来源版本不可用', 404, 'RESOURCE_NOT_FOUND');
    if (!canAccessTopic(req.user, {
      ...sourceTopic,
      participant_id: sourceCandidates[0].source_kind === 'current'
        ? parsePositiveId(sourceCandidates[0].participant_id)
        : null,
    })) {
      return sendCompatibleApiError(res, '无权限查看该创作来源选题', 403, 'PERMISSION_DENIED');
    }

    // Return only the exact row selected above; never fall through to the current row.
    const snapshots = sourceCandidates[0].source_kind === 'current'
      ? await queryAll<Record<string, unknown>>(
        `SELECT p.id AS production_id,p.topic_id AS source_topic_id,p.version,
                COALESCE(p.content_markdown,p.content,'') AS content,
                p.content_markdown,p.status,p.created_at,
                COALESCE(p.updated_at,p.created_at) AS version_timestamp,u.name AS operator_name
         FROM production p LEFT JOIN users u ON u.id=p.operator_id
         WHERE p.id=? AND p.topic_id=? AND p.version=?`,
        [productionId, sourceTopicId, version],
      )
      : await queryAll<Record<string, unknown>>(
        `SELECT ph.production_id,ph.source_topic_id,ph.version,
                COALESCE(ph.content_markdown,ph.content,'') AS content,
                ph.content_markdown,ph.status,ph.created_at,
                ph.created_at AS version_timestamp,u.name AS operator_name
         FROM production_history ph LEFT JOIN users u ON u.id=ph.operator_id
         WHERE ph.production_id=? AND ph.source_topic_id=? AND ph.version=?`,
        [productionId, sourceTopicId, version],
      );
    if (snapshots.length !== 1) return sendCompatibleApiError(res, '创作来源版本不可用', 404, 'RESOURCE_NOT_FOUND');

    const snapshot = {
      ...snapshots[0],
      source_topic_id: sourceTopic.id,
      source_topic_title: sourceTopic.title,
    };
    return sendCompatibleSuccess(res, snapshot);
  } catch (error) {
    return sendSafeServerError(res, '读取创作来源快照失败', 'workflow.production.source_snapshot', error);
  }
});

export default router;
