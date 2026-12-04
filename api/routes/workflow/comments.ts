import { createAsyncRouter } from '../../middleware/async-router.js';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess } from '../../utils/response.js';
import * as workflowCommon from './common.js';
const {
  authenticate,
  canAccessTopic,
  execute,
  executeInsert,
  queryAll,
  requirePermission,
  resolveCommentTopicScope,
} = workflowCommon;
const router = createAsyncRouter();

router.get('/comments', authenticate, async (req, res) => {
  try {
    const { target_type, target_id } = req.query;
    if (!target_type || !target_id) return sendCompatibleApiError(res, '缺少必要参数', 400, 'VALIDATION_ERROR');
    const topic = await resolveCommentTopicScope(target_type, target_id);
    if (!topic) return sendCompatibleApiError(res, '评论目标不存在或暂不支持', 404, 'RESOURCE_NOT_FOUND');
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限查看该评论', 403, 'PERMISSION_DENIED');
    const comments = await queryAll(`SELECT c.*, u.name as operator_name FROM comments c LEFT JOIN users u ON c.operator_id = u.id WHERE c.target_type = ? AND c.target_id = ? ORDER BY c.created_at DESC`, [target_type, target_id]);
    return sendSuccess(res, comments);
  } catch (error) {
    return sendSafeServerError(res, '获取评论失败', 'workflow.comments.list', error);
  }
});

router.post('/comments', authenticate, requirePermission('workflow:comment'), async (req, res) => {
  try {
    const { target_type, target_id, content } = req.body;
    if (!target_type || !target_id || !content) return sendCompatibleApiError(res, '缺少必要参数', 400, 'VALIDATION_ERROR');
    const topic = await resolveCommentTopicScope(target_type, target_id);
    if (!topic) return sendCompatibleApiError(res, '评论目标不存在或暂不支持', 404, 'RESOURCE_NOT_FOUND');
    if (!canAccessTopic(req.user, topic)) return sendCompatibleApiError(res, '无权限评论该对象', 403, 'PERMISSION_DENIED');
    const commentId = await executeInsert(`INSERT INTO comments (target_type, target_id, content, operator_id) VALUES (?, ?, ?, ?)`, [target_type, target_id, content, req.user?.id]);
    return sendSuccess(res, { commentId }, '评论添加成功');
  } catch (error) {
    return sendSafeServerError(res, '添加评论失败', 'workflow.comments.create', error);
  }
});

router.delete('/comments/:id', authenticate, requirePermission('comment:delete'), async (req, res) => {
  try {
    await execute(`DELETE FROM comments WHERE id = ?`, [req.params.id]);
    return sendSuccess(res, undefined, '评论删除成功');
  } catch (error) {
    return sendSafeServerError(res, '删除评论失败', 'workflow.comments.delete', error);
  }
});

export default router;
