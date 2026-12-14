import { createAsyncRouter } from '../../middleware/async-router.js';
import type { Response } from 'express';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../../utils/response.js';
import * as workflowCommon from './common.js';
const {
  SHOOTING_STATUSES,
  apiLogger,
  attemptPublishedArchiveSync,
  authenticate,
  beijingNow,
  broadcastToRoom,
  canAccessTopic,
  canEditProduction,
  canViewAllContent,
  completeShootingHandoff,
  createHash,
  deleteWorkflowDocumentVersionsForDocument,
  execute,
  getApprovedWorkflowScriptSource,
  getWorkflowScriptBaseline,
  getTopicScopeById,
  getTopicScopeByShootingId,
  hasPublishedArchiveScriptDrift,
  isApprovedWorkflowScriptSource,
  listWorkflowDocumentVersions,
  matchesWorkflowScriptBaseline,
  noStoreResponse,
  parseListPagination,
  parseWorkflowScriptSourceReference,
  parseExpectedWorkflowScriptBaselineSource,
  queryAll,
  queryOne,
  recordShootingStatusCorrection,
  recordWorkflowDocumentVersion,
  requirePermission,
  runInTransaction,
  userHasPermission,
  workflowStageConflictMessage,
} = workflowCommon;
type ArchiveSyncFeedback = workflowCommon.ArchiveSyncFeedback;
const router = createAsyncRouter();

function sendCompatibleSuccess<T extends Record<string, unknown>>(res: Response, data: T) {
  return sendSuccess(res, data, undefined, 200, data);
}

