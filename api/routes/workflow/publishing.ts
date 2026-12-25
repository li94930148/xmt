import { createAsyncRouter } from '../../middleware/async-router.js';
import type { Response } from 'express';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../../utils/response.js';
import * as workflowCommon from './common.js';
import { parseWorkflowListSearch } from '../../utils/workflow-list-search.js';
const {
  DOUYIN_AUTHORITATIVE_FIELDS,
  PUBLISHING_EDIT_BASELINE_FIELDS,
  PUBLISHING_METRIC_FIELDS,
  PUBLISHING_STATUSES,
  advancePublishingTopicIfResolved,
  apiLogger,
  attemptPublishedArchiveSync,
  authenticate,
  beijingNow,
  beijingToday,
  broadcastToRoom,
  canAccessTopic,
  canEditAllContent,
  canEditProduction,
  canViewAllContent,
  createHash,
  deleteWorkflowDocumentVersionsForDocument,
  getWorkflowScriptBaseline,
  getApprovedWorkflowScriptSource,
  getPublishingDouyinCandidates,
  getTopicScopeById,
  getTopicScopeByPublishingId,
  hasPublishedArchiveScriptDrift,
  isApprovedWorkflowScriptSource,
  isTopicAtOrBeyondStage,
  listWorkflowDocumentVersions,
  matchesWorkflowScriptBaseline,
  noStoreResponse,
  parseListPagination,
  parsePublishingMetric,
  parseWorkflowScriptSourceReference,
  parseExpectedWorkflowScriptBaselineSource,
  publishingDateKey,
  publishingMetricJoins,
  publishingMetricSelect,
  queryAll,
  queryOne,
  reconcilePublishingDouyinLinks,
  recordPublishingStatusCorrection,
  recordWorkflowDocumentVersion,
  requireAllPermissions,
  requirePermission,
  runInTransaction,
  setPublishingDouyinLink,
  syncPublishedArchive,
  userHasPermission,
  workflowStageConflictMessage,
} = workflowCommon;
type ArchiveSyncFeedback = workflowCommon.ArchiveSyncFeedback;
const router = createAsyncRouter();

function sendCompatibleSuccess<T extends Record<string, unknown>>(res: Response, data: T) {
  return sendSuccess(res, data, undefined, 200, data);
}

const publishingWithDouyinSelect = `
  ${publishingMetricSelect},
  p.url,p.script_content,p.created_at,p.updated_at,
  p.platform AS publishing_platform,
  CASE WHEN dw.id IS NOT NULL THEN '抖音' ELSE p.platform END AS platform,
  CASE WHEN dw.id IS NOT NULL THEN 'published' ELSE p.status END AS status,
  COALESCE(dw.publish_time,p.publish_time) AS publish_time,
  u.name AS operator_name,t.title AS topic_title,
  dw.id AS douyin_work_id,dw.title AS douyin_title,
  link.match_method AS douyin_match_method,link.match_score AS douyin_match_score,
  CASE WHEN dw.id IS NOT NULL THEN 'douyin' ELSE 'publishing' END AS data_source
`;

const publishingWithDouyinJoins = `
  LEFT JOIN users u ON p.operator_id=u.id
  LEFT JOIN topics t ON p.topic_id=t.id
  ${publishingMetricJoins}
`;

