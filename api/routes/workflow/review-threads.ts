import { createAsyncRouter } from '../../middleware/async-router.js';
import type { Response } from 'express';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess } from '../../utils/response.js';
import * as workflowCommon from './common.js';
const {
  SHA256_FINGERPRINT_PATTERN,
  UUID_PATTERN,
  authenticate,
  canAccessTopic,
  canEditProduction,
  createProductionReviewReply,
  createProductionReviewReplyWithRequest,
  createProductionReviewThread,
  createProductionReviewThreadWithRequest,
  getProductionReviewReplyRequestStatus,
  getProductionReviewStatusRequestStatus,
  getProductionReviewThread,
  getProductionReviewThreadRequestStatus,
  getTopicScopeByProductionId,
  hasProductionReviewVersion,
  listProductionReviewThreads,
  noStoreResponse,
  parsePositiveId,
  queryOne,
  requirePermission,
  updateProductionReviewStatus,
  updateProductionReviewStatusWithRequest,
  userHasPermission,
} = workflowCommon;
type ProductionReviewKind = workflowCommon.ProductionReviewKind;
type ProductionReviewStatus = workflowCommon.ProductionReviewStatus;
const router = createAsyncRouter();

function sendCompatibleSuccess<T extends Record<string, unknown>>(res: Response, data: T, statusCode = 200) {
  return sendSuccess(res, data, undefined, statusCode, data);
}

router.get('/production/:id/review-threads', noStoreResponse, authenticate, requirePermission('production:view'), async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    if (!productionId) return sendCompatibleApiError(res, '创作记录编号无效', 400, 'VALIDATION_ERROR');
    const production = await queryOne<{ id: number; version: string | null }>(
      'SELECT id, version FROM production WHERE id=?',
      [productionId],
    );
    if (!production) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByProductionId(productionId);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该稿件的批注与建议', 403, 'PERMISSION_DENIED');
    const version = typeof req.query.version === 'string' ? req.query.version.trim() : String(production.version || 'v1.0');
    if (!version || version.length > 32) return sendCompatibleApiError(res, '版本编号无效', 400, 'VALIDATION_ERROR');
    if (!await hasProductionReviewVersion(productionId, version, String(production.version || 'v1.0'))) {
      return sendCompatibleApiError(res, '稿件版本不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    const data = await listProductionReviewThreads(productionId, version);
    return sendSuccess(res, data);
  } catch (error) {
    return sendSafeServerError(res, '获取批注与建议失败', 'workflow.production.review_threads.list', error);
  }
});

router.get('/production/:id/review-threads/requests/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    const rawFingerprint = req.query.fingerprint;
    if (!productionId) return sendCompatibleApiError(res, '创作记录编号无效', 400, 'VALIDATION_ERROR');
    if (!UUID_PATTERN.test(requestId)) return sendCompatibleApiError(res, '批注请求编号无效', 400, 'VALIDATION_ERROR');
    if (typeof rawFingerprint !== 'string' || !SHA256_FINGERPRINT_PATTERN.test(rawFingerprint)) {
      return sendCompatibleApiError(res, '批注载荷指纹无效', 400, 'VALIDATION_ERROR');
    }
    const status = await getProductionReviewThreadRequestStatus({
      clientRequestId: requestId,
      actorId: req.user!.id,
      productionId,
      fingerprint: rawFingerprint.toLowerCase(),
    });
    if (status.status === 'conflict') {
      return sendCompatibleApiError(res, '批注请求编号与原始内容不一致，请核实原请求状态。', 409, 'CONFLICT');
    }
    return sendCompatibleSuccess(res, status);
  } catch (error) {
    return sendSafeServerError(res, '核实批注或建议创建状态失败', 'workflow.production.review_thread.create_status.read', error);
  }
});