router.get('/shooting', noStoreResponse, authenticate, async (req, res) => {
  try {
    const { topic_id } = req.query;
    const searchValue = req.query.search;
    if (topic_id !== undefined && typeof topic_id !== 'string') {
      return sendCompatibleApiError(res, '选题编号无效', 400, 'VALIDATION_ERROR');
    }
    if (searchValue !== undefined && (typeof searchValue !== 'string' || searchValue.length > 200)) {
      return sendCompatibleApiError(res, '搜索内容无效', 400, 'VALIDATION_ERROR');
    }
    const search = typeof searchValue === 'string' ? searchValue.trim() : '';
    const scopeConditions: string[] = [];
    const scopeParams: unknown[] = [];
    if (topic_id) { scopeConditions.push('s.topic_id = ?'); scopeParams.push(topic_id); }
    if (!canViewAllContent(req.user)) {
      const userId = req.user!.id;
      scopeConditions.push('(t.creator_id = ? OR t.assignee_id = ? OR s.operator_id = ?)');
      scopeParams.push(userId, userId, userId);
    }
    const scopeWhere = scopeConditions.length ? ` AND ${scopeConditions.join(' AND ')}` : '';
    const scopedFrom = `FROM shooting s LEFT JOIN topics t ON s.topic_id = t.id WHERE 1=1${scopeWhere}`;
    let query = `SELECT s.*, u.name as operator_name, t.title as topic_title, t.status as topic_status FROM shooting s LEFT JOIN users u ON s.operator_id = u.id LEFT JOIN topics t ON s.topic_id = t.id WHERE 1=1${scopeWhere}`;
    const params = [...scopeParams];
    if (search) {
      query += ` AND (instr(lower(COALESCE(t.title, '')), lower(?)) > 0 OR instr(lower(COALESCE(s.location, '')), lower(?)) > 0)`;
      params.push(search, search);
    }
    const { page, limit, offset } = parseListPagination(req.query);
    const total = await queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM (${query}) AS shooting_list`, params);
    const summaryRow = await queryOne<{ today: number; active: number; handoff: number; done: number }>(
      `SELECT
        -- plan_date is stored as a Beijing civil date (or Beijing-local datetime); keep its date key local.
        COALESCE(SUM(CASE WHEN substr(CAST(s.plan_date AS TEXT), 1, 10) = ? AND s.status IN ('planned','pending') THEN 1 ELSE 0 END), 0) AS today,
        COALESCE(SUM(CASE WHEN s.status = 'in_progress' THEN 1 ELSE 0 END), 0) AS active,
        COALESCE(SUM(CASE WHEN s.status IN ('planned','pending') THEN 1 ELSE 0 END), 0) AS handoff,
        COALESCE(SUM(CASE WHEN s.status = 'completed' THEN 1 ELSE 0 END), 0) AS done
       ${scopedFrom}`,
      [workflowCommon.beijingToday(), ...scopeParams],
    );
    query += ` ORDER BY s.created_at DESC LIMIT ? OFFSET ?`;
    const data = await queryAll(query, [...params, limit, offset]);
    const summary = {
      today: Number(summaryRow?.today || 0),
      active: Number(summaryRow?.active || 0),
      handoff: Number(summaryRow?.handoff || 0),
      done: Number(summaryRow?.done || 0),
    };
    return sendSuccessWithPagination(res, data, Number(total?.total || 0), page, limit, undefined, { summary });
  } catch (error) {
    return sendSafeServerError(res, '获取拍摄列表失败', 'workflow.shooting.list.read', error);
  }
});

router.get('/shooting/create-request/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return sendCompatibleApiError(res, '成片制作请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const request = await queryOne<{ shooting_id: number; topic_id: number | null }>(
      `SELECT k.shooting_id,s.topic_id
       FROM shooting_create_request_keys k
       LEFT JOIN shooting s ON s.id=k.shooting_id
       WHERE k.client_request_id=? AND k.creator_id=?`,
      [requestId, Number(req.user?.id)],
    );
    if (!request) return sendCompatibleApiError(res, '尚未找到对应制作计划', 404, 'RESOURCE_NOT_FOUND');
    if (request.topic_id === null) return sendCompatibleApiError(res, '对应制作计划已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    const topic = await getTopicScopeByShootingId(request.shooting_id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该制作计划请求状态', 403, 'PERMISSION_DENIED');
    const shootingId = Number(request.shooting_id);
    return sendCompatibleSuccess(res, { shootingId });
  } catch (error) {
    return sendSafeServerError(res, '核实制作计划创建状态失败', 'workflow.shooting.create_status.read', error);
  }
});

router.get('/shooting/:id', noStoreResponse, authenticate, async (req, res) => {
  try {
    const shooting = await queryOne(`SELECT s.*, u.name as operator_name, t.title as topic_title, t.status as topic_status FROM shooting s LEFT JOIN users u ON s.operator_id = u.id LEFT JOIN topics t ON s.topic_id = t.id WHERE s.id = ?`, [req.params.id]);
    if (!shooting) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByShootingId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该成片制作记录', 403, 'PERMISSION_DENIED');

    // 获取关联的已通过审核的创作记录
    const production = await queryOne(`SELECT p.id, p.version, p.content, p.content_markdown, p.status, p.created_at, p.updated_at, COALESCE(p.updated_at,p.created_at) AS version_timestamp, u.name as operator_name FROM production p LEFT JOIN users u ON p.operator_id = u.id WHERE p.topic_id = ? AND p.status = 'approved' ORDER BY p.updated_at DESC LIMIT 1`, [(shooting as any).topic_id]);
    const shootingSourceFields = shooting as {
      topic_id?: number | string;
      script_source_production_id?: number | null;
      script_source_version?: string | null;
    };
    const scriptSourceProduction = shootingSourceFields.script_source_production_id && shootingSourceFields.script_source_version
        ? await getApprovedWorkflowScriptSource(Number(shootingSourceFields.topic_id), {
        productionId: Number(shootingSourceFields.script_source_production_id),
        version: String(shootingSourceFields.script_source_version),
      })
      : null;
    let publishedArchiveScriptSyncPending: boolean | null = null;
    let canSyncPublishedArchive = false;
    try {
      const [archiveDrift, hasWorkflowPermission] = await Promise.all([
        hasPublishedArchiveScriptDrift(Number(shootingSourceFields.topic_id)),
        req.user ? userHasPermission(req.user.id, 'workflow:shooting') : Promise.resolve(false),
      ]);
      publishedArchiveScriptSyncPending = archiveDrift;
      canSyncPublishedArchive = hasWorkflowPermission && canEditProduction(req.user, topic);
    } catch (error) {
      apiLogger.error({
        module: 'shooting',
        operation: 'archive.script_sync_status_read_failed',
        error: { code: 'ARCHIVE_STATUS_UNAVAILABLE', name: error instanceof Error ? error.name : 'UnknownError' },
      }, 'api.shooting.archive_status_unavailable');
    }

    return sendSuccess(res, {
      ...shooting,
      production: production || null,
      script_source_production: scriptSourceProduction || null,
      published_archive_script_sync_pending: publishedArchiveScriptSyncPending,
      can_sync_published_archive: canSyncPublishedArchive,
    });
  } catch (error) {
    return sendSafeServerError(res, '获取成片制作记录失败', 'workflow.shooting.detail.read', error);
  }
});

router.post('/shooting/:id/archive-sync', authenticate, requirePermission('workflow:shooting'), async (req, res) => {
  try {
    const shooting = await queryOne<{ topic_id: number }>('SELECT topic_id FROM shooting WHERE id=?', [req.params.id]);
    if (!shooting) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByShootingId(req.params.id);
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限同步该选题的发布归档', 403, 'PERMISSION_DENIED');

    const archiveSync = await attemptPublishedArchiveSync(
      Number(shooting.topic_id),
      req.user?.id,
      'shooting',
      'archive.manual_retry_failed',
    );
    if (archiveSync === 'pending') {
      return sendCompatibleApiError(res, '归档暂未同步，请稍后重试', 503, 'ARCHIVE_SYNC_FAILED', { archiveSync });
    }
    return sendCompatibleSuccess(res, {
      message: archiveSync === 'skipped' ? '当前没有可更新的已发布内容，历史归档保持不变' : '发布归档已同步',
      archiveSync,
    });
  } catch (error) {
    return sendSafeServerError(res, '同步发布归档失败', 'workflow.shooting.archive_sync', error);
  }
});

router.get('/shooting/:id/versions', noStoreResponse, authenticate, async (req, res) => {
  try {
    const shooting = await queryOne<{ id: number }>('SELECT id FROM shooting WHERE id=?', [req.params.id]);
    if (!shooting) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByShootingId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该成片制作记录', 403, 'PERMISSION_DENIED');
    return sendSuccess(res, await listWorkflowDocumentVersions('shooting_script', req.params.id));
  } catch (error) {
    return sendSafeServerError(res, '获取剧本版本历史失败', 'workflow.shooting.versions.read', error);
  }
});

router.put('/shooting/:id', authenticate, requirePermission('workflow:shooting'), async (req, res) => {
  try {
    const { id } = req.params;
    const { topic_id, plan_date, location, equipment, status, script_content } = req.body;
    const versionAction = req.body.version_action;
    const expectedContent = req.body.expected_content;
    const expectedSource = parseExpectedWorkflowScriptBaselineSource(req.body || {});
    if (script_content !== undefined && typeof script_content !== 'string') {
      return sendCompatibleApiError(res, '剧本内容格式无效', 400, 'VALIDATION_ERROR');
    }
    if (script_content !== undefined && (typeof expectedContent !== 'string' || !expectedSource)) {
      return sendCompatibleApiError(res, '成片剧本缺少可核对的编辑基线，本次更新未保存。请重新加载记录后再编辑。', 409, 'WORKFLOW_SCRIPT_BASELINE_REQUIRED');
    }
    if (versionAction !== undefined && versionAction !== 'none' && versionAction !== 'minor' && versionAction !== 'major') {
      return sendCompatibleApiError(res, '剧本版本操作无效', 400, 'VALIDATION_ERROR');
    }
    if ((versionAction === 'minor' || versionAction === 'major')
      && (script_content === undefined || typeof expectedContent !== 'string'
        || topic_id !== undefined || plan_date !== undefined || location !== undefined || equipment !== undefined || status !== undefined)) {
      return sendCompatibleApiError(res, '创建剧本版本时仅能提交剧本内容及其来源，并须提供预期原稿', 400, 'VALIDATION_ERROR');
    }
    const scriptSourceParse = parseWorkflowScriptSourceReference(req.body || {});
    if (scriptSourceParse.kind === 'invalid' || (scriptSourceParse.kind === 'valid' && script_content === undefined)) {
      return sendCompatibleApiError(res, '剧本来源版本信息无效', 400, 'VALIDATION_ERROR');
    }
    if (status !== undefined && (typeof status !== 'string' || !SHOOTING_STATUSES.has(status))) {
      return sendCompatibleApiError(res, '成片制作状态无效', 400, 'VALIDATION_ERROR');
    }
    const updateFields: string[] = [];
    const params: any[] = [];
    if (topic_id !== undefined) { updateFields.push('topic_id = ?'); params.push(topic_id); }
    if (plan_date !== undefined) { updateFields.push('plan_date = ?'); params.push(plan_date); }
    if (location !== undefined) { updateFields.push('location = ?'); params.push(location); }
    if (equipment !== undefined) { updateFields.push('equipment = ?'); params.push(equipment); }
    if (status !== undefined) { updateFields.push('status = ?'); params.push(status); }
    if (script_content !== undefined) { updateFields.push('script_content = ?'); params.push(script_content); }
    if (updateFields.length === 0) return sendCompatibleApiError(res, '没有需要更新的字段', 400, 'VALIDATION_ERROR');

    const shooting = await queryOne<{
      topic_id: number;
      status: string;
      script_content?: string | null;
      script_source_production_id?: number | null;
      script_source_version?: string | null;
    }>(`SELECT topic_id,status,script_content,script_source_production_id,script_source_version FROM shooting WHERE id = ?`, [id]);
    if (!shooting) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const currentTopic = await getTopicScopeByShootingId(id);
    if (!canEditProduction(req.user, currentTopic)) return sendCompatibleApiError(res, '无权限修改该成片制作记录', 403, 'PERMISSION_DENIED');
    if (scriptSourceParse.kind === 'valid') {
      const { reference } = scriptSourceParse;
      const existingSourceId = Number(shooting.script_source_production_id) || null;
      const existingSourceVersion = shooting.script_source_version || null;
      const sameSource = existingSourceId === reference.productionId && existingSourceVersion === reference.version;
      if (existingSourceId && !sameSource) {
        return sendCompatibleApiError(res, '剧本来源版本已记录，不能静默更换', 409, 'WORKFLOW_SCRIPT_SOURCE_CONFLICT');
      }
      if (!existingSourceId && shooting.script_content !== null && shooting.script_content !== undefined) {
        return sendCompatibleApiError(res, '既有本地剧本来源未记录，不能推测补写来源', 409, 'WORKFLOW_SCRIPT_SOURCE_CONFLICT');
      }
      const targetTopicId = Number(topic_id ?? shooting.topic_id);
      if (!sameSource && !await isApprovedWorkflowScriptSource(targetTopicId, reference)) {
        return sendCompatibleApiError(res, '剧本来源必须是该选题已通过审核的创作版本', 400, 'WORKFLOW_SCRIPT_SOURCE_CONFLICT');
      }
      updateFields.push('script_source_production_id = ?', 'script_source_version = ?');
      params.push(reference.productionId, reference.version);
    }
    const changingCompletedHandoff = (status !== undefined && status !== 'completed')
      || (topic_id !== undefined && Number(topic_id) !== Number(shooting.topic_id));
    if (shooting.status === 'completed' && changingCompletedHandoff) {
      return sendCompatibleApiError(res, '已完成并流转到发布环节的成片记录不能退回或更换关联选题', 409, 'WORKFLOW_STAGE_CONFLICT');
    }
    const targetTopicId = topic_id !== undefined ? topic_id : shooting.topic_id;
    if (topic_id !== undefined) {
      const nextTopic = await getTopicScopeById(topic_id);
      if (!nextTopic) return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
      if (!canEditProduction(req.user, nextTopic)) return sendCompatibleApiError(res, '无权限关联到目标选题', 403, 'PERMISSION_DENIED');
    }
    if (versionAction === 'minor' || versionAction === 'major') {
      const result = await runInTransaction(async (tx) => {
        const latest = await tx.queryOne<{
          topic_id: number;
          script_content: string | null;
          script_source_production_id: number | null;
          script_source_version: string | null;
        }>('SELECT topic_id,script_content,script_source_production_id,script_source_version FROM shooting WHERE id=?', [id]);
        if (!latest || Number(latest.topic_id) !== Number(shooting.topic_id)) {
          return { ok: false as const, reason: 'stale' as const };
        }
        const currentBaseline = await getWorkflowScriptBaseline(tx, Number(latest.topic_id), latest);
        if (!expectedSource || typeof expectedContent !== 'string'
          || !matchesWorkflowScriptBaseline(currentBaseline, expectedContent, expectedSource)) {
          return { ok: false as const, reason: 'baseline_conflict' as const };
        }
        const version = await recordWorkflowDocumentVersion(tx, {
          documentType: 'shooting_script',
          documentId: id,
          currentContent: currentBaseline?.content,
          nextContent: String(script_content),
          expectedContent: expectedContent as string,
          action: versionAction,
          operatorId: req.user?.id,
          sourceProductionId: scriptSourceParse.kind === 'valid' ? scriptSourceParse.reference.productionId : latest.script_source_production_id,
          sourceProductionVersion: scriptSourceParse.kind === 'valid' ? scriptSourceParse.reference.version : latest.script_source_version,
        });
        if (!version.ok) return version;
        const changed = await tx.execute(
          `UPDATE shooting SET ${updateFields.join(', ')},updated_at=? WHERE id=?`,
          [...params, beijingNow(), id],
        );
        return changed > 0 ? { ok: true as const } : { ok: false as const, reason: 'stale' as const };
      });
      if (!result.ok) {
        return sendCompatibleApiError(res, '成片剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
      }
    }
    if (versionAction === 'minor' || versionAction === 'major') {
      // The version snapshot and current content were written together above.
    } else if (status === 'completed') {
      const handoff = await runInTransaction(async (tx) => {
        const latestShooting = await tx.queryOne<{
          topic_id: number;
          status: string;
          script_content?: string | null;
          script_source_production_id?: number | null;
          script_source_version?: string | null;
        }>(
          'SELECT topic_id,status,script_content,script_source_production_id,script_source_version FROM shooting WHERE id=?',
          [id],
        );
        if (!latestShooting) return { ok: false as const, reason: 'missing' as const };
        if (Number(latestShooting.topic_id) !== Number(shooting.topic_id)) {
          return { ok: false as const, reason: 'stale-record' as const };
        }
        if (latestShooting.status === 'completed' && changingCompletedHandoff) {
          return { ok: false as const, reason: 'completed-handoff' as const };
        }
        if (script_content !== undefined) {
          const currentBaseline = await getWorkflowScriptBaseline(tx, Number(latestShooting.topic_id), latestShooting);
          if (!expectedSource || typeof expectedContent !== 'string'
            || !matchesWorkflowScriptBaseline(currentBaseline, expectedContent, expectedSource)) {
            return { ok: false as const, reason: 'baseline_conflict' as const };
          }
        }
        const transition = await completeShootingHandoff(
          tx,
          targetTopicId,
          req.user?.id,
          (script_content !== undefined ? script_content : latestShooting.script_content) || null,
        );
        if (!transition.ok) return transition;
        params.push(beijingNow(), id);
        const shootingChanged = await tx.execute(
          `UPDATE shooting SET ${updateFields.join(', ')}, updated_at=? WHERE id=?`,
          params,
        );
        if (shootingChanged > 0 && latestShooting.status !== 'completed') {
          const topic = await tx.queryOne<{ title: string }>('SELECT title FROM topics WHERE id=?', [targetTopicId]);
          await recordShootingStatusCorrection(
            tx,
            targetTopicId,
            topic?.title || `选题 #${targetTopicId}`,
            id,
            latestShooting.status,
            'completed',
            req.user?.id,
          );
        }
        return transition;
      });
      if (!handoff.ok) {
        if ('reason' in handoff && handoff.reason === 'missing') {
          return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
        }
        if ('reason' in handoff && handoff.reason === 'stale-record') {
          return sendCompatibleApiError(res, '成片制作记录已被其他协作者修改，请刷新页面核对后重试', 409, 'SHOOTING_RECORD_CONFLICT');
        }
        if ('reason' in handoff && handoff.reason === 'completed-handoff') {
          return sendCompatibleApiError(res, '已完成并流转到发布环节的成片记录不能退回或更换关联选题', 409, 'WORKFLOW_STAGE_CONFLICT');
        }
        if ('reason' in handoff && handoff.reason === 'baseline_conflict') {
          return sendCompatibleApiError(res, '成片剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
        }
        return sendCompatibleApiError(res, workflowStageConflictMessage(handoff.status, 'shooting', '完成成片制作'), 409, 'WORKFLOW_STAGE_CONFLICT');
      }
    } else if (status !== undefined && status !== shooting.status) {
      const correction = await runInTransaction(async (tx) => {
        const latest = await tx.queryOne<{
          topic_id: number;
          status: string;
          script_content?: string | null;
          script_source_production_id?: number | null;
          script_source_version?: string | null;
        }>(
          'SELECT topic_id,status,script_content,script_source_production_id,script_source_version FROM shooting WHERE id=?',
          [id],
        );
        if (!latest) return { ok: false as const, reason: 'missing' as const };
        if (Number(latest.topic_id) !== Number(shooting.topic_id) || latest.status !== shooting.status) {
          return { ok: false as const, reason: 'stale-record' as const };
        }
        if (script_content !== undefined) {
          const currentBaseline = await getWorkflowScriptBaseline(tx, Number(latest.topic_id), latest);
          if (!expectedSource || typeof expectedContent !== 'string'
            || !matchesWorkflowScriptBaseline(currentBaseline, expectedContent, expectedSource)) {
            return { ok: false as const, reason: 'baseline_conflict' as const };
          }
        }
        const changed = await tx.execute(
          `UPDATE shooting SET ${updateFields.join(', ')}, updated_at=? WHERE id=? AND status=?`,
          [...params, beijingNow(), id, shooting.status],
        );
        if (changed === 0) return { ok: false as const, reason: 'stale-record' as const };
        const topic = await tx.queryOne<{ title: string }>('SELECT title FROM topics WHERE id=?', [targetTopicId]);
        await recordShootingStatusCorrection(
          tx,
          targetTopicId,
          topic?.title || `选题 #${targetTopicId}`,
          id,
          shooting.status,
          String(status),
          req.user?.id,
        );
        return { ok: true as const };
      });
      if (!correction.ok) {
        if (correction.reason === 'missing') return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
        if (correction.reason === 'baseline_conflict') return sendCompatibleApiError(res, '成片剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
        return sendCompatibleApiError(res, '成片制作记录已被其他协作者修改，请刷新页面核对后重试', 409, 'SHOOTING_RECORD_CONFLICT');
      }
    } else {
      if (script_content !== undefined) {
        const update = await runInTransaction(async (tx) => {
          const latest = await tx.queryOne<{
            topic_id: number;
            status: string;
            script_content?: string | null;
            script_source_production_id?: number | null;
            script_source_version?: string | null;
          }>(
            'SELECT topic_id,status,script_content,script_source_production_id,script_source_version FROM shooting WHERE id=?',
            [id],
          );
          if (!latest) return { ok: false as const, reason: 'missing' as const };
          if (Number(latest.topic_id) !== Number(shooting.topic_id)) return { ok: false as const, reason: 'stale-record' as const };
          if (latest.status === 'completed' && changingCompletedHandoff) return { ok: false as const, reason: 'completed-handoff' as const };
          const currentBaseline = await getWorkflowScriptBaseline(tx, Number(latest.topic_id), latest);
          if (!expectedSource || typeof expectedContent !== 'string'
            || !matchesWorkflowScriptBaseline(currentBaseline, expectedContent, expectedSource)) {
            return { ok: false as const, reason: 'baseline_conflict' as const };
          }
          params.push(beijingNow(), id);
          const changed = await tx.execute(`UPDATE shooting SET ${updateFields.join(', ')}, updated_at = ? WHERE id = ?`, params);
          return changed > 0 ? { ok: true as const } : { ok: false as const, reason: 'stale-record' as const };
        });
        if (!update.ok) {
          if (update.reason === 'missing') return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
          if (update.reason === 'baseline_conflict') return sendCompatibleApiError(res, '成片剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
          if (update.reason === 'completed-handoff') return sendCompatibleApiError(res, '已完成并流转到发布环节的成片记录不能退回或更换关联选题', 409, 'WORKFLOW_STAGE_CONFLICT');
          return sendCompatibleApiError(res, '成片制作记录已被其他协作者修改，请刷新页面核对后重试', 409, 'SHOOTING_RECORD_CONFLICT');
        }
      } else {
        params.push(beijingNow(), id);
        const completedGuard = changingCompletedHandoff ? ` AND status <> 'completed'` : '';
        const changed = await execute(`UPDATE shooting SET ${updateFields.join(', ')}, updated_at = ? WHERE id = ?${completedGuard}`, params);
        if (changingCompletedHandoff && changed === 0) {
          const latest = await queryOne<{ status: string }>('SELECT status FROM shooting WHERE id=?', [id]);
          if (!latest) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
          if (latest.status === 'completed') {
            return sendCompatibleApiError(res, '已完成并流转到发布环节的成片记录不能退回或更换关联选题', 409, 'WORKFLOW_STAGE_CONFLICT');
          }
        }
      }
    }
    let archiveSync: ArchiveSyncFeedback = 'not_required';
    if (script_content !== undefined || scriptSourceParse.kind === 'valid') {
      const targetTopicId = Number(topic_id ?? shooting.topic_id);
      const hasPublishedRecord = await queryOne<{ found: number }>(
        `SELECT 1 AS found FROM publishing p
         WHERE p.topic_id=? AND (
           p.status='published'
           OR EXISTS (SELECT 1 FROM publishing_douyin_links l WHERE l.publishing_id=p.id)
         ) LIMIT 1`,
        [targetTopicId],
      );
      if (hasPublishedRecord) {
        archiveSync = await attemptPublishedArchiveSync(
          targetTopicId,
          req.user?.id,
          'shooting',
          'archive.sync_after_script_update_failed',
        );
      }
    }
    broadcastToRoom('shooting', 'shooting:updated', { id: Number(req.params.id) });
    return sendCompatibleSuccess(res, { message: '成片制作记录更新成功', archiveSync });
  } catch (error) {
    return sendSafeServerError(res, '更新成片制作记录失败', 'workflow.shooting.update', error);
  }
});

