import { createAsyncRouter } from '../middleware/async-router';
import { createHash } from 'node:crypto';
import { beijingNow, queryOne, queryAll, runInTransaction } from '../database/utils';
import { authenticate } from '../middleware/auth';
import { noStoreResponse } from '../middleware/no-store';
import { requirePermission } from '../middleware/permissions';
import { createMessage } from '../utils/messageHelper';
import { broadcastToRoom } from '../utils/socket';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../utils/response';
import { InspirationPromotionError, promoteInspirationInTransaction } from '../modules/inspirations/inspiration-promotion';

const router = createAsyncRouter();
router.use(noStoreResponse);

const inspirationSelect = `
  SELECT
    i.*,
    u.name as creator_name,
    CASE WHEN iv.id IS NOT NULL THEN 1 ELSE 0 END as voted,
    (
      SELECT COUNT(*)
      FROM inspiration_comments ic
      WHERE ic.inspiration_id = i.id
    ) as comment_count
`;

const inspirationFrom = `
  FROM inspirations i
  LEFT JOIN users u ON i.creator_id = u.id
  LEFT JOIN inspiration_votes iv ON iv.inspiration_id = i.id AND iv.user_id = ?
`;

const inspirationWhere = `
  WHERE 1=1
`;

async function getInspirationById(id: number, userId: number) {
  return queryOne(
    `
      ${inspirationSelect}
      ${inspirationFrom}
      ${inspirationWhere}
      AND i.id = ?
    `,
    [userId, id]
  );
}

// GET / - 获取灵感列表（支持分页、搜索、分类筛选）
router.get('/', authenticate, async (req, res) => {
  try {
    const { search, category } = req.query;
    const parsePositiveInteger = (value: unknown, fallback: number) => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    };
    const page = parsePositiveInteger(req.query.page, 1);
    const limit = parsePositiveInteger(req.query.limit, 20);
    if (page === null || limit === null || limit > 100 || !Number.isSafeInteger((page - 1) * limit)) {
      return sendCompatibleApiError(res, '分页参数无效', 400, 'VALIDATION_ERROR');
    }
    const userId = Number(req.user?.id);

    let whereClause = inspirationWhere;
    const whereParams: Array<string | number> = [];

    if (search) {
      whereClause += ` AND (i.title LIKE ? OR i.description LIKE ?)`;
      whereParams.push(`%${search}%`, `%${search}%`);
    }

    if (category) {
      whereClause += ` AND i.category = ?`;
      whereParams.push(String(category));
    }

    const totalRow = await queryOne(
      `
        SELECT COUNT(*) as total
        FROM inspirations i
        ${whereClause}
      `,
      whereParams
    );

    const inspirations = await queryAll(
      `
        ${inspirationSelect}
        ${inspirationFrom}
        ${whereClause}
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT ? OFFSET ?
      `,
      [
        userId,
        ...whereParams,
        limit,
        (page - 1) * limit,
      ]
    );

    return sendSuccessWithPagination(
      res,
      inspirations,
      Number(totalRow?.total || 0),
      page,
      limit,
    );
  } catch (error) {
    return sendSafeServerError(res, '获取灵感列表失败', 'inspirations:list', error);
  }
});

// GET /create-request/:requestId - read back a create result without writing.
router.get('/create-request/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    const userId = Number(req.user?.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return sendCompatibleApiError(res, '灵感请求编号无效', 400, 'VALIDATION_ERROR');
    }

    const row = await queryOne<{ inspiration_id: number }>(
      `SELECT inspiration_id FROM inspiration_create_request_keys WHERE client_request_id = ? AND creator_id = ?`,
      [requestId, userId]
    );
    if (!row) return sendCompatibleApiError(res, '尚未找到对应灵感', 404, 'RESOURCE_NOT_FOUND');

    const inspiration = await getInspirationById(Number(row.inspiration_id), userId);
    if (!inspiration) return sendCompatibleApiError(res, '对应灵感已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    return sendSuccess(res, { id: Number(row.inspiration_id), inspiration });
  } catch (error) {
    return sendSafeServerError(res, '核实灵感创建状态失败', 'inspirations:create-status', error);
  }
});

