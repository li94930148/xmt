import { authenticate } from '../middleware/auth';
import { clearPermissionCache, requirePermission } from '../middleware/permissions';
import { createAsyncRouter } from '../middleware/async-router';
import { noStoreResponse } from '../middleware/no-store';
import { beijingNow, queryOne, queryAll, runInTransaction } from '../database/utils';
import { assertAssignableRoles, assertPermissionsWithinActorCeiling, getRolesByIds } from '../services/role-assignment.service.js';
import { sendError, sendSafeServerError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();
router.use(noStoreResponse);

function uniquePositiveIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.map((item) => Number(item));
  if (ids.some((id) => !Number.isInteger(id) || id <= 0) || new Set(ids).size !== ids.length) return null;
    return ids;
}

function nonEmptyUniquePositiveIds(value: unknown): number[] | null {
  const ids = uniquePositiveIds(value);
  return ids && ids.length > 0 ? ids : null;
}

async function assertRolesExist(ids: number[]) {
  const found = await queryAll<{ id: number }>(`SELECT id FROM roles WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  return found.length === ids.length;
}

async function assertPermissionsExist(ids: number[]) {
  if (ids.length === 0) return true;
  const found = await queryAll<{ id: number }>(`SELECT id FROM permissions WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  return found.length === ids.length;
}

router.get('/', authenticate, requirePermission('system:role'), async (_req, res) => {
  try {
    const roles = await queryAll(`
      SELECT r.*,
        (SELECT COUNT(*) FROM user_roles WHERE role_id = r.id) as user_count,
        (SELECT COUNT(*) FROM role_permissions WHERE role_id = r.id) as permission_count
      FROM roles r ORDER BY r.id
    `);

    const rolesWithPermissions = [];
    for (const role of roles) {
      const permissions = await queryAll(`
        SELECT p.* FROM permissions p
        JOIN role_permissions rp ON p.id = rp.permission_id
        WHERE rp.role_id = ?
        ORDER BY p.module, p.code
      `, [role.id]);
      rolesWithPermissions.push({ ...role, permissions });
    }

    sendSuccess(res, rolesWithPermissions);
  } catch (error) {
    sendSafeServerError(res, '获取角色列表失败', 'roles.list', error);
  }
});

router.get('/user/:userId', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const roles = await queryAll(`
      SELECT r.* FROM roles r
      JOIN user_roles ur ON r.id = ur.role_id
      WHERE ur.user_id = ?
    `, [req.params.userId]);

    sendSuccess(res, roles);
  } catch (error) {
    sendSafeServerError(res, '获取用户角色失败', 'roles.user_list', error);
  }
});

router.post('/user/:userId', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const { role_ids } = req.body;
    const userId = req.params.userId;

    const roleIds = nonEmptyUniquePositiveIds(role_ids);
    if (!roleIds) {
      return sendError(res, '角色ID列表必须为非空、非重复的正整数数组', 400);
    }
    const user = await queryOne<{ id: number }>('SELECT id FROM users WHERE id = ?', [userId]);
    if (!user) return sendError(res, '用户不存在', 404);
    if (!await assertRolesExist(roleIds)) return sendError(res, '角色ID不存在', 400);
    const targetRoles = await getRolesByIds(roleIds);
    try {
      await assertAssignableRoles({ id: req.user!.id, role: req.user!.role }, targetRoles);
    } catch (error) {
      if ((error as Error).name === 'RoleAssignmentForbiddenError') return sendError(res, '无权授予该角色', 403);
      throw error;
    }

    const assignment = await runInTransaction(async (tx) => {
      const target = await tx.queryOne<{ id: number }>('SELECT id FROM users WHERE id = ?', [userId]);
      if (!target) return { status: 'not_found' as const };
      const beforeRoles = await tx.queryAll<{ id: number; name: string }>(
        `SELECT r.id,r.name FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=? ORDER BY r.id`,
        [userId],
      );
      const nextRoles = await tx.queryAll<{ id: number; name: string; code: string }>(
        `SELECT id,name,code FROM roles WHERE id IN (${roleIds.map(() => '?').join(',')})`,
        roleIds,
      );
      if (nextRoles.length !== roleIds.length) throw new Error('ROLE_ASSIGNMENT_TARGET_CHANGED');
      const primaryRole = nextRoles.find((role) => Number(role.id) === roleIds[0]);
      if (!primaryRole) throw new Error('主角色不存在');
      await tx.execute(`DELETE FROM user_roles WHERE user_id = ?`, [userId]);

      for (const roleId of roleIds) {
        await tx.execute(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`, [userId, roleId]);
      }

      await tx.execute(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`, [primaryRole.code, beijingNow(), userId]);
      const beforeLabel = beforeRoles.map((role) => String(role.name || role.id)).join('、') || '无';
      const afterLabel = roleIds.map((id) => String(nextRoles.find((role) => Number(role.id) === id)?.name || id)).join('、');
      await tx.execute(
        `INSERT INTO activity_log (user_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
        [req.user!.id, 'update', 'user_role', `用户 #${userId} 的角色由「${beforeLabel}」调整为「${afterLabel}」`, beijingNow()],
      );
      return { status: 'updated' as const };
    });

    if (assignment.status === 'not_found') return sendError(res, '用户不存在', 404);
    clearPermissionCache(Number(userId));
    sendSuccess(res, undefined, '用户角色分配成功');
  } catch (error) {
    sendSafeServerError(res, '分配用户角色失败', 'roles.assign_user', error);
  }
});

