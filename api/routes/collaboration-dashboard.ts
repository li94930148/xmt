import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { getTimelineEvents } from '../collaboration/timeline/collaborationTimeline';
import {
  generateDiffSequence,
  replayDocument,
  restoreToEvent,
} from '../collaboration/replay/documentReplay';
import {
  getDocStats,
  getUserContributionMap,
} from '../collaboration/dashboard/collaborationAnalytics';
import { collaborationAccessPolicy } from '../collaboration/access/CollaborationAccessPolicy';
import { sendError, sendSafeServerError, sendSuccess } from '../utils/response';

const router = createAsyncRouter();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.get('/timeline/:docId', authenticate, requirePermission('analytics:view'), async (req, res) => {
  try {
    const docId = decodeURIComponent(req.params.docId);
    if (!await collaborationAccessPolicy.canViewDocument(req.user, docId)) {
      return sendError(res, '无权限查看该协作文档', 403, 'PERMISSION_DENIED');
    }
    const events = getTimelineEvents(docId);
    return sendSuccess(res, {
      docId,
      events,
      snapshots: events
        .filter((event) => event.type === 'snapshot')
        .map((event) => ({
          id: event.snapshotId || event.id,
          docId,
          version: Number(event.diff?.version || 0),
          createdAt: event.timestamp,
          bytes: Number(event.diff?.bytes || 0),
        })),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作时间轴失败', 'collaboration_dashboard.timeline', error);
  }
});

router.get('/replay/:docId', authenticate, requirePermission('analytics:view'), async (req, res) => {
  try {
    const docId = decodeURIComponent(req.params.docId);
    if (!await collaborationAccessPolicy.canViewDocument(req.user, docId)) {
      return sendError(res, '无权限查看该协作文档', 403, 'PERMISSION_DENIED');
    }
    const from = req.query.from ? Number(req.query.from) : undefined;
    const to = req.query.to ? Number(req.query.to) : undefined;
    const eventId = typeof req.query.eventId === 'string' ? req.query.eventId : null;

    return sendSuccess(res, {
      docId,
      replay: eventId ? restoreToEvent(docId, eventId) : replayDocument(docId, { from, to }),
      diffSequence: generateDiffSequence(docId),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作回放失败', 'collaboration_dashboard.replay', error);
  }
});

router.get('/stats/:docId', authenticate, requirePermission('analytics:view'), async (req, res) => {
  try {
    const docId = decodeURIComponent(req.params.docId);
    if (!await collaborationAccessPolicy.canViewDocument(req.user, docId)) {
      return sendError(res, '无权限查看该协作文档', 403, 'PERMISSION_DENIED');
    }
    return sendSuccess(res, {
      stats: getDocStats(docId),
      contributions: getUserContributionMap(docId),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作统计失败', 'collaboration_dashboard.stats', error);
  }
});

export default router;