// POST / - 创建灵感
router.post('/', authenticate, async (req, res) => {
  try {
    const { title, description, category } = req.body;
    const userId = Number(req.user?.id);
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';

    if (!title) {
      return sendCompatibleApiError(res, '灵感标题不能为空', 400, 'VALIDATION_ERROR');
    }
    if (rawClientRequestId !== undefined && rawClientRequestId !== null
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) {
      return sendCompatibleApiError(res, '灵感请求编号无效', 400, 'VALIDATION_ERROR');
    }
    const requestFingerprint = clientRequestId
      ? createHash('sha256').update(JSON.stringify([title, description ?? null, category || 'general'])).digest('hex')
      : '';

    const result = await runInTransaction(async (tx) => {
      if (clientRequestId) {
        const existing = await tx.queryOne<{
          inspiration_id: number;
          creator_id: number;
          request_fingerprint: string;
        }>(
          `SELECT inspiration_id, creator_id, request_fingerprint FROM inspiration_create_request_keys WHERE client_request_id = ?`,
          [clientRequestId]
        );
        if (existing) {
          if (Number(existing.creator_id) !== userId
            || existing.request_fingerprint !== requestFingerprint) {
            return { conflict: true as const };
          }
          const existingInspiration = await tx.queryOne<{ id: number }>(
            `SELECT id FROM inspirations WHERE id = ?`,
            [existing.inspiration_id]
          );
          return existingInspiration
            ? { id: Number(existing.inspiration_id), created: false }
            : { deleted: true as const };
        }
      }

      const id = await tx.executeInsert(
        `INSERT INTO inspirations (title, description, category, creator_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [title, description, category || 'general', userId, beijingNow(), beijingNow()]
      );
      if (clientRequestId) {
        await tx.execute(
          `INSERT INTO inspiration_create_request_keys (client_request_id, creator_id, inspiration_id, request_fingerprint, created_at) VALUES (?, ?, ?, ?, ?)`,
          [clientRequestId, userId, id, requestFingerprint, beijingNow()]
        );
      }
      return { id, created: true };
    });
    if ('conflict' in result) {
      return sendCompatibleApiError(res, '灵感请求编号已用于其他内容，请核实后重试。', 409, 'CONFLICT');
    }
    if ('deleted' in result) {
      return sendCompatibleApiError(res, '该请求对应的灵感已删除，不会再次创建。', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    }

    const newInspiration = await getInspirationById(result.id, userId);
    if (!newInspiration) throw new Error('INSPIRATION_CREATE_RESULT_MISSING');
    if (result.created) broadcastToRoom('inspirations', 'inspiration:created', newInspiration);

    const data = { message: '灵感创建成功', id: result.id, inspiration: newInspiration, idempotent_replay: !result.created };
    return sendSuccess(res, data, data.message);
  } catch (error) {
    return sendSafeServerError(res, '创建灵感失败', 'inspirations:create', error);
  }
});

// GET /vote-requests/:requestId - confirm a keyed vote result for the current actor.
router.get('/vote-requests/:requestId', noStoreResponse, authenticate, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').trim().toLowerCase();
    const userId = Number(req.user?.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return sendCompatibleApiError(res, '投票请求编号无效', 400, 'VALIDATION_ERROR');
    }

    const row = await queryOne<{
      inspiration_id: number;
      result_voted: number;
      inspiration_exists: number | null;
      voted: number | null;
      votes: number | null;
    }>(
      `SELECT r.inspiration_id, r.result_voted,
        i.id as inspiration_exists,
        CASE WHEN iv.id IS NOT NULL THEN 1 ELSE 0 END as voted,
        (SELECT COUNT(*) FROM inspiration_votes all_votes WHERE all_votes.inspiration_id = r.inspiration_id) as votes
       FROM inspiration_vote_request_keys r
       LEFT JOIN inspirations i ON i.id = r.inspiration_id
       LEFT JOIN inspiration_votes iv ON iv.inspiration_id = r.inspiration_id AND iv.user_id = r.user_id
       WHERE r.client_request_id = ? AND r.user_id = ?`,
      [requestId, userId],
    );
    if (!row) return sendCompatibleApiError(res, '尚未找到对应投票请求', 404, 'RESOURCE_NOT_FOUND');
    if (row.inspiration_exists === null) return sendCompatibleApiError(res, '对应灵感已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
    return sendSuccess(res, {
      inspirationId: Number(row.inspiration_id),
      processedVoted: Number(row.result_voted) === 1,
      voted: Number(row.voted) === 1,
      votes: Number(row.votes ?? 0),
    });
  } catch (error) {
    return sendSafeServerError(res, '核实点赞状态失败', 'inspirations:vote-status', error);
  }
});

// GET /:id - 获取灵感详情和评论
router.get('/:id', noStoreResponse, authenticate, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = Number(req.user?.id);

    const inspiration = await getInspirationById(id, userId);
    if (!inspiration) {
      return sendCompatibleApiError(res, '灵感不存在', 404, 'RESOURCE_NOT_FOUND');
    }

    const comments = await queryAll(
      `
        SELECT
          ic.*,
          u.name as creator_name
        FROM inspiration_comments ic
        LEFT JOIN users u ON ic.creator_id = u.id
        WHERE ic.inspiration_id = ?
        ORDER BY ic.created_at ASC, ic.id ASC
      `,
      [id]
    );

    return sendSuccess(res, { inspiration, comments });
  } catch (error) {
    return sendSafeServerError(res, '获取灵感详情失败', 'inspirations:detail', error);
  }
});

// POST /:id/comments - 评论灵感
router.post('/:id/comments', authenticate, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = Number(req.user?.id);
    const content = String(req.body?.content || '').trim();
    const rawClientRequestId = req.body?.client_request_id;
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim().toLowerCase() : '';

    if (!content) {
      return sendCompatibleApiError(res, '评论内容不能为空', 400, 'VALIDATION_ERROR');
    }
    if (rawClientRequestId !== undefined && rawClientRequestId !== null
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)) {
      return sendCompatibleApiError(res, '评论请求编号无效', 400, 'VALIDATION_ERROR');
    }

    const result = await runInTransaction(async (tx) => {
      const inspiration = await tx.queryOne<{ id: number }>(`SELECT id FROM inspirations WHERE id = ?`, [id]);
      if (!inspiration) return null;

      let commentId: number | null = null;
      let created = false;
      if (clientRequestId) {
        const existing = await tx.queryOne<{ id: number; inspiration_id: number; creator_id: number; content: string }>(
          `SELECT id, inspiration_id, creator_id, content FROM inspiration_comments WHERE client_request_id = ?`,
          [clientRequestId]
        );
        if (existing) {
          if (Number(existing.inspiration_id) !== id || Number(existing.creator_id) !== userId || existing.content !== content) {
            return { conflict: true as const };
          }
          commentId = Number(existing.id);
        }
      }

      if (commentId === null) {
        commentId = clientRequestId
          ? await tx.executeInsert(
            `INSERT INTO inspiration_comments (inspiration_id, creator_id, content, created_at, client_request_id) VALUES (?, ?, ?, ?, ?)`,
            [id, userId, content, beijingNow(), clientRequestId]
          )
          : await tx.executeInsert(
            `INSERT INTO inspiration_comments (inspiration_id, creator_id, content, created_at) VALUES (?, ?, ?, ?)`,
            [id, userId, content, beijingNow()]
          );
        created = true;

        const updatedRows = await tx.execute(
          `UPDATE inspirations SET updated_at = ? WHERE id = ?`,
          [beijingNow(), id]
        );
        if (updatedRows !== 1) throw new Error('INSPIRATION_COMMENT_PARENT_UPDATE_FAILED');
      }

      const comment = await tx.queryOne(
        `
          SELECT
            ic.*,
            u.name as creator_name
          FROM inspiration_comments ic
          LEFT JOIN users u ON ic.creator_id = u.id
          WHERE ic.id = ?
        `,
        [commentId]
      );
      const commentCountRow = await tx.queryOne<{ total: number }>(
        `SELECT COUNT(*) as total FROM inspiration_comments WHERE inspiration_id = ?`,
        [id]
      );
      if (!comment || !commentCountRow) throw new Error('INSPIRATION_COMMENT_RESPONSE_UNAVAILABLE');

      return { comment, commentCount: Number(commentCountRow.total), created };
    });

    if (!result) {
      return sendCompatibleApiError(res, '灵感不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    if ('conflict' in result) {
      return sendCompatibleApiError(res, '评论请求编号已用于其他内容，请刷新后重试。', 409, 'CONFLICT');
    }

    if (result.created) {
      broadcastToRoom('inspirations', 'inspiration:commented', {
        inspirationId: id,
        comment: result.comment,
        comment_count: result.commentCount,
      });
    }

    const data = {
      message: '评论成功',
      comment: result.comment,
      comment_count: result.commentCount,
      idempotent_replay: !result.created,
    };
    return sendSuccess(res, data, data.message);
  } catch (error) {
    return sendSafeServerError(res, '评论失败', 'inspirations:comment-create', error);
  }
});

// POST /:id/vote - 投票/取消投票（toggle）
router.post('/:id/vote', authenticate, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = Number(req.user?.id);

    const hasRequestId = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'client_request_id');
    const hasDesiredState = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'voted');
    if (hasRequestId !== hasDesiredState) {
      return sendCompatibleApiError(res, '投票请求缺少必要信息', 400, 'VALIDATION_ERROR');
    }

    if (hasRequestId && hasDesiredState) {
      const rawRequestId = req.body.client_request_id;
      const clientRequestId = typeof rawRequestId === 'string' ? rawRequestId.trim().toLowerCase() : '';
      const desiredVoted = req.body.voted;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)
        || typeof desiredVoted !== 'boolean') {
        return sendCompatibleApiError(res, '投票请求编号或目标状态无效', 400, 'VALIDATION_ERROR');
      }
      res.setHeader('Cache-Control', 'no-store');

      const result = await runInTransaction(async (tx) => {
        const existingRequest = await tx.queryOne<{
          user_id: number;
          inspiration_id: number;
          requested_voted: number;
          result_voted: number;
        }>(
          `SELECT user_id, inspiration_id, requested_voted, result_voted
           FROM inspiration_vote_request_keys WHERE client_request_id = ?`,
          [clientRequestId],
        );
        if (existingRequest) {
          if (Number(existingRequest.user_id) !== userId
            || Number(existingRequest.inspiration_id) !== id
            || (Number(existingRequest.requested_voted) === 1) !== desiredVoted) {
            return { conflict: true as const };
          }
          const inspiration = await tx.queryOne<{ id: number }>('SELECT id FROM inspirations WHERE id = ?', [id]);
          if (!inspiration) return { deleted: true as const };
          const currentVote = await tx.queryOne<{ id: number }>(
            'SELECT id FROM inspiration_votes WHERE inspiration_id = ? AND user_id = ?',
            [id, userId],
          );
          const voteCount = await tx.queryOne<{ total: number }>(
            'SELECT COUNT(*) as total FROM inspiration_votes WHERE inspiration_id = ?',
            [id],
          );
          if (!voteCount) throw new Error('INSPIRATION_VOTE_COUNT_UNAVAILABLE');
          return {
            voted: Boolean(currentVote),
            processedVoted: Number(existingRequest.result_voted) === 1,
            votes: Number(voteCount.total),
            changed: false,
            replay: true,
          };
        }

        const inspiration = await tx.queryOne<{ id: number }>('SELECT id FROM inspirations WHERE id = ?', [id]);
        if (!inspiration) return null;
        const existingVote = await tx.queryOne<{ id: number }>(
          'SELECT id FROM inspiration_votes WHERE inspiration_id = ? AND user_id = ?',
          [id, userId],
        );
        const currentlyVoted = Boolean(existingVote);
        const changed = currentlyVoted !== desiredVoted;

        if (changed && desiredVoted) {
          await tx.executeInsert(
            'INSERT INTO inspiration_votes (inspiration_id, user_id) VALUES (?, ?)',
            [id, userId],
          );
        } else if (changed) {
          const deletedRows = await tx.execute(
            'DELETE FROM inspiration_votes WHERE inspiration_id = ? AND user_id = ?',
            [id, userId],
          );
          if (deletedRows !== 1) throw new Error('INSPIRATION_VOTE_DELETE_FAILED');
        }

        const voteCount = await tx.queryOne<{ total: number }>(
          'SELECT COUNT(*) as total FROM inspiration_votes WHERE inspiration_id = ?',
          [id],
        );
        if (!voteCount) throw new Error('INSPIRATION_VOTE_COUNT_UNAVAILABLE');
        const votes = Number(voteCount.total);
        const updatedRows = await tx.execute(
          `UPDATE inspirations SET votes = ?, updated_at = ? WHERE id = ?`,
          [votes, beijingNow(), id],
        );
        if (updatedRows !== 1) throw new Error('INSPIRATION_VOTE_PARENT_UPDATE_FAILED');
        await tx.execute(
          `INSERT INTO inspiration_vote_request_keys
            (client_request_id, user_id, inspiration_id, requested_voted, result_voted, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [clientRequestId, userId, id, desiredVoted ? 1 : 0, desiredVoted ? 1 : 0, beijingNow()],
        );

        return { voted: desiredVoted, processedVoted: desiredVoted, votes, changed, replay: false };
      });

      if (!result) return sendCompatibleApiError(res, '灵感不存在', 404, 'RESOURCE_NOT_FOUND');
      if ('conflict' in result) return sendCompatibleApiError(res, '投票请求编号已用于其他操作，请核实后重试。', 409, 'CONFLICT');
      if ('deleted' in result) return sendCompatibleApiError(res, '对应灵感已删除', 410, 'RESOURCE_NOT_FOUND', { deleted: true });
      if (result.changed) broadcastToRoom('inspirations', 'inspiration:voted', { id, votes: result.votes, userId });
      const data = {
        message: result.voted ? '投票成功' : '取消投票成功',
        voted: result.voted,
        processedVoted: result.processedVoted,
        votes: result.votes,
        idempotent_replay: result.replay,
      };
      return sendSuccess(res, data, data.message);
    }

    const result = await runInTransaction(async (tx) => {
      const inspiration = await tx.queryOne<{ id: number }>(`SELECT id FROM inspirations WHERE id = ?`, [id]);
      if (!inspiration) return null;

      const existingVote = await tx.queryOne<{ id: number }>(
        `SELECT id FROM inspiration_votes WHERE inspiration_id = ? AND user_id = ?`,
        [id, userId]
      );

      let voted: boolean;
      if (existingVote) {
        const deletedRows = await tx.execute(
          `DELETE FROM inspiration_votes WHERE inspiration_id = ? AND user_id = ?`,
          [id, userId]
        );
        if (deletedRows !== 1) throw new Error('INSPIRATION_VOTE_DELETE_FAILED');
        voted = false;
      } else {
        await tx.executeInsert(
          `INSERT INTO inspiration_votes (inspiration_id, user_id) VALUES (?, ?)`,
          [id, userId]
        );
        voted = true;
      }

      const voteCount = await tx.queryOne<{ total: number }>(
        `SELECT COUNT(*) as total FROM inspiration_votes WHERE inspiration_id = ?`,
        [id]
      );
      if (!voteCount) throw new Error('INSPIRATION_VOTE_COUNT_UNAVAILABLE');

      const votes = Number(voteCount.total);
      const updatedRows = await tx.execute(
        `UPDATE inspirations SET votes = ?, updated_at = ? WHERE id = ?`,
        [votes, beijingNow(), id]
      );
      if (updatedRows !== 1) throw new Error('INSPIRATION_VOTE_PARENT_UPDATE_FAILED');

      return { voted, votes };
    });

    if (!result) {
      return sendCompatibleApiError(res, '灵感不存在', 404, 'RESOURCE_NOT_FOUND');
    }

    broadcastToRoom('inspirations', 'inspiration:voted', { id, votes: result.votes, userId });
    const data = { message: result.voted ? '投票成功' : '取消投票成功', voted: result.voted };
    return sendSuccess(res, data, data.message);
  } catch (error) {
    return sendSafeServerError(res, '投票操作失败', 'inspirations:vote', error);
  }
});