router.get('/:id', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const role = await queryOne(`SELECT * FROM roles WHERE id = ?`, [req.params.id]);
    if (!role) return sendError(res, '角色不存在', 404);

    const permissions = await queryAll(`
      SELECT p.* FROM permissions p
      JOIN role_permissions rp ON p.id = rp.permission_id
      WHERE rp.role_id = ?
    `, [req.params.id]);

    sendSuccess(res, { ...role, permissions });
  } catch (error) {
    sendSafeServerError(res, '获取角色失败', 'roles.get', error);
  }
});

router.post('/', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const { code, name, description, permission_ids } = req.body;

    if (!code || !name) {
      return sendError(res, '角色编码和名称必填', 400);
    }

    const existing = await queryOne(`SELECT id FROM roles WHERE code = ?`, [code]);
    if (existing) {
      return sendError(res, '角色编码已存在', 400);
    }

    const permissionIds = permission_ids === undefined ? [] : uniquePositiveIds(permission_ids);
    if (permission_ids !== undefined && !permissionIds) return sendError(res, '权限ID列表必须为非空、非重复的正整数数组', 400);
    if (permissionIds && !await assertPermissionsExist(permissionIds)) return sendError(res, '权限ID不存在', 400);
    try {
      await assertPermissionsWithinActorCeiling({ id: req.user!.id, role: req.user!.role }, permissionIds || []);
    } catch (error) {
      if ((error as Error).name === 'RolePermissionCeilingForbiddenError') return sendError(res, '无权授予超出自身范围的权限', 403);
      throw error;
    }

    const roleId = await runInTransaction(async (tx) => {
      const id = await tx.executeInsert(`INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 0)`, [code, name, description || '']);
      for (const permId of permissionIds || []) await tx.execute(`INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)`, [id, permId]);
      await tx.execute(
        `INSERT INTO activity_log (user_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
        [req.user!.id, 'create', 'role', `创建角色 #${id}「${name}」，授予 ${permissionIds?.length || 0} 项权限`, beijingNow()],
      );
      return id;
    });

    clearPermissionCache();
    sendSuccess(res, { id: roleId }, '角色创建成功');
  } catch (error) {
    sendSafeServerError(res, '创建角色失败', 'roles.create', error);
  }
});

