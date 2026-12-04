import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { explainUserActions } from '../collaboration/ux/collaborationExplainUX';
import { buildNarrative } from '../collaboration/ux/documentNarrative';
import { sendSafeServerError, sendSuccess } from '../utils/response';

const router = createAsyncRouter();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.get('/explain/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      explanation: explainUserActions(docId),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作说明失败', 'collaboration_ux.explain', error);
  }
});

router.get('/narrative/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      narrative: buildNarrative(docId),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作叙事失败', 'collaboration_ux.narrative', error);
  }
});

export default router;
