import { Request, Response, NextFunction } from 'express';
import { queryAll } from '../database/utils';
import { sendCompatibleApiError, sendSafeServerError, sendV1Error } from '../utils/response';

// 权限缓存（内存 Map，TTL 60 秒；权限写路径仍需主动失效）
const permissionCache = new Map<string, { permissions: string[]; expires: number }>();
export const PERMISSION_CACHE_TTL_MS = 60 * 1000;
const CACHE_MAX_ENTRIES = 1_000;

/**
 * 获取用户的权限列表（带缓存）
 */
async function getUserPermissions(userId: number): Promise<string[]> {
  const cacheKey = `user_${userId}`;
  const cached = permissionCache.get(cacheKey);

  if (cached && cached.expires > Date.now()) {
    return cached.permissions;
  }

  const permissions = await queryAll(`
    SELECT DISTINCT p.code FROM permissions p
    JOIN role_permissions rp ON p.id = rp.permission_id
    JOIN user_roles ur ON rp.role_id = ur.role_id
    WHERE ur.user_id = ?
  `, [userId]);

  const permList = permissions.map(p => String(p.code));

  if (permissionCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = permissionCache.keys().next().value;
    if (oldestKey) permissionCache.delete(oldestKey);
  }
  permissionCache.set(cacheKey, {
    permissions: permList,
    expires: Date.now() + PERMISSION_CACHE_TTL_MS
  });

  return permList;
}

export async function userHasPermission(userId: number, permissionCode: string): Promise<boolean> {
  return (await getUserPermissions(userId)).includes(permissionCode);
}

/**
 * 清除用户权限缓存
 */
export function clearPermissionCache(userId?: number) {
  if (userId) {
    permissionCache.delete(`user_${userId}`);
  } else {
    permissionCache.clear();
  }
}

/**
 * 权限检查中间件
 * 用法：requirePermission('topic:create') 或 requirePermission('topic:create', 'topic:update')
 */
export function requirePermission(...permissionCodes: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '未登录' }, 401);
      }
      return sendCompatibleApiError(res, '未登录', 401, 'AUTH_REQUIRED');
    }

    try {
      const userPermissions = await getUserPermissions(req.user.id);

      // 检查是否拥有所需权限（任一权限即可）
      const hasPermission = permissionCodes.some(code => userPermissions.includes(code));

      if (!hasPermission) {
        if (req.originalUrl.startsWith('/api/v1/')) {
          return sendV1Error(req, res, {
            code: 'PERMISSION_DENIED',
            message: '权限不足',
            details: { required: permissionCodes },
          }, 403);
        }
        return sendCompatibleApiError(res, '权限不足', 403, 'PERMISSION_DENIED', { required: permissionCodes });
      }

      next();
    } catch (error) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'INTERNAL_ERROR', message: '权限验证失败' }, 500);
      }
      return sendSafeServerError(res, '权限验证失败', 'permissions.require_any', error);
    }
  };
}

/**
 * 多权限检查中间件（需要同时拥有所有权限）
 */
export function requireAllPermissions(...permissionCodes: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '未登录' }, 401);
      }
      return sendCompatibleApiError(res, '未登录', 401, 'AUTH_REQUIRED');
    }

    try {
      const userPermissions = await getUserPermissions(req.user.id);

      // 检查是否拥有所需的所有权限
      const hasAllPermissions = permissionCodes.every(code => userPermissions.includes(code));

      if (!hasAllPermissions) {
        if (req.originalUrl.startsWith('/api/v1/')) {
          return sendV1Error(req, res, {
            code: 'PERMISSION_DENIED',
            message: '权限不足',
            details: { required: permissionCodes },
          }, 403);
        }
        return sendCompatibleApiError(res, '权限不足', 403, 'PERMISSION_DENIED', { required: permissionCodes });
      }

      next();
    } catch (error) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'INTERNAL_ERROR', message: '权限验证失败' }, 500);
      }
      return sendSafeServerError(res, '权限验证失败', 'permissions.require_all', error);
    }
  };
}
