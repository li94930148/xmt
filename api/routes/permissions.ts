import { authenticate } from '../middleware/auth';
import { createAsyncRouter } from '../middleware/async-router';
import { noStoreResponse } from '../middleware/no-store';
import { clearPermissionCache, requirePermission } from '../middleware/permissions';
import { queryOne, queryAll, execute, executeInsert } from '../database/utils';
import { sendError, sendSafeServerError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();
router.use(noStoreResponse);

// 获取所有权限（按模块分组）
router.get('/', authenticate, requirePermission('system:permission'), async (_req, res) => {
  try {
    const permissions = await queryAll(`SELECT * FROM permissions ORDER BY module, code`);

    const grouped: Record<string, unknown[]> = {};
    for (const permission of permissions) {
      const module = String(permission.module || 'other');
      if (!grouped[module]) grouped[module] = [];
      grouped[module].push(permission);
    }

    sendSuccess(res, { permissions, grouped });
  } catch (error) {
    sendSafeServerError(res, '获取权限列表失败', 'permissions.list', error);
  }
});

// 获取当前用户的权限列表
router.get('/my', authenticate, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, '未登录', 401);

    const permissions = await queryAll<{ code: string }>(`
      SELECT DISTINCT p.code FROM permissions p
      JOIN role_permissions rp ON p.id = rp.permission_id
      JOIN user_roles ur ON rp.role_id = ur.role_id
      WHERE ur.user_id = ?
    `, [userId]);

    sendSuccess(res, permissions.map((permission) => permission.code));
  } catch (error) {
    sendSafeServerError(res, '获取用户权限失败', 'permissions.current_user', error);
  }
});

// 创建权限
router.post('/', authenticate, requirePermission('system:permission'), async (req, res) => {
  try {
    const { code, name, module } = req.body;

    if (!code || !name || !module) {
      return sendError(res, '权限编码、名称和模块必填', 400);
    }

    const existing = await queryOne(`SELECT id FROM permissions WHERE code = ?`, [code]);
    if (existing) return sendError(res, '权限编码已存在', 400);

    const permissionId = await executeInsert(
      `INSERT INTO permissions (code, name, module) VALUES (?, ?, ?)`,
      [code, name, module],
    );

    clearPermissionCache();
    sendSuccess(res, { id: permissionId }, '权限创建成功');
  } catch (error) {
    sendSafeServerError(res, '创建权限失败', 'permissions.create', error);
  }
});

// 删除权限
router.delete('/:id', authenticate, requirePermission('system:permission'), async (req, res) => {
  try {
    const permissionId = req.params.id;
    const roleCount = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM role_permissions WHERE permission_id = ?`,
      [permissionId],
    );
    if (roleCount && Number(roleCount.count) > 0) {
      return sendError(res, `该权限被 ${roleCount.count} 个角色使用，请先移除`, 400);
    }

    await execute(`DELETE FROM permissions WHERE id = ?`, [permissionId]);
    clearPermissionCache();
    sendSuccess(res, undefined, '权限删除成功');
  } catch (error) {
    sendSafeServerError(res, '删除权限失败', 'permissions.delete', error);
  }
});

export default router;
