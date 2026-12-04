﻿import express from 'express';
import { beijingNow, queryOne, queryAll, runInTransaction } from '../database/utils';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { noStoreResponse } from '../middleware/no-store';
import { requirePermission } from '../middleware/permissions';
import { apiLogger } from '../observability/logger.js';
import { canManageOwnedResource, isPrivilegedUser } from '../utils/access';
import { recordResourceAuditInTransaction } from '../services/resourceCenter';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../utils/response';

const router = createAsyncRouter();
router.use(noStoreResponse);

router.use((_, res, next) => {
  res.setHeader('Deprecation', 'true');
  res.setHeader('Link', '</api/resource-center/resources>; rel="successor-version"');
  next();
});

const legacyWriteRetired = (_req: express.Request, res: express.Response) => sendCompatibleApiError(
  res,
  '旧资料写入接口已停用，请使用资料中心',
  410,
  'ENDPOINT_DEPRECATED',
  { successor: '/api/resource-center/resources' },
);

router.get('/', authenticate, async (req, res) => {
  try {
    const { category, page = 1, limit = 20 } = req.query;
    
    let query = `SELECT r.id, r.name, r.type, r.file_path, r.category, r.content, r.uploader_id, r.created_at, r.updated_at, u.name as uploader_name FROM resources r 
                 LEFT JOIN users u ON r.uploader_id = u.id WHERE 1=1`;
    const params: unknown[] = [];
    
    if (category) {
      query += ` AND r.category = ?`;
      params.push(category);
    }

    if (!isPrivilegedUser(req.user)) {
      query += ` AND r.uploader_id = ?`;
      params.push(req.user?.id);
    }
    
    const countResult = await queryOne(`SELECT COUNT(*) as total FROM (${query}) as temp`, params);
    query += ` ORDER BY r.created_at DESC LIMIT ? OFFSET ?`;
    params.push(parseInt(limit as string), (parseInt(page as string) - 1) * parseInt(limit as string));
    const resources = await queryAll(query, params);
    
    const pageNumber = parseInt(page as string, 10);
    const pageLimit = parseInt(limit as string, 10);
    const total = Number(countResult?.total || 0);
    return sendSuccessWithPagination(res, resources, total, pageNumber, pageLimit, undefined, {
      total,
      page: pageNumber,
      limit: pageLimit,
    });
  } catch (error) {
    sendSafeServerError(res, '获取资源列表失败', 'resources:list', error);
  }
});

// 获取归档列表（已完成的选题）
router.get('/archives', authenticate, async (req, res) => {
  try {
    const { search, page = 1, limit = 20 } = req.query;
    
    let query = `SELECT r.id, r.name, r.file_path, r.content, r.created_at, r.updated_at, u.name as uploader_name 
                 FROM resources r LEFT JOIN users u ON r.uploader_id = u.id 
                 WHERE r.category = '已完成' AND COALESCE(r.status, 'published') <> 'deleted' AND r.deleted_at IS NULL`;
    const params: unknown[] = [];
    
    if (search) {
      query += ` AND r.name LIKE ?`;
      params.push(`%${search}%`);
    }

    if (!isPrivilegedUser(req.user)) {
      query += ` AND r.uploader_id = ?`;
      params.push(req.user?.id);
    }
    
    const countResult = await queryOne(`SELECT COUNT(*) as total FROM (${query})`, params);
    
    query += ` ORDER BY r.updated_at DESC LIMIT ? OFFSET ?`;
    params.push(parseInt(limit as string), (parseInt(page as string) - 1) * parseInt(limit as string));
    
    const archives = await queryAll(query, params);
    
    const data = archives.map((a: Record<string, unknown>) => {
      let summary: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(String(a.content || '{}'));
        summary = {
          platform: parsed.topic?.platform || '',
          publishedPlatforms: Array.isArray(parsed.published_records)
            ? [...new Set(parsed.published_records.map((record: Record<string, unknown>) => String(record.platform || '')).filter(Boolean))]
            : parsed.publishing?.platform ? [String(parsed.publishing.platform)] : [],
          scriptVersion: parsed.script?.version || '',
          shootingCommentCount: parsed.shooting?.comments?.length || 0,
          publishedRecordCount: Array.isArray(parsed.published_records)
            ? parsed.published_records.length
            : parsed.publishing ? 1 : 0,
          publishedAt: parsed.publishing?.publish_time || '',
          views: parsed.analytics?.views || 0,
          likes: parsed.analytics?.likes || 0,
          archived_at: parsed.archived_at || ''
        };
      } catch (error) {
        apiLogger.warn({
          module: 'resources',
          operation: 'archive_summary.parse_failed',
          resourceId: a.id,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        }, 'api.resources.archive_summary_parse_failed');
      }
      
      return {
        id: a.id,
        name: a.name,
        file_path: a.file_path,
        uploader_name: a.uploader_name,
        created_at: a.created_at,
        updated_at: a.updated_at,
        ...summary
      };
    });
    
    const pageNumber = parseInt(page as string, 10);
    const pageLimit = parseInt(limit as string, 10);
    const total = Number(countResult?.total || 0);
    return sendSuccessWithPagination(res, data, total, pageNumber, pageLimit, undefined, {
      total,
      page: pageNumber,
      limit: pageLimit,
    });
  } catch (error) {
    sendSafeServerError(res, '获取归档列表失败', 'resources:archive-list', error);
  }
});

