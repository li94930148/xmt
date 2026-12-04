import { type Request, type Response } from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth.js';
import { noStoreResponse } from '../middleware/no-store.js';
import { requirePermission } from '../middleware/permissions.js';
import type { ApiErrorCode } from '@shared/schema/error.schema';
import { beijingNow, execute, executeInsert, queryAll, queryOne } from '../database/utils.js';
import {
  DailyReportServiceError,
  autosaveDailyReport,
  getMyDailyReport,
  listDailyReportArchive,
  searchDailyReports,
  listTeamDailyReports,
  reviewDailyReport,
  saveDailyReportDraft,
  submitDailyReport,
} from '../services/dailyReports.js';
import type { DailyReportStatus, ReviewDailyReportInput, SaveDailyReportDraftInput } from '../types/dailyReports.js';
import { apiLogger } from '../observability/logger.js';
import { sendCompatibleApiError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();

router.use(noStoreResponse);
router.use(authenticate);

router.get('/search', requirePermission('report:daily:archive', 'report:daily:submit'), async (req, res) => {
  try {
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    return sendSuccess(res, await searchDailyReports(req.user, keyword));
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

function getQueryString(req: Request, key: string) {
  const value = req.query[key];
  return typeof value === 'string' ? value : undefined;
}

function parseId(value: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new DailyReportServiceError(400, 'INVALID_ID', 'ID 不合法');
  }
  return id;
}

function handleDailyReportError(error: unknown, res: Response) {
  if (error instanceof DailyReportServiceError) {
    if (error.statusCode >= 500) {
      apiLogger.error({
        module: 'daily_reports',
        operation: 'request.failed',
        error: { code: 'INTERNAL_ERROR', name: error.name },
      }, 'api.daily_reports.request_failed');
      return sendCompatibleApiError(res, '日报服务异常', error.statusCode, 'INTERNAL_ERROR');
    }

    const code: ApiErrorCode = error.statusCode === 401
      ? 'AUTH_REQUIRED'
      : error.statusCode === 403
        ? 'PERMISSION_DENIED'
        : error.statusCode === 404
          ? 'RESOURCE_NOT_FOUND'
          : error.statusCode === 409
            ? 'CONFLICT'
            : error.code === 'INVALID_STATUS'
              ? 'INVALID_STATUS'
              : 'VALIDATION_ERROR';
    return sendCompatibleApiError(res, error.message, error.statusCode, code);
  }

  apiLogger.error({
    module: 'daily_reports',
    operation: 'request.failed',
    error: { code: 'INTERNAL_ERROR', name: error instanceof Error ? error.name : 'UnknownError' },
  }, 'api.daily_reports.request_failed');
  return sendCompatibleApiError(res, '日报服务异常', 500, 'INTERNAL_ERROR');
}

router.get('/me', async (req, res) => {
  try {
    const result = await getMyDailyReport(req.user, getQueryString(req, 'date'));
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.post('/draft', requirePermission('report:daily:submit'), async (req, res) => {
  try {
    const result = await saveDailyReportDraft(req.user, req.body as SaveDailyReportDraftInput);
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.post('/autosave', requirePermission('report:daily:submit'), async (req, res) => {
  try {
    const result = await autosaveDailyReport(req.user, req.body);
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.get('/templates', async (req, res) => {
  try {
    const rows = await queryAll<Record<string, unknown>>(`SELECT id, name, description, sections_json, is_default, sort_order, user_id, created_at, updated_at FROM daily_report_templates WHERE active = 1 AND (is_default = 1 OR user_id = ?) ORDER BY is_default DESC, sort_order ASC, id ASC`, [req.user!.id]);
    return sendSuccess(res, rows.map((row) => ({ ...row, sections: JSON.parse(String(row.sections_json || '[]')), isDefault: Boolean(row.is_default), userId: row.user_id ? Number(row.user_id) : null })));
  } catch (error) { handleDailyReportError(error, res); }
});

router.post('/templates', requirePermission('report:template:create'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return sendCompatibleApiError(res, '模板名称不能为空', 400, 'VALIDATION_ERROR');
    const now = beijingNow();
    const id = await executeInsert(`INSERT INTO daily_report_templates (name, description, sections_json, is_default, sort_order, user_id, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, 1, ?, ?, ?)`, [name, String(req.body?.description || ''), JSON.stringify(req.body?.sections || []), Number(req.body?.sortOrder || 0), req.user!.id, req.user!.id, now, now]);
    const row = await queryOne(`SELECT id, name, description, sections_json, is_default, sort_order, user_id FROM daily_report_templates WHERE id = ?`, [id]);
    return sendSuccess(res, row, undefined, 201);
  } catch (error) { handleDailyReportError(error, res); }
});

router.put('/templates/:id', requirePermission('report:template:update'), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const existing = await queryOne<Record<string, unknown>>(`SELECT * FROM daily_report_templates WHERE id = ? AND active = 1`, [id]);
    if (!existing || (existing.user_id && Number(existing.user_id) !== req.user!.id && req.user!.role !== 'admin')) return sendCompatibleApiError(res, '模板不存在或无权修改', 404, 'RESOURCE_NOT_FOUND');
    await execute(`UPDATE daily_report_templates SET name = ?, description = ?, sections_json = ?, sort_order = ?, updated_at = ? WHERE id = ?`, [String(req.body?.name || existing.name), String(req.body?.description ?? existing.description ?? ''), JSON.stringify(req.body?.sections || JSON.parse(String(existing.sections_json || '[]'))), Number(req.body?.sortOrder ?? existing.sort_order ?? 0), beijingNow(), id]);
    return sendSuccess(res, await queryOne(`SELECT id, name, description, sections_json, is_default, sort_order, user_id FROM daily_report_templates WHERE id = ?`, [id]));
  } catch (error) { handleDailyReportError(error, res); }
});

router.delete('/templates/:id', requirePermission('report:template:delete'), async (req, res) => {
  try {
    const id = parseId(req.params.id);
    const existing = await queryOne<Record<string, unknown>>(`SELECT user_id, is_default FROM daily_report_templates WHERE id = ? AND active = 1`, [id]);
    if (!existing || existing.is_default || (existing.user_id && Number(existing.user_id) !== req.user!.id && req.user!.role !== 'admin')) return sendCompatibleApiError(res, '模板不存在或不可删除', 404, 'RESOURCE_NOT_FOUND');
    await execute(`UPDATE daily_report_templates SET active = 0, updated_at = ? WHERE id = ?`, [beijingNow(), id]);
    return sendSuccess(res, { deleted: true });
  } catch (error) { handleDailyReportError(error, res); }
});

router.post('/:id/submit', requirePermission('report:daily:submit'), async (req, res) => {
  try {
    const result = await submitDailyReport(req.user, parseId(req.params.id));
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.get('/team', requirePermission('report:daily:view_team'), async (req, res) => {
  try {
    const result = await listTeamDailyReports(req.user, {
      reportDate: getQueryString(req, 'date'),
      status: getQueryString(req, 'status') as DailyReportStatus | undefined,
    });
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.post('/:id/review', requirePermission('report:daily:review'), async (req, res) => {
  try {
    const result = await reviewDailyReport(req.user, parseId(req.params.id), req.body as ReviewDailyReportInput);
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.get('/archive', requirePermission('report:daily:archive', 'report:daily:submit'), async (req, res) => {
  try {
    const userId = getQueryString(req, 'userId');
    const result = await listDailyReportArchive(req.user, {
      start: getQueryString(req, 'start'),
      end: getQueryString(req, 'end'),
      userId: userId ? Number(userId) : undefined,
    });
    return sendSuccess(res, result);
  } catch (error) {
    handleDailyReportError(error, res);
  }
});

router.post('/generate-draft', async (req, res) => {
  void req;
  return sendCompatibleApiError(res, '日报为独立办公模块，仅支持员工手动填写，不读取任何业务数据。', 410, 'ENDPOINT_DEPRECATED');
});

export default router;