router.put('/:id', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const { name, description, permission_ids } = req.body;
    const roleId = req.params.id;

    const role = await queryOne(`SELECT * FROM roles WHERE id = ?`, [roleId]);
    if (!role) return sendError(res, '角色不存在', 404);

    const permissionIds = permission_ids === undefined ? undefined : uniquePositiveIds(permission_ids);
    if (permission_ids !== undefined && !permissionIds) return sendError(res, '权限ID列表必须为非空、非重复的正整数数组', 400);
    if (permissionIds && !await assertPermissionsExist(permissionIds)) return sendError(res, '权限ID不存在', 400);
    if (permissionIds) {
      try {
        await assertPermissionsWithinActorCeiling({ id: req.user!.id, role: req.user!.role }, permissionIds);
      } catch (error) {
        if ((error as Error).name === 'RolePermissionCeilingForbiddenError') return sendError(res, '无权授予超出自身范围的权限', 403);
        throw error;
      }
    }

    const updateResult = await runInTransaction(async (tx) => {
      const current = await tx.queryOne<{ id: number; name: string; description: string | null }>(
        `SELECT id,name,description FROM roles WHERE id=?`, [roleId],
      );
      if (!current) return { status: 'not_found' as const };
      const beforePermissions = await tx.queryAll<{ id: number; name: string }>(
        `SELECT p.id,p.name FROM permissions p JOIN role_permissions rp ON rp.permission_id=p.id WHERE rp.role_id=? ORDER BY p.id`,
        [roleId],
      );
      if (name) await tx.execute(`UPDATE roles SET name = ?, description = ?, updated_at = ? WHERE id = ?`, [name, description || '', beijingNow(), roleId]);
      if (permissionIds) {
        await tx.execute(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
        for (const permId of permissionIds) await tx.execute(`INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)`, [roleId, permId]);
      }
      const afterPermissions = permissionIds
        ? await tx.queryAll<{ id: number; name: string }>(
          `SELECT p.id,p.name FROM permissions p JOIN role_permissions rp ON rp.permission_id=p.id WHERE rp.role_id=? ORDER BY p.id`,
          [roleId],
        )
        : beforePermissions;
      const beforeIds = new Set(beforePermissions.map((permission) => Number(permission.id)));
      const afterIds = new Set(afterPermissions.map((permission) => Number(permission.id)));
      const addedPermissions = afterPermissions.filter((permission) => !beforeIds.has(Number(permission.id))).map((permission) => String(permission.name));
      const removedPermissions = beforePermissions.filter((permission) => !afterIds.has(Number(permission.id))).map((permission) => String(permission.name));
      const changes: string[] = [];
      if (name && name !== current.name) changes.push(`名称「${current.name}」改为「${name}」`);
      if (name && description !== undefined && (description || '') !== (current.description || '')) changes.push('说明已更新');
      if (addedPermissions.length) changes.push(`新增权限：${addedPermissions.join('、')}`);
      if (removedPermissions.length) changes.push(`移除权限：${removedPermissions.join('、')}`);
      await tx.execute(
        `INSERT INTO activity_log (user_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
        [req.user!.id, 'update', 'role', `更新角色 #${roleId}「${name || current.name}」：${changes.join('；') || '已提交更新'}`, beijingNow()],
      );
      return { status: 'updated' as const };
    });

    if (updateResult.status === 'not_found') return sendError(res, '角色不存在', 404);
    clearPermissionCache();
    sendSuccess(res, undefined, '角色更新成功');
  } catch (error) {
    sendSafeServerError(res, '更新角色失败', 'roles.update', error);
  }
});

router.delete('/:id', authenticate, requirePermission('system:role'), async (req, res) => {
  try {
    const roleId = req.params.id;

    const result = await runInTransaction(async (tx) => {
      const role = await tx.queryOne<{ is_system: number; name: string }>(`SELECT is_system,name FROM roles WHERE id = ?`, [roleId]);
      if (!role) return { status: 'not_found' as const };
      if (Number(role.is_system) === 1) return { status: 'system' as const };

      const userCount = await tx.queryOne<{ count: number }>(`SELECT COUNT(*) as count FROM user_roles WHERE role_id = ?`, [roleId]);
      if (Number(userCount?.count || 0) > 0) return { status: 'assigned' as const, count: Number(userCount?.count) };

      await tx.execute(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
      const deleted = await tx.execute(`DELETE FROM roles WHERE id = ?`, [roleId]);
      if (deleted !== 1) throw new Error('ROLE_DELETE_TARGET_CHANGED');
      await tx.execute(
        `INSERT INTO activity_log (user_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
        [req.user!.id, 'delete', 'role', `删除角色 #${roleId}「${String(role.name || roleId)}」`, beijingNow()],
      );
      return { status: 'deleted' as const };
    });

    if (result.status === 'not_found') return sendError(res, '角色不存在', 404);
    if (result.status === 'system') return sendError(res, '系统内置角色不可删除', 400);
    if (result.status === 'assigned') return sendError(res, `该角色下还有 ${result.count} 个用户，请先移除`, 400);

    clearPermissionCache();
    sendSuccess(res, undefined, '角色删除成功');
  } catch (error) {
    sendSafeServerError(res, '删除角色失败', 'roles.delete', error);
  }
});

export default router;
