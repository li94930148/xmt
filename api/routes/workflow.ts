import express from 'express';
import { noStoreResponse } from '../middleware/no-store.js';
import { apiLogger } from '../observability/logger.js';
import shadowRoutes from './workflow/shadow.js';
import productionRoutes from './workflow/production.js';
import reviewThreadRoutes from './workflow/review-threads.js';
import shootingRoutes from './workflow/shooting.js';
import publishingRoutes from './workflow/publishing.js';
import commentRoutes from './workflow/comments.js';

const router = express.Router();
router.use(noStoreResponse);
router.use((_req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((payload: unknown) => {
    const record = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : null;

    if (res.statusCode < 400) {
      if (record?.success === true) return originalJson(payload);
      const data = record && Object.prototype.hasOwnProperty.call(record, 'data')
        ? record.data
        : payload;
      return originalJson({ ...(record ?? {}), success: true, data });
    }

    if (record?.success === false && (typeof record.code === 'string'
      || (record.error && typeof record.error === 'object' && 'code' in record.error))) {
      return originalJson(payload);
    }

    if (res.statusCode >= 500) {
      const cause = record?.error;
      const archiveSyncPending = record?.archiveSync === 'pending';
      const code = archiveSyncPending ? 'ARCHIVE_SYNC_FAILED' : 'INTERNAL_ERROR';
      const message = archiveSyncPending && typeof record?.message === 'string'
        ? record.message
        : '暂时无法完成操作，请稍后重试。';
      apiLogger.error({
        module: 'workflow',
        operation: 'response.normalized',
        error: { code, name: cause instanceof Error ? cause.name : typeof cause },
      }, 'api.workflow.response_normalized');
      return originalJson({
        success: false,
        code,
        message,
        error: message,
        ...(archiveSyncPending ? { archiveSync: 'pending' } : {}),
      });
    }

    const message = typeof record?.message === 'string' && record.message.trim()
      ? record.message
      : typeof record?.error === 'string' && record.error.trim() ? record.error : '请求未能完成，请检查后重试。';
    const statusCode = res.statusCode;
    const code = typeof record?.code === 'string'
      ? record.code
      : statusCode === 401 ? 'AUTH_REQUIRED'
        : statusCode === 403 ? 'PERMISSION_DENIED'
          : statusCode === 404 ? 'RESOURCE_NOT_FOUND'
            : statusCode === 409 ? 'CONFLICT'
              : statusCode === 410 ? 'ENDPOINT_DEPRECATED' : 'VALIDATION_ERROR';
    return originalJson({
      ...(record ?? {}),
      success: false,
      error: message,
      message,
      code,
    });
  }) as typeof res.json;
  next();
});

router.use(shadowRoutes, productionRoutes, reviewThreadRoutes, shootingRoutes, publishingRoutes, commentRoutes);

export { parseListPagination } from './workflow/common.js';
export default router;