router.post('/production/:id/review-threads', authenticate, requirePermission('workflow:comment'), async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    if (!productionId) return sendCompatibleApiError(res, '创作记录编号无效', 400, 'VALIDATION_ERROR');
    const production = await queryOne<{ id: number; version: string | null }>(
      'SELECT id, version FROM production WHERE id=?',
      [productionId],
    );
    if (!production) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByProductionId(productionId);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限为该稿件添加批注或建议', 403, 'PERMISSION_DENIED');

    const currentVersion = String(production.version || 'v1.0');
    const { version, kind, anchor, summary, proposed_text: proposedText } = req.body ?? {};
    if (typeof version !== 'string' || !version.trim() || version.length > 32) return sendCompatibleApiError(res, '版本编号无效', 400, 'VALIDATION_ERROR');
    if (kind !== 'comment' && kind !== 'suggestion') return sendCompatibleApiError(res, '批注类型无效', 400, 'VALIDATION_ERROR');
    const quote = typeof anchor?.quote === 'string' ? anchor.quote.trim() : '';
    const context = typeof anchor?.context === 'string' ? anchor.context.trim() : '';
    const from = Number(anchor?.from);
    const to = Number(anchor?.to);
    const cleanSummary = typeof summary === 'string' ? summary.trim() : '';
    if (!quote || Array.from(quote).length > 2000 || !cleanSummary || Array.from(cleanSummary).length > 4000) {
      return sendCompatibleApiError(res, '原文和说明不能为空且不能超过长度限制', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) {
      return sendCompatibleApiError(res, '原文锚点无效，请重新选择正文', 400, 'VALIDATION_ERROR');
    }
    if (Array.from(context).length > 500) return sendCompatibleApiError(res, '原文上下文不能超过 500 个字符', 400, 'VALIDATION_ERROR');
    if (kind === 'suggestion' && (typeof proposedText !== 'string' || Array.from(proposedText).length > 2000)) {
      return sendCompatibleApiError(res, '修改建议内容无效或过长', 400, 'VALIDATION_ERROR');
    }

    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (rawClientRequestId !== undefined && (typeof rawClientRequestId !== 'string' || !UUID_PATTERN.test(clientRequestId))) {
      return sendCompatibleApiError(res, '批注请求编号无效', 400, 'VALIDATION_ERROR');
    }

    const threadInput = {
      productionId,
      version,
      kind: kind as ProductionReviewKind,
      anchor: { quote, context, from, to },
      summary: cleanSummary,
      proposedText: kind === 'suggestion' ? proposedText as string : null,
      authorId: req.user!.id,
    };
    if (clientRequestId) {
      const result = await createProductionReviewThreadWithRequest({ ...threadInput, clientRequestId });
      if (result.kind === 'created' || result.kind === 'replayed') {
        return sendCompatibleSuccess(res, {
          message: kind === 'comment' ? '批注已添加' : '修改建议已提交',
          id: result.threadId,
          replayed: result.kind === 'replayed',
        }, result.kind === 'replayed' ? 200 : 201);
      }
      if (result.kind === 'request-conflict') return sendCompatibleApiError(res, '批注请求编号已被其他内容或稿件使用，请核实原请求状态。', 409, 'CONFLICT');
      if (result.kind === 'production-missing') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
      if (result.kind === 'historical') return sendCompatibleApiError(res, '历史版本为只读，请切换到当前版本后添加批注或建议', 409, 'VERSION_CONFLICT');
      return sendCompatibleApiError(res, '批注请求无法完成，请核实原请求状态。', 409, 'CONFLICT');
    }

    if (version !== currentVersion) return sendCompatibleApiError(res, '历史版本为只读，请切换到当前版本后添加批注或建议', 409, 'VERSION_CONFLICT');

    const id = await createProductionReviewThread(threadInput);
    return sendCompatibleSuccess(res, { message: kind === 'comment' ? '批注已添加' : '修改建议已提交', id }, 201);
  } catch (error) {
    return sendSafeServerError(res, '添加批注或建议失败', 'workflow.production.review_thread.create', error);
  }
});

router.get('/production/:id/review-threads/:threadId/replies/requests/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const threadId = parsePositiveId(req.params.threadId);
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    const rawFingerprint = req.query.fingerprint;
    if (!productionId || !threadId) return sendCompatibleApiError(res, '稿件或批注编号无效', 400, 'VALIDATION_ERROR');
    if (!UUID_PATTERN.test(requestId)) return sendCompatibleApiError(res, '回复请求编号无效', 400, 'VALIDATION_ERROR');
    if (typeof rawFingerprint !== 'string' || !SHA256_FINGERPRINT_PATTERN.test(rawFingerprint)) {
      return sendCompatibleApiError(res, '回复载荷指纹无效', 400, 'VALIDATION_ERROR');
    }
    const status = await getProductionReviewReplyRequestStatus({
      clientRequestId: requestId,
      actorId: req.user!.id,
      productionId,
      threadId,
      fingerprint: rawFingerprint.toLowerCase(),
    });
    if (status.status === 'conflict') {
      return sendCompatibleApiError(res, '回复请求编号与原始内容不一致，请核实原请求状态。', 409, 'CONFLICT');
    }
    return sendCompatibleSuccess(res, status);
  } catch (error) {
    return sendSafeServerError(res, '核实批注回复状态失败', 'workflow.production.review_reply.create_status.read', error);
  }
});