router.delete('/shooting/:id', authenticate, requirePermission('workflow:shooting'), async (req, res) => {
  try {
    const shooting = await queryOne(`SELECT * FROM shooting WHERE id = ?`, [req.params.id]);
    if (!shooting) return sendCompatibleApiError(res, '成片制作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByShootingId(req.params.id);
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限删除该成片制作记录', 403, 'PERMISSION_DENIED');
    await runInTransaction(async (tx) => {
      await deleteWorkflowDocumentVersionsForDocument(tx, 'shooting_script', req.params.id);
      await tx.execute(`DELETE FROM shooting WHERE id = ?`, [req.params.id]);
    });
    return sendCompatibleSuccess(res, { message: '成片制作记录删除成功' });
  } catch (error) {
    return sendSafeServerError(res, '删除成片制作记录失败', 'workflow.shooting.delete', error);
  }
});

router.post('/shooting', authenticate, requirePermission('workflow:shooting'), async (req, res) => {
  try {
    const { topic_id, plan_date, location, equipment, status = 'planned' } = req.body;
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (!topic_id) return sendCompatibleApiError(res, '选题ID不能为空', 400, 'VALIDATION_ERROR');
    if (rawClientRequestId !== undefined && rawClientRequestId !== null
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) {
      return sendCompatibleApiError(res, '成片制作请求编号无效', 400, 'VALIDATION_ERROR');
    }
    if (typeof status !== 'string' || !SHOOTING_STATUSES.has(status)) return sendCompatibleApiError(res, '成片制作状态无效', 400, 'VALIDATION_ERROR');
    const requestFingerprint = clientRequestId
      ? createHash('sha256').update(JSON.stringify([
        Number(topic_id), plan_date ?? null, location ?? null, equipment ?? null, String(status),
      ])).digest('hex')
      : '';
    const topic = await getTopicScopeById(topic_id);
    if (!topic) return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限操作该选题的成片制作记录', 403, 'PERMISSION_DENIED');
    const result = await runInTransaction(async (tx) => {
      if (clientRequestId) {
        const existing = await tx.queryOne<{
          shooting_id: number;
          creator_id: number;
          request_fingerprint: string;
        }>(
          `SELECT shooting_id,creator_id,request_fingerprint FROM shooting_create_request_keys WHERE client_request_id=?`,
          [clientRequestId],
        );
        if (existing) {
          if (Number(existing.creator_id) !== Number(req.user?.id) || existing.request_fingerprint !== requestFingerprint) {
            return { conflict: true as const };
          }
          const existingShooting = await tx.queryOne<{ id: number }>(
            'SELECT id FROM shooting WHERE id=?',
            [existing.shooting_id],
          );
          return existingShooting
            ? { ok: true as const, shootingId: Number(existing.shooting_id), created: false }
            : { deleted: true as const };
        }
      }

      if (status === 'completed') {
        const transition = await completeShootingHandoff(tx, topic_id, req.user?.id, null);
        if (!transition.ok) return transition;
      }
      const shootingId = await tx.executeInsert(
        `INSERT INTO shooting (topic_id, plan_date, location, equipment, status, operator_id) VALUES (?, ?, ?, ?, ?, ?)`,
        [topic_id, plan_date, location, equipment, status, req.user?.id],
      );
      if (clientRequestId) {
        await tx.execute(
          `INSERT INTO shooting_create_request_keys(client_request_id,creator_id,shooting_id,request_fingerprint,created_at)
           VALUES(?,?,?,?,?)`,
          [clientRequestId, Number(req.user?.id), shootingId, requestFingerprint, beijingNow()],
        );
      }
      return { ok: true as const, shootingId, created: true };
    });
    if ('conflict' in result) {
      return sendCompatibleApiError(res, '成片制作请求编号已用于其他内容，请先核实原请求状态。', 409, 'SHOOTING_CREATE_REQUEST_CONFLICT');
    }
    if ('deleted' in result) {
      return sendCompatibleApiError(res, '该请求对应的制作计划已删除，不会因为重试而重新创建。', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    }
    if (!result.ok) {
      return sendCompatibleApiError(res, workflowStageConflictMessage(result.status, 'shooting', '创建已完成的成片记录'), 409, 'WORKFLOW_STAGE_CONFLICT');
    }
    if (result.created) broadcastToRoom('shooting', 'shooting:created', { id: result.shootingId, topic_id });
    return sendCompatibleSuccess(res, {
      message: '成片制作计划添加成功',
      shootingId: result.shootingId,
      ...(clientRequestId ? { idempotent_replay: !result.created } : {}),
    });
  } catch (error) {
    return sendSafeServerError(res, '添加成片制作计划失败', 'workflow.shooting.create', error);
  }
});

export default router;