router.post(
  '/publishing/douyin/reconcile',
  authenticate,
    requireAllPermissions('workflow:publishing', 'creator:data:view'),
    async (req, res) => {
    try {
      const result = await reconcilePublishingDouyinLinks({
        createdBy: req.user?.id,
        ...(canEditAllContent(req.user)
          ? { scope: 'all' as const }
          : { scope: 'editable' as const, editableBy: req.user!.id }),
      });
      const { topicIds, ...summary } = result;
      let archiveSyncPending = 0;
      for (const topicId of topicIds) {
        try {
          await syncPublishedArchive(topicId, req.user?.id);
        } catch (error) {
          archiveSyncPending += 1;
          apiLogger.error({
            module: 'publishing',
            operation: 'archive.sync_after_reconcile_failed',
            error: { code: 'ARCHIVE_SYNC_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
          }, 'api.publishing.archive_sync_failed');
        }
      }
      return sendCompatibleSuccess(res, { message: '抖音作品关联已刷新', ...summary, archiveSyncPending });
    } catch (error) {
      return sendSafeServerError(res, '刷新抖音作品关联失败', 'workflow.publishing.douyin_reconcile', error);
    }
  },
);

router.get(
  '/publishing/:id/douyin-candidates',
  noStoreResponse,
  authenticate,
  requirePermission('creator:data:view'),
  async (req, res) => {
    try {
      const publishingId = Number(req.params.id);
      if (!Number.isSafeInteger(publishingId) || publishingId <= 0) {
        return sendCompatibleApiError(res, '发布记录 ID 无效', 400, 'VALIDATION_ERROR');
      }
      const topic = await getTopicScopeByPublishingId(publishingId);
      if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该发布记录', 403, 'PERMISSION_DENIED');
      const query = String(req.query.query || '').trim();
      if (query.length > 200) return sendCompatibleApiError(res, '搜索关键词不能超过 200 个字符', 400, 'VALIDATION_ERROR');
      const result = await getPublishingDouyinCandidates(publishingId, query);
      if (!result) return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
      return sendCompatibleSuccess(res, result);
    } catch (error) {
      return sendSafeServerError(res, '获取抖音作品候选失败', 'workflow.publishing.douyin_candidates.read', error);
    }
  },
);

router.put(
  '/publishing/:id/douyin-link',
  authenticate,
  requireAllPermissions('workflow:publishing', 'creator:data:view'),
  async (req, res) => {
    try {
      const publishingId = Number(req.params.id);
      const workId = req.body?.douyin_work_id == null ? null : Number(req.body.douyin_work_id);
      if (!Number.isSafeInteger(publishingId) || publishingId <= 0 || (workId !== null && (!Number.isSafeInteger(workId) || workId <= 0))) {
        return sendCompatibleApiError(res, '关联参数无效', 400, 'VALIDATION_ERROR');
      }
      const topic = await getTopicScopeByPublishingId(publishingId);
      if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限修改该发布记录', 403, 'PERMISSION_DENIED');
      const result = await setPublishingDouyinLink(publishingId, workId, req.user?.id);
      if (!result) return sendCompatibleApiError(res, '发布记录或抖音作品不存在', 404, 'RESOURCE_NOT_FOUND');
      if ('conflictPublishingId' in result) return sendCompatibleApiError(res, '该抖音作品已关联其他发布稿件', 409, 'CONFLICT');
      if (result.linked && result.topicId) {
        try {
          await syncPublishedArchive(result.topicId, req.user?.id);
        } catch (error) {
          apiLogger.error({
            module: 'publishing',
            operation: 'archive.sync_after_link_failed',
            error: { code: 'ARCHIVE_SYNC_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
          }, 'api.publishing.archive_sync_failed');
        }
      }
      broadcastToRoom('publishing', 'publishing:updated', { id: publishingId });
      return sendCompatibleSuccess(res, { message: workId === null ? '已解除抖音作品关联' : '已关联抖音作品', ...result });
    } catch (error) {
      return sendSafeServerError(res, '更新抖音作品关联失败', 'workflow.publishing.douyin_link.update', error);
    }
  },
);

router.get('/publishing/:id', noStoreResponse, authenticate, async (req, res) => {
  try {
    const publishing = await queryOne(`SELECT ${publishingWithDouyinSelect},p.script_source_production_id,p.script_source_version,t.description AS topic_description,t.platform AS topic_platform,t.deadline AS topic_deadline,t.status AS topic_status FROM publishing p ${publishingWithDouyinJoins} WHERE p.id=?`, [req.params.id]);
    if (!publishing) return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByPublishingId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该发布记录', 403, 'PERMISSION_DENIED');

    // 获取关联的创作记录（已通过审核的）
    const production = await queryOne(`SELECT p.id, p.version, p.content, p.content_markdown, p.status, p.created_at, p.updated_at, COALESCE(p.updated_at,p.created_at) AS version_timestamp, u.name as operator_name FROM production p LEFT JOIN users u ON p.operator_id = u.id WHERE p.topic_id = ? AND p.status = 'approved' ORDER BY p.updated_at DESC LIMIT 1`, [(publishing as any).topic_id]);
    const publishingSourceFields = publishing as {
      topic_id?: number | string;
      script_source_production_id?: number | null;
      script_source_version?: string | null;
    };
    const scriptSourceProduction = publishingSourceFields.script_source_production_id && publishingSourceFields.script_source_version
        ? await getApprovedWorkflowScriptSource(Number(publishingSourceFields.topic_id), {
        productionId: Number(publishingSourceFields.script_source_production_id),
        version: String(publishingSourceFields.script_source_version),
      })
      : null;

    // 获取关联的成片制作记录
    const shooting = await queryOne(`SELECT s.*, u.name as operator_name FROM shooting s LEFT JOIN users u ON s.operator_id = u.id WHERE s.topic_id = ?`, [(publishing as any).topic_id]);

    // 获取选题流转历史
    const topicHistory = await queryAll(`SELECT th.*, u.name as operator_name FROM topic_history th LEFT JOIN users u ON th.operator_id = u.id WHERE th.topic_id = ? ORDER BY th.created_at DESC`, [(publishing as any).topic_id]);
    let publishedArchiveScriptSyncPending: boolean | null = null;
    let canSyncPublishedArchive = false;
    try {
      const [archiveDrift, hasWorkflowPermission] = await Promise.all([
        hasPublishedArchiveScriptDrift(Number((publishing as any).topic_id)),
        req.user ? userHasPermission(req.user.id, 'workflow:publishing') : Promise.resolve(false),
      ]);
      publishedArchiveScriptSyncPending = archiveDrift;
      canSyncPublishedArchive = hasWorkflowPermission && canEditProduction(req.user, topic);
    } catch (error) {
      apiLogger.error({
        module: 'publishing',
        operation: 'archive.script_sync_status_read_failed',
        error: { code: 'ARCHIVE_STATUS_UNAVAILABLE', name: error instanceof Error ? error.name : 'UnknownError' },
      }, 'api.publishing.archive_status_unavailable');
    }

    const detail = {
      ...publishing,
      production: production || null,
      script_source_production: scriptSourceProduction || null,
      shooting: shooting || null,
      topicHistory: topicHistory || [],
      published_archive_script_sync_pending: publishedArchiveScriptSyncPending,
      can_sync_published_archive: canSyncPublishedArchive,
    };
    return sendCompatibleSuccess(res, detail);
  } catch (error) {
    return sendSafeServerError(res, '获取发布详情失败', 'workflow.publishing.detail.read', error);
  }
});

router.post('/publishing/:id/archive-sync', authenticate, requirePermission('workflow:publishing'), async (req, res) => {
  try {
    const publishing = await queryOne<{ topic_id: number }>('SELECT topic_id FROM publishing WHERE id=?', [req.params.id]);
    if (!publishing) return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByPublishingId(req.params.id);
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限同步该选题的发布归档', 403, 'PERMISSION_DENIED');

    const archiveSync = await attemptPublishedArchiveSync(
      Number(publishing.topic_id),
      req.user?.id,
      'publishing',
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
    return sendSafeServerError(res, '同步发布归档失败', 'workflow.publishing.archive_sync', error);
  }
});

router.get('/publishing', noStoreResponse, authenticate, async (req, res) => {
  try {
    const { topic_id } = req.query;
    const listSearch = parseWorkflowListSearch(req.query.list_query);
    if (listSearch === null) return sendCompatibleApiError(res, '搜索内容无效', 400, 'VALIDATION_ERROR');
    let query = `SELECT ${publishingWithDouyinSelect} FROM publishing p ${publishingWithDouyinJoins} WHERE 1=1`;
    const params: any[] = [];
    if (topic_id) { query += ` AND p.topic_id = ?`; params.push(topic_id); }
    if (!canViewAllContent(req.user)) {
      const userId = req.user!.id;
      query += ` AND (t.creator_id = ? OR t.assignee_id = ? OR p.operator_id = ?)`;
      params.push(userId, userId, userId);
    }
    // Dashboard totals cover the account's full visible scope, independent of list search.
    const summaryQuery = query;
    const summaryParams = [...params];
    if (listSearch) {
      query += ` AND (instr(lower(COALESCE(t.title, '')), lower(?)) > 0 OR instr(lower(COALESCE(CASE WHEN dw.id IS NOT NULL THEN '抖音' ELSE p.platform END, '')), lower(?)) > 0)`;
      params.push(listSearch, listSearch);
    }
    const { page, limit, offset } = parseListPagination(req.query);
    const [total, summary] = await Promise.all([
      queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM (${query}) AS publishing_list`, params),
      queryOne<{ today: number; pending: number; published: number; failed: number }>(`
        SELECT
          SUM(CASE WHEN substr(publish_time,1,10)=? AND status<>'published' THEN 1 ELSE 0 END) AS today,
          SUM(CASE WHEN status IN ('pending','scheduled') THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,
          SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed
        FROM (${summaryQuery}) AS publishing_summary
      `, [beijingToday(), ...summaryParams]),
    ]);
    query += ` ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`;
    const data = await queryAll(query, [...params, limit, offset]);
    const totalCount = Number(total?.total || 0);
    const summaryPayload = {
        today: Number(summary?.today || 0),
        pending: Number(summary?.pending || 0),
        published: Number(summary?.published || 0),
        failed: Number(summary?.failed || 0),
    };
    return sendSuccessWithPagination(res, data, totalCount, page, limit, undefined, {
      total: totalCount,
      page,
      limit,
      summary: summaryPayload,
    });
  } catch (error) {
    return sendSafeServerError(res, '获取发布列表失败', 'workflow.publishing.list.read', error);
  }
});

router.post('/publishing', authenticate, requirePermission('workflow:publishing'), async (req, res) => {
  try {
    const { topic_id, platform, url, status = 'pending', publish_time, views, likes, shares, comments } = req.body;
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (!topic_id) return sendCompatibleApiError(res, '选题ID不能为空', 400, 'VALIDATION_ERROR');
    if (rawClientRequestId !== undefined && rawClientRequestId !== null
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) {
      return sendCompatibleApiError(res, '发布请求编号无效', 400, 'VALIDATION_ERROR');
    }
    if (typeof status !== 'string' || !PUBLISHING_STATUSES.has(status)) return sendCompatibleApiError(res, '发布状态无效', 400, 'VALIDATION_ERROR');
    if (!publishingDateKey(publish_time)) return sendCompatibleApiError(res, '发布时间格式无效', 400, 'VALIDATION_ERROR');
    const rawMetrics = { views, likes, shares, comments };
    const normalizedMetrics = Object.fromEntries(
      PUBLISHING_METRIC_FIELDS.map((field) => [field, parsePublishingMetric(rawMetrics[field])]),
    ) as Record<(typeof PUBLISHING_METRIC_FIELDS)[number], number | null>;
    if (PUBLISHING_METRIC_FIELDS.some((field) => rawMetrics[field] != null && rawMetrics[field] !== '' && normalizedMetrics[field] === null)) {
      return sendCompatibleApiError(res, '播放、点赞、分享和评论必须是非负整数', 400, 'VALIDATION_ERROR');
    }
    const requestFingerprint = clientRequestId
      ? createHash('sha256').update(JSON.stringify([
        Number(topic_id), platform ?? null, url ?? null, String(status), publish_time ?? null,
        normalizedMetrics.views, normalizedMetrics.likes, normalizedMetrics.shares, normalizedMetrics.comments,
      ])).digest('hex')
      : '';
    const topic = await getTopicScopeById(topic_id);
    if (!topic) return sendCompatibleApiError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限操作该选题的发布记录', 403, 'PERMISSION_DENIED');
    const result = await runInTransaction(async (tx) => {
      if (clientRequestId) {
        const existing = await tx.queryOne<{
          publishing_id: number;
          creator_id: number;
          request_fingerprint: string;
        }>(
          `SELECT publishing_id,creator_id,request_fingerprint FROM publishing_create_request_keys WHERE client_request_id=?`,
          [clientRequestId],
        );
        if (existing) {
          if (Number(existing.creator_id) !== Number(req.user?.id) || existing.request_fingerprint !== requestFingerprint) {
            return { conflict: true as const };
          }
          const existingPublishing = await tx.queryOne<{ id: number }>(
            'SELECT id FROM publishing WHERE id=?',
            [existing.publishing_id],
          );
          return existingPublishing
            ? { ok: true as const, publishingId: Number(existing.publishing_id), created: false }
            : { deleted: true as const };
        }
      }

      const currentTopic = await tx.queryOne<{ status: string; title: string }>(
        'SELECT status,title FROM topics WHERE id=?',
        [topic_id],
      );
      if (status === 'published' && (!currentTopic || !isTopicAtOrBeyondStage(currentTopic.status, 'publishing'))) {
        return { ok: false as const, status: currentTopic?.status };
      }
      const hasManualMetrics = PUBLISHING_METRIC_FIELDS.some((field) => normalizedMetrics[field] !== null);
      const id = await tx.executeInsert(
        `INSERT INTO publishing(topic_id,platform,url,status,publish_time,operator_id,manual_views,manual_likes,manual_shares,manual_comments,manual_metrics_updated_at,manual_metrics_updated_by)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        [topic_id, platform, url, status, publish_time, req.user?.id,
          normalizedMetrics.views, normalizedMetrics.likes, normalizedMetrics.shares, normalizedMetrics.comments,
          hasManualMetrics ? beijingNow() : null, hasManualMetrics ? req.user?.id : null],
      );
      if (clientRequestId) {
        await tx.execute(
          `INSERT INTO publishing_create_request_keys(client_request_id,creator_id,publishing_id,request_fingerprint,created_at)
           VALUES(?,?,?,?,?)`,
          [clientRequestId, Number(req.user?.id), id, requestFingerprint, beijingNow()],
        );
      }
      await advancePublishingTopicIfResolved(tx, topic_id, req.user?.id);
      return { ok: true as const, publishingId: id, created: true };
    });
    if ('conflict' in result) {
      return sendCompatibleApiError(res, '发布请求编号已用于其他内容，请先核实原请求状态。', 409, 'PUBLISHING_CREATE_REQUEST_CONFLICT');
    }
    if ('deleted' in result) {
      return sendCompatibleApiError(res, '该请求对应的发布记录已删除，不会因为重试而重新创建。', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    }
    if (!result.ok) {
      return sendCompatibleApiError(res, workflowStageConflictMessage(result.status, 'publishing', '登记发布完成'), 409, 'WORKFLOW_STAGE_CONFLICT');
    }
    const publishingId = result.publishingId;
    if (result.created && status === 'published') {
      try {
        await syncPublishedArchive(Number(topic_id), req.user?.id);
      } catch (error) {
        apiLogger.error({
          module: 'publishing',
          operation: 'archive.sync_after_create_failed',
          error: { code: 'ARCHIVE_SYNC_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
        }, 'api.publishing.archive_sync_failed');
      }
    }
    if (result.created) broadcastToRoom('publishing', 'publishing:created', { id: publishingId, topic_id: req.body.topic_id });
    return sendCompatibleSuccess(res, {
      message: '发布记录添加成功',
      publishingId,
      ...(clientRequestId ? { idempotent_replay: !result.created } : {}),
    });
  } catch (error) {
    return sendSafeServerError(res, '添加发布记录失败', 'workflow.publishing.create', error);
  }
});

// GET /publishing/create-request/:requestId - read back a create result without writing.
router.get('/publishing/create-request/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return sendCompatibleApiError(res, '发布请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const request = await queryOne<{ publishing_id: number; topic_id: number | null }>(
      `SELECT k.publishing_id,p.topic_id
       FROM publishing_create_request_keys k
       LEFT JOIN publishing p ON p.id=k.publishing_id
       WHERE k.client_request_id=? AND k.creator_id=?`,
      [requestId, Number(req.user?.id)],
    );
    if (!request) return sendCompatibleApiError(res, '尚未找到对应发布记录', 404, 'RESOURCE_NOT_FOUND');
    if (request.topic_id === null) return sendCompatibleApiError(res, '对应发布记录已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    const topic = await getTopicScopeByPublishingId(request.publishing_id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该发布请求状态', 403, 'PERMISSION_DENIED');
    const publishingId = Number(request.publishing_id);
    return sendCompatibleSuccess(res, { publishingId });
  } catch (error) {
    return sendSafeServerError(res, '核实发布记录创建状态失败', 'workflow.publishing.create_status.read', error);
  }
});

router.get('/publishing/:id/versions', noStoreResponse, authenticate, async (req, res) => {
  try {
    const publishing = await queryOne<{ id: number }>('SELECT id FROM publishing WHERE id=?', [req.params.id]);
    if (!publishing) return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByPublishingId(req.params.id);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该发布记录', 403, 'PERMISSION_DENIED');
    return sendSuccess(res, await listWorkflowDocumentVersions('publishing_script', req.params.id));
  } catch (error) {
    return sendSafeServerError(res, '获取剧本版本历史失败', 'workflow.publishing.versions.read', error);
  }
});

router.put('/publishing/:id', authenticate, requirePermission('workflow:publishing'), async (req, res) => {
  try {
    const { id } = req.params;
    const { platform, url, status, publish_time, script_content } = req.body;
    const expectedBaseline = req.body.expected_baseline as Record<string, unknown> | null | undefined;
    const hasPublishingEditFields = PUBLISHING_EDIT_BASELINE_FIELDS.some((field) => req.body[field] !== undefined);
    const baselineFields = PUBLISHING_EDIT_BASELINE_FIELDS.filter((field) => req.body[field] !== undefined);
    const hasValidBaseline = expectedBaseline !== null && typeof expectedBaseline === 'object' && !Array.isArray(expectedBaseline)
      && baselineFields.every((field) => {
        if (!Object.prototype.hasOwnProperty.call(expectedBaseline, field)) return false;
        const value = expectedBaseline[field];
        if (PUBLISHING_METRIC_FIELDS.includes(field as (typeof PUBLISHING_METRIC_FIELDS)[number])) {
          return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
        }
        return typeof value === 'string';
      });
    const versionAction = req.body.version_action;
    const expectedContent = req.body.expected_content;
    const expectedSource = parseExpectedWorkflowScriptBaselineSource(req.body || {});
    if (script_content !== undefined && typeof script_content !== 'string') {
      return sendCompatibleApiError(res, '剧本内容格式无效', 400, 'VALIDATION_ERROR');
    }
    if (script_content !== undefined && (typeof expectedContent !== 'string' || !expectedSource)) {
      return sendCompatibleApiError(res, '发布剧本缺少可核对的编辑基线，本次更新未保存。请重新加载记录后再编辑。', 409, 'WORKFLOW_SCRIPT_BASELINE_REQUIRED');
    }
    if (versionAction !== undefined && versionAction !== 'none' && versionAction !== 'minor' && versionAction !== 'major') {
      return sendCompatibleApiError(res, '剧本版本操作无效', 400, 'VALIDATION_ERROR');
    }
    if ((versionAction === 'minor' || versionAction === 'major')
      && (script_content === undefined || typeof expectedContent !== 'string'
        || platform !== undefined || url !== undefined || status !== undefined || publish_time !== undefined)) {
      return sendCompatibleApiError(res, '创建剧本版本时仅能提交剧本内容及其来源，并须提供预期原稿', 400, 'VALIDATION_ERROR');
    }
    const scriptSourceParse = parseWorkflowScriptSourceReference(req.body || {});
    if (scriptSourceParse.kind === 'invalid' || (scriptSourceParse.kind === 'valid' && script_content === undefined)) {
      return sendCompatibleApiError(res, '剧本来源版本信息无效', 400, 'VALIDATION_ERROR');
    }
    const existingPublishing = await queryOne<Record<string, unknown>>(`SELECT * FROM publishing WHERE id = ?`, [id]);
    if (!existingPublishing) {
      return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    const currentTopic = await getTopicScopeByPublishingId(id);
    if (!canEditProduction(req.user, currentTopic)) return sendCompatibleApiError(res, '无权限修改该发布记录', 403, 'PERMISSION_DENIED');
    if (status !== undefined && (typeof status !== 'string' || !PUBLISHING_STATUSES.has(status))) {
      return sendCompatibleApiError(res, '发布状态无效', 400, 'VALIDATION_ERROR');
    }
    if (hasPublishingEditFields && !hasValidBaseline) {
      return sendCompatibleApiError(res, '发布记录缺少可核对的原始数据，本次更新未保存。请重新加载列表并重新打开记录后再编辑。', 409, 'PUBLISHING_UPDATE_BASELINE_REQUIRED');
    }
    const linkedWork = await queryOne<{ douyin_work_id: number }>(
      `SELECT douyin_work_id FROM publishing_douyin_links WHERE publishing_id=?`,
      [id],
    );
    if (linkedWork && DOUYIN_AUTHORITATIVE_FIELDS.some((field) => req.body[field] !== undefined)) {
      return sendCompatibleApiError(res, '已关联抖音作品，平台、状态和发布时间由抖音作品决定', 409, 'CONFLICT');
    }
    const suppliedMetrics = Object.fromEntries(
      PUBLISHING_METRIC_FIELDS.filter((field) => req.body[field] !== undefined)
        .map((field) => [field, parsePublishingMetric(req.body[field])]),
    ) as Partial<Record<(typeof PUBLISHING_METRIC_FIELDS)[number], number | null>>;
    if (PUBLISHING_METRIC_FIELDS.some((field) => req.body[field] !== undefined
      && req.body[field] != null && req.body[field] !== '' && suppliedMetrics[field] === null)) {
      return sendCompatibleApiError(res, '播放、点赞、分享和评论必须是非负整数', 400, 'VALIDATION_ERROR');
    }
    if (publish_time !== undefined && !publishingDateKey(publish_time)) {
      return sendCompatibleApiError(res, '发布时间格式无效', 400, 'VALIDATION_ERROR');
    }

    const updateFields: string[] = [];
    const params: unknown[] = [];

    if (platform !== undefined) { updateFields.push('platform = ?'); params.push(platform); }
    if (url !== undefined) { updateFields.push('url = ?'); params.push(url); }
    if (status !== undefined) { updateFields.push('status = ?'); params.push(status); }
    if (publish_time !== undefined) { updateFields.push('publish_time = ?'); params.push(publish_time); }
    if (script_content !== undefined) { updateFields.push('script_content = ?'); params.push(script_content); }
    if (scriptSourceParse.kind === 'valid') {
      const { reference } = scriptSourceParse;
      const existingSourceId = Number(existingPublishing.script_source_production_id) || null;
      const existingSourceVersion = typeof existingPublishing.script_source_version === 'string'
        ? existingPublishing.script_source_version
        : null;
      const sameSource = existingSourceId === reference.productionId && existingSourceVersion === reference.version;
      if (existingSourceId && !sameSource) {
        return sendCompatibleApiError(res, '剧本来源版本已记录，不能静默更换', 409, 'CONFLICT');
      }
      if (!existingSourceId && existingPublishing.script_content !== null && existingPublishing.script_content !== undefined) {
        return sendCompatibleApiError(res, '既有本地剧本来源未记录，不能推测补写来源', 409, 'CONFLICT');
      }
      if (!sameSource && !await isApprovedWorkflowScriptSource(Number(existingPublishing.topic_id), reference)) {
        return sendCompatibleApiError(res, '剧本来源必须是该选题已通过审核的创作版本', 400, 'VALIDATION_ERROR');
      }
      updateFields.push('script_source_production_id = ?', 'script_source_version = ?');
      params.push(reference.productionId, reference.version);
    }
    const metricFields = Object.keys(suppliedMetrics) as Array<(typeof PUBLISHING_METRIC_FIELDS)[number]>;
    for (const field of metricFields) {
      updateFields.push(`manual_${field} = ?`);
      params.push(suppliedMetrics[field]);
    }
    if (metricFields.length > 0) {
      updateFields.push('manual_metrics_updated_at = ?');
      params.push(beijingNow());
      updateFields.push('manual_metrics_updated_by = ?');
      params.push(req.user?.id ?? null);
    }

    if (updateFields.length === 0) return sendCompatibleApiError(res, '没有需要更新的字段', 400, 'VALIDATION_ERROR');

    const result = await runInTransaction(async (tx) => {
      const currentPublishing = await tx.queryOne<{
        topic_id: number;
        platform: string | null;
        url: string | null;
        status: string;
        publish_time: string | null;
        manual_views: number | null;
        manual_likes: number | null;
        manual_shares: number | null;
        manual_comments: number | null;
        script_content: string | null;
        script_source_production_id?: number | null;
        script_source_version?: string | null;
      }>(
        'SELECT topic_id,platform,url,status,publish_time,manual_views,manual_likes,manual_shares,manual_comments,script_content,script_source_production_id,script_source_version FROM publishing WHERE id=?',
        [id],
      );
      if (!currentPublishing) return { ok: false as const, reason: 'missing' as const };
      let currentScriptBaseline = null;
      if (script_content !== undefined) {
        currentScriptBaseline = await getWorkflowScriptBaseline(tx, Number(currentPublishing.topic_id), currentPublishing);
        if (!expectedSource || typeof expectedContent !== 'string'
          || !matchesWorkflowScriptBaseline(currentScriptBaseline, expectedContent, expectedSource)) {
          return { ok: false as const, reason: 'script_baseline_conflict' as const };
        }
      }
      if (hasPublishingEditFields) {
        const currentBaseline: Record<(typeof PUBLISHING_EDIT_BASELINE_FIELDS)[number], string | number | null> = {
          platform: currentPublishing.platform,
          url: currentPublishing.url,
          status: currentPublishing.status,
          publish_time: currentPublishing.publish_time,
          views: currentPublishing.manual_views,
          likes: currentPublishing.manual_likes,
          shares: currentPublishing.manual_shares,
          comments: currentPublishing.manual_comments,
        };
        const baselineChanged = baselineFields.some((field) => {
          const currentValue = currentBaseline[field];
          const expectedValue = expectedBaseline?.[field];
          if (PUBLISHING_METRIC_FIELDS.includes(field as (typeof PUBLISHING_METRIC_FIELDS)[number])) {
            return (currentValue == null ? null : Number(currentValue)) !== (expectedValue == null ? null : Number(expectedValue));
          }
          return String(currentValue ?? '') !== String(expectedValue ?? '');
        });
        if (baselineChanged) return { ok: false as const, reason: 'baseline_conflict' as const };
      }
      if (versionAction === 'minor' || versionAction === 'major') {
        const version = await recordWorkflowDocumentVersion(tx, {
          documentType: 'publishing_script',
          documentId: id,
          currentContent: currentScriptBaseline?.content,
          nextContent: String(script_content),
          expectedContent: expectedContent as string,
          action: versionAction,
          operatorId: req.user?.id,
          sourceProductionId: scriptSourceParse.kind === 'valid' ? scriptSourceParse.reference.productionId : currentPublishing.script_source_production_id,
          sourceProductionVersion: scriptSourceParse.kind === 'valid' ? scriptSourceParse.reference.version : currentPublishing.script_source_version,
        });
        if (!version.ok) return { ok: false as const, reason: version.reason };
      }
      const topic = await tx.queryOne<{ status: string; title: string }>(
        'SELECT status,title FROM topics WHERE id=?',
        [currentPublishing.topic_id],
      );
      if (status === 'published' && (!topic || !isTopicAtOrBeyondStage(topic.status, 'publishing'))) {
        return { ok: false as const, status: topic?.status };
      }
      if (updateFields.length > 0) {
        await tx.execute(
          `UPDATE publishing SET ${updateFields.join(', ')},updated_at=? WHERE id=?`,
          [...params, beijingNow(), id],
        );
      }
      if (status !== undefined && status !== currentPublishing.status) {
        await recordPublishingStatusCorrection(
          tx,
          currentPublishing.topic_id,
          topic?.title || `选题 #${currentPublishing.topic_id}`,
          id,
          currentPublishing.status,
          String(status),
          req.user?.id,
        );
      }
      await advancePublishingTopicIfResolved(tx, currentPublishing.topic_id, req.user?.id);
      return { ok: true as const, topicId: Number(currentPublishing.topic_id) };
    });
    if (!result.ok) {
      if ('reason' in result && result.reason === 'missing') return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
      if ('reason' in result && result.reason === 'baseline_conflict') {
        return sendCompatibleApiError(res, '发布记录已被其他协作者修改，本次更新未保存。你的编辑草稿仍保留，请核对最新记录后再手动提交。', 409, 'PUBLISHING_UPDATE_BASELINE_CONFLICT');
      }
      if ('reason' in result && result.reason === 'script_baseline_conflict') {
        return sendCompatibleApiError(res, '发布剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
      }
      if ('reason' in result && result.reason === 'stale') {
        return sendCompatibleApiError(res, '发布剧本已被其他协作者修改，本次更新未保存。你的草稿仍保留，请核对最新记录后再手动提交。', 409, 'WORKFLOW_SCRIPT_BASELINE_CONFLICT');
      }
      return sendCompatibleApiError(res, workflowStageConflictMessage(result.status, 'publishing', '登记发布完成'), 409, 'WORKFLOW_STAGE_CONFLICT');
    }
    const updatedTopicId = result.topicId;
    const shouldSyncArchive = status === 'published' || existingPublishing.status === 'published' || Boolean(linkedWork);
    let archiveSync: ArchiveSyncFeedback = 'not_required';
    if (shouldSyncArchive) {
      archiveSync = await attemptPublishedArchiveSync(
        updatedTopicId,
        req.user?.id,
        'publishing',
        'archive.sync_after_update_failed',
      );
    }

    broadcastToRoom('publishing', 'publishing:updated', { id: Number(req.params.id) });
    return sendCompatibleSuccess(res, { message: '发布记录更新成功', archiveSync });
  } catch (error) {
    return sendSafeServerError(res, '更新发布记录失败', 'workflow.publishing.update', error);
  }
});

router.delete('/publishing/:id', authenticate, requirePermission('workflow:publishing'), async (req, res) => {
  try {
    const publishing = await queryOne(`SELECT topic_id FROM publishing WHERE id = ?`, [req.params.id]);
    if (!publishing) return sendCompatibleApiError(res, '发布记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByPublishingId(req.params.id);
    if (!canEditProduction(req.user, topic)) return sendCompatibleApiError(res, '无权限删除该发布记录', 403, 'PERMISSION_DENIED');
    if (publishing) {
      await runInTransaction(async (tx) => {
        await deleteWorkflowDocumentVersionsForDocument(tx, 'publishing_script', req.params.id);
        await tx.execute(`DELETE FROM publishing WHERE id = ?`, [req.params.id]);
      });
    }
    return sendCompatibleSuccess(res, { message: '发布记录删除成功' });
  } catch (error) {
    return sendSafeServerError(res, '删除发布记录失败', 'workflow.publishing.delete', error);
  }
});

export default router;