router.post('/production/:id/review-threads/:threadId/replies', authenticate, requirePermission('workflow:comment'), async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const threadId = parsePositiveId(req.params.threadId);
    if (!productionId || !threadId) return sendCompatibleApiError(res, '批注编号无效', 400, 'VALIDATION_ERROR');
    const production = await queryOne<{ version: string | null }>('SELECT version FROM production WHERE id=?', [productionId]);
    if (!production) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByProductionId(productionId);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限回复该稿件批注', 403, 'PERMISSION_DENIED');
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (rawClientRequestId !== undefined && (typeof rawClientRequestId !== 'string' || !UUID_PATTERN.test(clientRequestId))) {
      return sendCompatibleApiError(res, '回复请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || Array.from(content).length > 4000) return sendCompatibleApiError(res, '回复不能为空且不能超过 4000 个字符', 400, 'VALIDATION_ERROR');

    if (clientRequestId) {
      const result = await createProductionReviewReplyWithRequest({
        clientRequestId,
        productionId,
        threadId,
        authorId: req.user!.id,
        content,
      });
      if (result.kind === 'created' || result.kind === 'replayed') {
        return sendCompatibleSuccess(res, {
          message: '回复已添加',
          id: result.replyId,
          replayed: result.kind === 'replayed',
        }, result.kind === 'replayed' ? 200 : 201);
      }
      if (result.kind === 'request-conflict') return sendCompatibleApiError(res, '回复请求编号已被其他内容或对象使用，请核实原请求状态。', 409, 'CONFLICT');
      if (result.kind === 'production-missing') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
      if (result.kind === 'thread-missing') return sendCompatibleApiError(res, '批注线程不存在', 404, 'RESOURCE_NOT_FOUND');
      if (result.kind === 'historical') return sendCompatibleApiError(res, '历史版本批注为只读', 409, 'VERSION_CONFLICT');
      if (result.kind === 'closed') return sendCompatibleApiError(res, '该讨论已结束，不能继续回复', 409, 'CONFLICT');
      return sendCompatibleApiError(res, '回复请求无法完成，请核实原请求状态。', 409, 'CONFLICT');
    }

    const thread = await getProductionReviewThread(threadId, productionId);
    if (!thread) return sendCompatibleApiError(res, '批注线程不存在', 404, 'RESOURCE_NOT_FOUND');
    if (thread.version !== String(production.version || 'v1.0')) return sendCompatibleApiError(res, '历史版本批注为只读', 409, 'VERSION_CONFLICT');
    if (thread.status !== 'open') return sendCompatibleApiError(res, '该讨论已结束，不能继续回复', 409, 'CONFLICT');
    const id = await createProductionReviewReply(threadId, req.user!.id, content);
    return sendCompatibleSuccess(res, { message: '回复已添加', id }, 201);
  } catch (error) {
    return sendSafeServerError(res, '添加回复失败', 'workflow.production.review_reply.create', error);
  }
});

router.get('/production/:id/review-threads/:threadId/status-requests/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const threadId = parsePositiveId(req.params.threadId);
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    const status = req.query.status;
    if (!productionId || !threadId) return sendCompatibleApiError(res, '稿件或批注编号无效', 400, 'VALIDATION_ERROR');
    if (!UUID_PATTERN.test(requestId)) return sendCompatibleApiError(res, '批注状态请求编号无效', 400, 'VALIDATION_ERROR');
    if (status !== 'resolved' && status !== 'accepted' && status !== 'rejected') {
      return sendCompatibleApiError(res, '批注状态请求目标无效', 400, 'VALIDATION_ERROR');
    }
    const result = await getProductionReviewStatusRequestStatus({
      clientRequestId: requestId,
      actorId: req.user!.id,
      productionId,
      threadId,
      status,
    });
    if (result.status === 'conflict') {
      return sendCompatibleApiError(res, '状态请求编号与原操作不一致，请核实稿件当前状态。', 409, 'CONFLICT');
    }
    return sendCompatibleSuccess(res, result);
  } catch (error) {
    return sendSafeServerError(res, '核实批注或建议状态失败', 'workflow.production.review_status.read', error);
  }
});

