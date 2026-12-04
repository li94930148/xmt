import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth.js';
import { noStoreResponse } from '../middleware/no-store';
import { requirePermission } from '../middleware/permissions.js';
import { queryAll, queryOne } from '../database/utils.js';
import { sendCompatibleApiError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();
router.use(noStoreResponse);
router.use((_req, res, next) => {
  res.setHeader('Deprecation', 'true');
  res.setHeader('Link', '</api/daily-reports>; rel="successor-version"');
  next();
});
router.use(authenticate);

const manager = (role?: string) => role === 'admin' || role === 'director';
const shape = (row: Record<string, unknown>) => ({
  ...row,
  receiver_ids: JSON.parse(String(row.receiver_ids || '[]')),
  cc_user_ids: JSON.parse(String(row.cc_user_ids || '[]')),
});
const rejectLegacyWrite: express.RequestHandler = (_req, res) => sendCompatibleApiError(
  res,
  '此兼容日报接口已停用，请改用 /api/daily-reports。',
  410,
  'ENDPOINT_DEPRECATED',
);

router.get('/', requirePermission('report:view'), async (req, res, next) => {
  try {
    const elevated = manager(req.user!.role);
    const rows = await queryAll<Record<string, unknown>>(
      `SELECT r.*,u.name user_name FROM daily_reports r LEFT JOIN users u ON u.id=r.user_id
       WHERE ${elevated ? '1=1' : 'r.user_id=?'} ORDER BY r.report_date DESC,r.updated_at DESC`,
      elevated ? [] : [req.user!.id],
    );
    return sendSuccess(res, rows.map(shape));
  } catch (error) {
    next(error);
  }
});

router.post('/', requirePermission('report:create'), rejectLegacyWrite);

router.get('/:id', requirePermission('report:view'), async (req, res, next) => {
  try {
    const row = await queryOne<Record<string, unknown>>(
      'SELECT * FROM daily_reports WHERE id=?',
      [req.params.id],
    );
    if (!row) return sendCompatibleApiError(res, '日报不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!manager(req.user!.role) && Number(row.user_id) !== req.user!.id) {
      return sendCompatibleApiError(res, '无权查看该日报', 403, 'PERMISSION_DENIED');
    }
    return sendSuccess(res, shape(row));
  } catch (error) {
    next(error);
  }
});

router.put('/:id', requirePermission('report:create'), rejectLegacyWrite);
router.delete('/:id', requirePermission('report:create'), rejectLegacyWrite);

export default router;
