import { createAsyncRouter } from '../../middleware/async-router';
import { authenticate } from '../../middleware/auth';
import { noStoreResponse } from '../../middleware/no-store';
import { requirePermission, userHasPermission } from '../../middleware/permissions';
import { queryAll, queryOne } from '../../database/utils';
import { canEditTopic } from '../../utils/access';
import { sendError, sendSafeServerError, sendSuccess } from '../../utils/response';
import type { TopicController } from './topics.controller';

export function createLegacyTopicsRouter(controller: TopicController) {
  const router = createAsyncRouter();
  router.use(noStoreResponse);
  router.get('/', authenticate, controller.legacyList);
  router.get('/:id/assignable-users', authenticate, requirePermission('topic:update', 'topic:audit'), async (req, res) => {
    try {
      const topicId = Number(req.params.id);
      if (!Number.isSafeInteger(topicId) || topicId <= 0) {
        return sendError(res, '选题编号无效', 400, 'VALIDATION_ERROR');
      }

      const topic = await queryOne<{ id: number; creator_id: number | null; assignee_id: number | null; status: string }>(
        'SELECT id, creator_id, assignee_id, status FROM topics WHERE id = ?',
        [topicId],
      );
      if (!topic) return sendError(res, '选题不存在', 404, 'RESOURCE_NOT_FOUND');

      const canEditWithinTopicScope = canEditTopic(req.user, topic);
      const canAuditPendingTopic = topic.status === 'pending'
        && await userHasPermission(req.user!.id, 'topic:audit');
      if (!canEditWithinTopicScope && !canAuditPendingTopic) {
        return sendError(res, '无权限获取此选题的负责人名单', 403, 'PERMISSION_DENIED');
      }

      const users = await queryAll<{ id: number; name: string; role: string; enabled: number }>(
        `SELECT id, COALESCE(name, username) AS name, role, enabled
         FROM users
         WHERE enabled = 1 AND role <> 'admin'
         ORDER BY created_at DESC, id DESC`,
      );
      return sendSuccess(res, users.map((user) => ({ ...user, enabled: user.enabled === 1 })));
    } catch (error) {
      return sendSafeServerError(res, '获取负责人名单失败', 'topics.assignable_users', error);
    }
  });
  router.get('/create-requests/:requestId', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, authenticate, controller.legacyTopicCreateRequestStatus);
  router.get('/:id', noStoreResponse, authenticate, controller.legacyGet);
  router.get('/:id/versions', authenticate, controller.legacyOutlineVersions);
  router.post('/', authenticate, requirePermission('topic:create'), controller.legacyCreate);
  router.put('/:id', authenticate, requirePermission('topic:update'), controller.legacyUpdate);
  router.delete('/:id', authenticate, requirePermission('topic:delete'), controller.legacyDelete);
  router.post('/:id/audit', authenticate, requirePermission('topic:audit'), controller.legacyAudit);
  router.post('/:id/status', authenticate, requirePermission('topic:update'), controller.legacyTransition);
  router.post('/:id/repair-stage-record', authenticate, requirePermission('topic:update'), controller.legacyRepairCurrentStageRecord);
  return router;
}
export function createV1TopicsRouter(controller: TopicController) {
  const router = createAsyncRouter();
  router.use(noStoreResponse);
  router.get('/', authenticate, controller.v1List);
  router.get('/create-requests/:requestId', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, authenticate, controller.v1TopicCreateRequestStatus);
  router.get('/:id', noStoreResponse, authenticate, controller.v1Get);
  router.get('/:id/versions', authenticate, controller.v1OutlineVersions);
  router.post('/', authenticate, requirePermission('topic:create'), controller.v1Create);
  router.put('/:id', authenticate, requirePermission('topic:update'), controller.v1Update);
  router.delete('/:id', authenticate, requirePermission('topic:delete'), controller.v1Delete);
  router.post('/:id/audit', authenticate, requirePermission('topic:audit'), controller.v1Audit);
  router.post('/:id/status', authenticate, requirePermission('topic:update'), controller.v1Transition);
  router.post('/:id/repair-stage-record', authenticate, requirePermission('topic:update'), controller.v1RepairCurrentStageRecord);
  return router;
}