// 获取归档详情
router.get('/archives/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    
    const resource = await queryOne(`SELECT r.*, u.name as uploader_name FROM resources r LEFT JOIN users u ON r.uploader_id = u.id WHERE r.id = ? AND r.category = '已完成' AND COALESCE(r.status, 'published') <> 'deleted' AND r.deleted_at IS NULL`, [id]);
    if (!resource) {
      return sendCompatibleApiError(res, '归档不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    if (!canManageOwnedResource(req.user, resource as Record<string, unknown>)) {
      return sendCompatibleApiError(res, '无权限查看该归档', 403, 'PERMISSION_DENIED');
    }
    
    const record = resource as Record<string, unknown>;
    let archiveData = {};
    try {
      archiveData = JSON.parse(String(record.content || '{}'));
    } catch (error) {
      apiLogger.warn({
        module: 'resources',
        operation: 'archive_detail.parse_failed',
        resourceId: record.id,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      }, 'api.resources.archive_detail_parse_failed');
    }
    
    return sendSuccess(res, {
      id: record.id,
      name: record.name,
      file_path: record.file_path,
      uploader_name: record.uploader_name,
      created_at: record.created_at,
      updated_at: record.updated_at,
      archive: archiveData
    });
  } catch (error) {
    sendSafeServerError(res, '获取归档详情失败', 'resources:archive-detail', error);
  }
});

router.delete('/archives/:id', authenticate, requirePermission('resource:delete'), async (req, res) => {
  try {
    const resource = await queryOne<Record<string, unknown>>(
      `SELECT id,status,uploader_id FROM resources WHERE id = ? AND category = ?
       AND COALESCE(status, 'published') <> 'deleted' AND deleted_at IS NULL`,
      [req.params.id, '已完成'],
    );
    if (!resource) return sendCompatibleApiError(res, '归档不存在', 404, 'RESOURCE_NOT_FOUND');
    if (!canManageOwnedResource(req.user, resource as Record<string, unknown>)) {
      return sendCompatibleApiError(res, '无权限删除该归档', 403, 'PERMISSION_DENIED');
    }
    const deleted = await runInTransaction(async (tx) => {
      const deletedAt = beijingNow();
      const changed = await tx.execute(
        `UPDATE resources
         SET status='deleted', deleted_at=?, updated_by=?, updated_at=?
         WHERE id=? AND COALESCE(status,'published') <> 'deleted' AND deleted_at IS NULL`,
        [deletedAt, req.user!.id, deletedAt, Number(resource.id)],
      );
      if (changed !== 1) return false;
      await recordResourceAuditInTransaction(tx, Number(resource.id), req.user!.id, 'delete', {
        previous_status: resource.status || 'published',
        archive_snapshot_only: true,
      });
      return true;
    });
    if (!deleted) return sendCompatibleApiError(res, '归档不存在', 404, 'RESOURCE_NOT_FOUND');
    return sendSuccess(res, { message: '归档删除成功' }, '归档删除成功');
  } catch (error) {
    return sendSafeServerError(res, '删除归档失败', 'resources:archive-delete', error);
  }
});

router.get('/categories', authenticate, async (req, res) => {
  try {
    const categories = await queryAll(
      `SELECT DISTINCT category FROM resources WHERE category IS NOT NULL${isPrivilegedUser(req.user) ? '' : ' AND uploader_id = ?'}`,
      isPrivilegedUser(req.user) ? [] : [req.user?.id],
    );
    
    return sendSuccess(res, categories.map((c) => c.category));
  } catch (error) {
    sendSafeServerError(res, '获取分类列表失败', 'resources:categories', error);
  }
});

router.get('/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    
    const resource = await queryOne(`SELECT r.id, r.name, r.type, r.file_path, r.category, r.content, r.uploader_id, r.created_at, r.updated_at, u.name as uploader_name FROM resources r 
                           LEFT JOIN users u ON r.uploader_id = u.id WHERE r.id = ?`, [id]);
    
    if (!resource) {
      return sendCompatibleApiError(res, '资源不存在', 404, 'RESOURCE_NOT_FOUND');
    }
    if (!canManageOwnedResource(req.user, resource as Record<string, unknown>)) {
      return sendCompatibleApiError(res, '无权限查看该资源', 403, 'PERMISSION_DENIED');
    }
    
    return sendSuccess(res, resource);
  } catch (error) {
    sendSafeServerError(res, '获取资源详情失败', 'resources:detail', error);
  }
});

router.post('/', authenticate, requirePermission('resource:create'), legacyWriteRetired);

router.put('/:id', authenticate, requirePermission('resource:update'), legacyWriteRetired);

router.delete('/:id', authenticate, requirePermission('resource:delete'), legacyWriteRetired);

export default router;