router.patch('/production/:id/review-threads/:threadId/status', authenticate, async (req, res) => {
  try {
    const productionId = parsePositiveId(req.params.id);
    const threadId = parsePositiveId(req.params.threadId);
    if (!productionId || !threadId) return sendCompatibleApiError(res, '批注编号无效', 400, 'VALIDATION_ERROR');
    const production = await queryOne<{ version: string | null }>('SELECT version FROM production WHERE id=?', [productionId]);
    if (!production) return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
    const topic = await getTopicScopeByProductionId(productionId);
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限更新该稿件批注', 403, 'PERMISSION_DENIED');
    const thread = await getProductionReviewThread(threadId, productionId);
    if (!thread) return sendCompatibleApiError(res, '批注线程不存在', 404, 'RESOURCE_NOT_FOUND');

    const status = req.body?.status as ProductionReviewStatus;
    const userId = req.user!.id;
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';
    if (rawClientRequestId !== undefined && (typeof rawClientRequestId !== 'string' || !UUID_PATTERN.test(clientRequestId))) {
      return sendCompatibleApiError(res, '批注状态请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const canComment = await userHasPermission(userId, 'workflow:comment');
    const canModerate = await userHasPermission(userId, 'comment:delete');
    if (thread.kind === 'comment') {
      if (status !== 'resolved') return sendCompatibleApiError(res, '讨论状态无效', 400, 'VALIDATION_ERROR');
      if ((!canComment && !canModerate) || (thread.author_id !== userId && !canModerate)) {
        return sendCompatibleApiError(res, '只有批注发起人或管理员可以结束讨论', 403, 'PERMISSION_DENIED');
      }
    } else {
      if (status !== 'accepted' && status !== 'rejected') return sendCompatibleApiError(res, '修改建议状态无效', 400, 'VALIDATION_ERROR');
      if (!canComment && !canModerate) return sendCompatibleApiError(res, '无权限处理修改建议', 403, 'PERMISSION_DENIED');
      if (status === 'accepted' && (!await userHasPermission(userId, 'production:update') || !canEditProduction(req.user, topic))) {
        return sendCompatibleApiError(res, '只有有权编辑该稿件的成员可以接受修改建议', 403, 'PERMISSION_DENIED');
      }
    }
    if (clientRequestId) {
      const result = await updateProductionReviewStatusWithRequest({
        clientRequestId,
        productionId,
        threadId,
        status,
        reviewerId: userId,
      });
      if (result.kind === 'updated' || result.kind === 'replayed') {
        return sendCompatibleSuccess(res, {
          message: status === 'resolved' ? '讨论已结束' : status === 'accepted' ? '建议已接受' : '建议已拒绝',
          replayed: result.kind === 'replayed',
        });
      }
      if (result.kind === 'request-conflict') return sendCompatibleApiError(res, '状态请求编号已被其他操作者或操作使用，请核实原请求状态。', 409, 'CONFLICT');
      if (result.kind === 'production-missing') return sendCompatibleApiError(res, '创作记录不存在', 404, 'RESOURCE_NOT_FOUND');
      if (result.kind === 'thread-missing') return sendCompatibleApiError(res, '批注线程不存在', 404, 'RESOURCE_NOT_FOUND');
      if (result.kind === 'historical') return sendCompatibleApiError(res, '历史版本批注为只读', 409, 'VERSION_CONFLICT');
      return sendCompatibleApiError(res, '该批注或建议已被其他协作者处理', 409, 'CONFLICT');
    }

    if (thread.version !== String(production.version || 'v1.0')) return sendCompatibleApiError(res, '历史版本批注为只读', 409, 'VERSION_CONFLICT');
    if (thread.status !== 'open') return sendCompatibleApiError(res, '该批注或建议已处理', 409, 'CONFLICT');
    const changed = await updateProductionReviewStatus(threadId, status, userId);
    if (!changed) return sendCompatibleApiError(res, '该批注或建议已被其他协作者处理', 409, 'CONFLICT');
    return sendCompatibleSuccess(res, { message: status === 'resolved' ? '讨论已结束' : status === 'accepted' ? '建议已接受' : '建议已拒绝' });
  } catch (error) {
    return sendSafeServerError(res, '更新批注或建议状态失败', 'workflow.production.review_status.update', error);
  }
});

export default router;