// DELETE /:id - 删除灵感（仅创建者或管理员）
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = Number(req.user?.id);
    const result = await runInTransaction(async (tx) => {
      const inspiration = await tx.queryOne<{ id: number; creator_id: number | null }>(
        `SELECT id, creator_id FROM inspirations WHERE id = ?`,
        [id]
      );
      if (!inspiration) return 'not_found' as const;

      const permission = await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*) as count
         FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         JOIN user_roles ur ON rp.role_id = ur.role_id
         WHERE ur.user_id = ? AND p.code = ?`,
        [userId, 'inspiration:delete']
      );
      const canDelete = Number(inspiration.creator_id) === userId || req.user?.role === 'admin' || Number(permission?.count || 0) > 0;
      if (!canDelete) return 'forbidden' as const;

      await tx.execute(`DELETE FROM inspiration_comments WHERE inspiration_id = ?`, [id]);
      await tx.execute(`DELETE FROM inspiration_votes WHERE inspiration_id = ?`, [id]);
      const deletedRows = await tx.execute(`DELETE FROM inspirations WHERE id = ?`, [id]);
      if (deletedRows !== 1) throw new Error('INSPIRATION_DELETE_PARENT_FAILED');
      return 'deleted' as const;
    });

    if (result === 'not_found') {
      return sendCompatibleApiError(res, '灵感不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    if (result === 'forbidden') {
      return sendCompatibleApiError(res, '无权限删除此灵感', 403, 'PERMISSION_DENIED');
    }

    broadcastToRoom('inspirations', 'inspiration:deleted', { id });

    const data = { message: '灵感删除成功' };
    return sendSuccess(res, data, data.message);
  } catch (error) {
    return sendSafeServerError(res, '删除灵感失败', 'inspirations:delete', error);
  }
});

// POST /:id/promote - 将灵感转为正式选题
router.post('/:id/promote', authenticate, requirePermission('inspiration:promote'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const userId = Number(req.user?.id);
    const result = await runInTransaction((tx) => promoteInspirationInTransaction(tx, id, userId));

    if (result.created && Number(result.inspiration.creator_id) !== userId) {
      createMessage(
        Number(result.inspiration.creator_id),
        '灵感已转为选题',
        `您的灵感「${result.inspiration.title}」已被转为正式选题`,
        'success'
      );
    }

    const data = { message: result.created ? '灵感已转为选题' : '已返回关联选题', topicId: result.topicId };
    return sendSuccess(res, data, data.message);
  } catch (error) {
    if (error instanceof InspirationPromotionError) {
      return sendCompatibleApiError(
        res,
        error.message,
        error.statusCode,
        error.statusCode === 404 ? 'RESOURCE_NOT_FOUND' : 'CONFLICT',
      );
    }
    return sendSafeServerError(res, '转为选题失败', 'inspirations:promote', error);
  }
});

export default router;
