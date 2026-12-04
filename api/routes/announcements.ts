import { createHmac } from 'node:crypto';
import { requireJwtSecret } from '../config/jwt-runtime.js';
import { createAsyncRouter } from '../middleware/async-router';
import { beijingNow, queryOne, queryAll, execute, executeInsert, runInTransaction } from '../database/utils';
import { authenticate } from '../middleware/auth';
import { noStoreResponse } from '../middleware/no-store';
import { requirePermission } from '../middleware/permissions';
import { sendError, sendSafeServerError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();
router.use(noStoreResponse);
const CREATE_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createRequestFingerprint(payload: { content: string; type: string; pinned: boolean }) {
  const secret = requireJwtSecret();
  return createHmac('sha256', secret)
    .update(JSON.stringify([payload.content, payload.type, payload.pinned]))
    .digest('hex');
}

// GET / - 获取公告列表（pinned 排前面）
router.get('/', authenticate, async (req, res) => {
  try {
    const announcements = await queryAll(`
      SELECT a.*, u.name as creator_name
      FROM announcements a
      LEFT JOIN users u ON a.creator_id = u.id
      ORDER BY a.pinned DESC, a.created_at DESC
    `);

    sendSuccess(res, announcements);
  } catch (error) {
    sendSafeServerError(res, '获取公告列表失败', 'announcements.list', error);
  }
});

// Read-only recovery endpoint. Permission matches the create route so a revoked
// permission cannot be used to inspect a prior request result.
router.get('/create-request/:requestId', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('system:announcement'), async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    if (!CREATE_REQUEST_ID_PATTERN.test(requestId)) {
      return sendError(res, '公告请求编号无效', 400);
    }

    const request = await queryOne<{ actor_id: number; announcement_id: number }>(
      `SELECT actor_id, announcement_id FROM announcement_create_request_keys WHERE client_request_id = ?`,
      [requestId],
    );
    if (!request) return sendSuccess(res, { state: 'not_found' });
    if (Number(request.actor_id) !== Number(req.user?.id)) return sendSuccess(res, { state: 'conflict' });

    const announcement = await queryOne<{ id: number }>(
      'SELECT id FROM announcements WHERE id = ?',
      [request.announcement_id],
    );
    if (!announcement) return sendSuccess(res, { state: 'deleted' });
    return sendSuccess(res, { state: 'committed', announcementId: Number(announcement.id) });
  } catch (error) {
    return sendSafeServerError(res, '核实公告创建状态失败', 'announcements.create_status', error);
  }
});

// POST / - 创建公告
router.post('/', authenticate, requirePermission('system:announcement'), async (req, res) => {
  try {
    const { content, type, pinned } = req.body;
    const userId = req.user?.id;
    const rawRequestId = req.body?.client_request_id;
    const requestId = typeof rawRequestId === 'string' ? rawRequestId.trim().toLowerCase() : '';

    if (rawRequestId !== undefined && rawRequestId !== null && !CREATE_REQUEST_ID_PATTERN.test(requestId)) {
      return sendError(res, '公告请求编号无效', 400);
    }

    if (!content) {
      return sendError(res, '公告内容不能为空', 400);
    }

    if (requestId) {
      if (typeof content !== 'string' || !content.trim() || (type !== undefined && typeof type !== 'string') || (pinned !== undefined && typeof pinned !== 'boolean')) {
        return sendError(res, '公告内容格式无效', 400);
      }
      const normalizedPayload = {
        content,
        type: type || 'note',
        pinned: Boolean(pinned),
      };
      const requestFingerprint = createRequestFingerprint(normalizedPayload);
      const creation = await runInTransaction(async (tx) => {
        const existing = await tx.queryOne<{
          actor_id: number;
          announcement_id: number;
          request_fingerprint: string;
        }>(
          `SELECT actor_id, announcement_id, request_fingerprint
           FROM announcement_create_request_keys WHERE client_request_id = ?`,
          [requestId],
        );
        if (existing) {
          if (Number(existing.actor_id) !== Number(userId) || existing.request_fingerprint !== requestFingerprint) {
            return { conflict: true as const };
          }
          const announcement = await tx.queryOne<{ id: number }>(
            'SELECT id FROM announcements WHERE id = ?',
            [existing.announcement_id],
          );
          return announcement
            ? { ok: true as const, id: Number(announcement.id), replayed: true }
            : { deleted: true as const };
        }

        const now = beijingNow();
        const announcementId = await tx.executeInsert(
          `INSERT INTO announcements (content, type, pinned, creator_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [normalizedPayload.content, normalizedPayload.type, normalizedPayload.pinned ? 1 : 0, userId, now, now],
        );
        await tx.execute(
          `INSERT INTO announcement_create_request_keys
            (client_request_id, actor_id, announcement_id, request_fingerprint, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [requestId, Number(userId), announcementId, requestFingerprint, now],
        );
        return { ok: true as const, id: announcementId, replayed: false };
      });

      if ('conflict' in creation) {
        return sendError(res, '公告请求编号已用于其他内容，请先核实原请求状态。', 409, 'ANNOUNCEMENT_CREATE_REQUEST_CONFLICT');
      }
      if ('deleted' in creation) {
        return sendError(res, '该请求对应的公告已删除，不会因为重试而重新创建。', 410, 'ANNOUNCEMENT_CREATE_REQUEST_DELETED');
      }
      return sendSuccess(
        res,
        { id: creation.id, idempotent_replay: creation.replayed },
        '公告创建成功',
        creation.replayed ? 200 : 201,
      );
    }

    const now = beijingNow();
    const announcementId = await executeInsert(
      `INSERT INTO announcements (content, type, pinned, creator_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [content, type || 'note', pinned ? 1 : 0, userId, now, now]
    );

    sendSuccess(res, { id: announcementId }, '公告创建成功');
  } catch (error) {
    sendSafeServerError(res, '创建公告失败', 'announcements.create', error);
  }
});

// PUT /:id - 更新公告
router.put('/:id', authenticate, requirePermission('system:announcement'), async (req, res) => {
  try {
    const { id } = req.params;
    const { content, type, pinned } = req.body;

    const announcement = await queryOne(`SELECT * FROM announcements WHERE id = ?`, [id]);
    if (!announcement) {
      return sendError(res, '公告不存在', 404);
    }

    const updates: string[] = [];
    const params: unknown[] = [];

    if (content) { updates.push('content = ?'); params.push(content); }
    if (type) { updates.push('type = ?'); params.push(type); }
    if (pinned !== undefined) { updates.push('pinned = ?'); params.push(pinned ? 1 : 0); }

    if (updates.length === 0) {
      return sendError(res, '没有需要更新的字段', 400);
    }

    updates.push('updated_at = ?');
    params.push(beijingNow(), id);

    await execute(`UPDATE announcements SET ${updates.join(', ')} WHERE id = ?`, params);

    sendSuccess(res, undefined, '公告更新成功');
  } catch (error) {
    sendSafeServerError(res, '更新公告失败', 'announcements.update', error);
  }
});

// DELETE /:id - 删除公告
router.delete('/:id', authenticate, requirePermission('system:announcement'), async (req, res) => {
  try {
    const { id } = req.params;

    const announcement = await queryOne(`SELECT * FROM announcements WHERE id = ?`, [id]);
    if (!announcement) {
      return sendError(res, '公告不存在', 404);
    }

    await execute(`DELETE FROM announcements WHERE id = ?`, [id]);

    sendSuccess(res, undefined, '公告删除成功');
  } catch (error) {
    sendSafeServerError(res, '删除公告失败', 'announcements.delete', error);
  }
});

export default router;
