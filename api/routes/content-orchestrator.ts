import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { getEventStream } from '../collaboration/protocol/eventStream';
import {
  computeSystemInsight,
  orchestrateDocContext,
  resolveSystemState,
} from '../../src/content/orchestrator/contentOSOrchestrator';
import { sendSafeServerError, sendSuccess } from '../utils/response';

const router = createAsyncRouter();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function timelineSources(docId: string) {
  return {
    yjsEvents: getEventStream(docId),
  };
}

router.get('/context/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, orchestrateDocContext(docId, timelineSources(docId)));
  } catch (error) {
    return sendSafeServerError(res, '读取内容工作台上下文失败', 'content_orchestrator.context', error);
  }
});

router.get('/insight/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, computeSystemInsight(docId, timelineSources(docId)));
  } catch (error) {
    return sendSafeServerError(res, '生成内容工作台洞察失败', 'content_orchestrator.insight', error);
  }
});

router.get('/state/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      state: resolveSystemState(docId, timelineSources(docId)),
    });
  } catch (error) {
    return sendSafeServerError(res, '读取内容工作台状态失败', 'content_orchestrator.state', error);
  }
});

export default router;
