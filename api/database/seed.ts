import { db } from './connection.js';
import { apiLogger } from '../observability/logger.js';
import { createBootstrapUserPlan } from '../config/bootstrap-users.js';

const defaultRolePermissionCodes: Record<string, string[]> = {
  member: [
    'topic:create', 'topic:view', 'topic:update', 'workflow:comment',
    'report:view', 'report:create', 'creator:data:view', 'creator:report:view',
  ],
  editor: [
    'topic:create', 'topic:view', 'topic:update', 'production:view', 'production:update',
    'workflow:shooting', 'workflow:publishing', 'workflow:comment',
    'report:view', 'report:create', 'creator:data:view', 'creator:report:view',
  ],
  copywriter: [
    'topic:create', 'topic:view', 'topic:update', 'production:view', 'production:update',
    'workflow:shooting', 'workflow:publishing', 'workflow:comment',
    'report:view', 'report:create', 'creator:data:view', 'creator:report:view',
  ],
  post_production: [
    'topic:create', 'topic:view', 'topic:update', 'production:view', 'production:update',
    'workflow:shooting', 'workflow:publishing', 'workflow:comment',
    'report:view', 'report:create', 'creator:data:view', 'creator:report:view',
  ],
  camera: [
    'topic:create', 'topic:view', 'topic:update', 'production:view', 'production:update',
    'workflow:shooting', 'workflow:publishing', 'workflow:comment',
    'report:view', 'report:create', 'creator:data:view', 'creator:report:view',
  ],
};

async function seedDefaultRolePermissions(roleCode: string, roleId: number) {
  if (roleCode === 'admin') {
    await db.execute({
      sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions`,
      args: [roleId],
    });
    return;
  }

  if (roleCode === 'director') {
    await db.execute({
      sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
            SELECT ?, id FROM permissions
            WHERE (module != 'system' AND code != 'report:create')
              OR code IN ('system:announcement', 'system:template', 'system:douyin')`,
      args: [roleId],
    });
    return;
  }

  for (const permissionCode of defaultRolePermissionCodes[roleCode] || []) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
            SELECT ?, id FROM permissions WHERE code = ?`,
      args: [roleId, permissionCode],
    });
  }
}

export async function seedDefaultRolesAndPermissions() {
  // 初始化默认角色和权限
  const roleCount = await db.execute(`SELECT COUNT(*) as count FROM roles`);
  const rolesExist = roleCount.rows.length > 0 && Number(roleCount.rows[0].count) > 0;

  if (!rolesExist) {
    // 插入默认角色
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['admin', '管理员', '拥有所有权限', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['director', '管理层', '管理级权限', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['member', '普通人员', '基础权限', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['editor', '通用编辑', '通用内容生产角色', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['copywriter', '文案', '内容生产-文案角色', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['post_production', '后期', '内容生产-后期角色', 1] });
    await db.execute({ sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`, args: ['camera', '摄像', '内容生产-摄像角色', 1] });

    // 插入权限定义
    const permissions = [
      // 选题模块
      ['topic:create', '创建选题', 'topic'],
      ['topic:view', '查看选题', 'topic'],
      ['topic:update', '编辑选题', 'topic'],
      ['topic:delete', '删除选题', 'topic'],
      ['topic:audit', '审核选题', 'topic'],
      ['topic:status', '变更选题状态', 'topic'],
      // 工作流模块
      ['production:view', '查看创作记录', 'production'],
      ['production:update', '更新创作记录', 'production'],
      ['workflow:shooting', '管理拍摄阶段', 'workflow'],
      ['workflow:publishing', '管理发布阶段', 'workflow'],
      ['workflow:comment', '评论', 'workflow'],
      // 用户模块
      ['user:view', '查看用户', 'user'],
      ['user:create', '创建用户', 'user'],
      ['user:update', '编辑用户', 'user'],
      ['user:delete', '删除用户', 'user'],
      ['user:logs', '查看操作日志', 'user'],
      // 数据模块
      ['analytics:view', '查看数据分析', 'analytics'],
      ['analytics:create', '创建分析数据', 'analytics'],
      ['export:data', '导出数据', 'export'],
      ['production:delete', '删除创作记录', 'production'],
      ['comment:delete', '删除流程评论', 'workflow'],
      ['inspiration:delete', '删除灵感', 'inspiration'],
      ['inspiration:promote', '灵感转选题', 'inspiration'],
      // 系统模块
      ['system:backup', '系统备份', 'system'],
      ['system:announcement', '管理公告', 'system'],
      ['system:template', '管理模板', 'system'],
      ['system:achievement', '管理成就', 'system'],
      ['system:douyin', '管理抖音数据', 'system'],
      ['douyin:view', '查看抖音运营数据', 'douyin'],
      ['douyin:account', '管理抖音授权账号', 'douyin'],
      ['douyin:sync', '同步抖音开放平台数据', 'douyin'],
      ['douyin:report', '生成抖音运营报告', 'douyin'],
      ['report:view', '查看日报', 'report'],
      ['report:create', '提交日报', 'report'],
      ['report:manage', '管理日报', 'report'],
      ['creator:data:view', '查看授权创作者数据', 'creator'],
      ['creator:data:manage', '管理创作者数据与授权范围', 'creator'],
      ['creator:report:view', '查看创作者分析报告', 'creator'],
      ['creator:report:manage', '生成创作者分析报告', 'creator'],
      ['system:role', '管理角色', 'system'],
      ['system:permission', '管理权限', 'system'],
      ['system:settings', '管理系统设置', 'system'],
    ];

    for (const [code, name, module] of permissions) {
      await db.execute({ sql: `INSERT INTO permissions (code, name, module) VALUES (?, ?, ?)`, args: [code, name, module] });
    }

    // 新库的默认角色只在首次建库时授权。
    for (const roleCode of ['admin', 'director', ...Object.keys(defaultRolePermissionCodes)]) {
      const role = await db.execute({ sql: `SELECT id FROM roles WHERE code = ?`, args: [roleCode] });
      if (role.rows[0]) await seedDefaultRolePermissions(roleCode, Number(role.rows[0].id));
    }

    // 为现有用户分配角色映射
    const users = await db.execute(`SELECT id, role FROM users`);
    for (const user of users.rows) {
      const role = await db.execute({ sql: `SELECT id FROM roles WHERE code = ?`, args: [user.role] });
      if (role.rows.length > 0) {
        await db.execute({ sql: `INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)`, args: [user.id, role.rows[0].id] });
      }
    }
  }

  // Keep the permission catalog complete on legacy databases. Catalog rows are
  // safe to add repeatedly; role bindings are only seeded for a newly-created role.
  const compatibilityPermissions: Array<[string, string, string]> = [
    ['report:view', '查看日报', 'report'], ['report:create', '提交日报', 'report'], ['report:manage', '管理日报', 'report'],
    ['creator:data:view', '查看授权创作者数据', 'creator'],
    ['creator:data:manage', '管理创作者数据与授权范围', 'creator'],
    ['creator:report:view', '查看创作者分析报告', 'creator'],
    ['creator:report:manage', '生成创作者分析报告', 'creator'],
    ['douyin:view', '查看抖音运营数据', 'douyin'], ['douyin:account', '管理抖音授权账号', 'douyin'],
    ['douyin:sync', '同步抖音开放平台数据', 'douyin'], ['douyin:report', '生成抖音运营报告', 'douyin'],
  ];
  for (const [code, name, module] of compatibilityPermissions) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`,
      args: [code, name, module],
    });
  }

  // 兼容已有数据库：补齐内容生产角色及名称，避免人员管理角色下拉缺项。
  const requiredRoles: Array<[string, string, string]> = [
    ['admin', '管理员', '拥有所有权限'],
    ['director', '管理层', '管理级权限'],
    ['editor', '通用编辑', '通用内容生产角色'],
    ['copywriter', '文案', '内容生产-文案角色'],
    ['post_production', '后期', '内容生产-后期角色'],
    ['camera', '摄像', '内容生产-摄像角色'],
    ['member', '普通人员', '基础权限'],
  ];

  for (const [code, name, description] of requiredRoles) {
    const inserted = await db.execute({
      sql: `INSERT OR IGNORE INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 1)`,
      args: [code, name, description],
    });
    await db.execute({
      sql: `UPDATE roles SET name = ?, description = ?, is_system = 1 WHERE code = ?`,
      args: [name, description, code],
    });
    if (Number(inserted.rowsAffected) > 0) {
      const role = await db.execute({ sql: `SELECT id FROM roles WHERE code = ?`, args: [code] });
      if (role.rows[0]) await seedDefaultRolePermissions(code, Number(role.rows[0].id));
    }
  }

}

export async function seedDefaultWorkflowTemplate() {
  // 初始化默认审批流模板
  const templateCount = await db.execute(`SELECT COUNT(*) as count FROM workflow_templates`);
  const templatesExist = templateCount.rows.length > 0 && Number(templateCount.rows[0].count) > 0;

  if (!templatesExist) {
    // 创建默认审批流模板
    const templateResult = await db.execute({
      sql: `INSERT INTO workflow_templates (name, description, is_default) VALUES (?, ?, ?)`,
      args: ['标准选题流程', '选题从提交到完成的标准审批流程', 1]
    });
    const templateId = Number(templateResult.lastInsertRowid);

    // 创建默认审批节点
    const defaultNodes = [
      { name: '内容审核', order: 1, from: 'pending', to: 'approved', type: 'role', value: 'director' },
      { name: '创作阶段', order: 2, from: 'approved', to: 'production', type: 'role', value: 'member' },
      { name: '拍摄阶段', order: 3, from: 'production', to: 'shooting', type: 'role', value: 'director' },
      { name: '发布阶段', order: 4, from: 'shooting', to: 'publishing', type: 'role', value: 'director' },
      { name: '完成确认', order: 5, from: 'publishing', to: 'completed', type: 'role', value: 'director' },
    ];

    for (const node of defaultNodes) {
      await db.execute({
        sql: `INSERT INTO workflow_nodes (template_id, name, node_order, status_from, status_to, approver_type, approver_value) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [templateId, node.name, node.order, node.from, node.to, node.type, node.value]
      });
    }
  }


}

export async function seedBootstrapUsers() {
  // 初始化默认用户
  const adminResult = await db.execute(`SELECT COUNT(*) as count FROM users WHERE username = 'admin'`);
  const adminExists = adminResult.rows.length > 0 && Number(adminResult.rows[0].count) > 0;

  if (!adminExists) {
    const bootstrapPlan = createBootstrapUserPlan();
    if (bootstrapPlan.mode === 'production-skipped') {
      apiLogger.warn({
        module: 'database',
        operation: 'default_users.bootstrap_skipped',
        reason: 'production_bootstrap_disabled',
      }, 'api.database.default_users_bootstrap_skipped');
    } else {
      const bcrypt = await import('bcrypt');
      for (const user of bootstrapPlan.users) {
        const hashedPassword = await bcrypt.hash(user.password, 10);
        await db.execute({
          sql: `INSERT INTO users (username, password, email, role, name, enabled, force_change_password) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [user.username, hashedPassword, user.email, user.role, user.name, 1, 1],
        });
      }
      if (bootstrapPlan.mode === 'production' || process.stdout.isTTY) {
        for (const user of bootstrapPlan.users) {
          apiLogger.warn({
            module: 'database',
            operation: 'default_users.bootstrap_credentials',
            username: user.username,
            // This one-time field is intentionally distinct from normal
            // password fields, which the logger redacts. It is emitted only
            // after a newly generated bootstrap account is inserted.
            bootstrapCredential: user.password,
          }, 'api.database.default_user_bootstrap_credential');
        }
      }
    }
  }
  // Default users are created after the original role backfill. Reconcile only
  // those bootstrap accounts when no explicit RBAC assignment exists.
  await db.execute(`
    INSERT OR IGNORE INTO user_roles (user_id, role_id)
    SELECT u.id, r.id FROM users u JOIN roles r ON r.code = u.role
    WHERE u.username IN ('admin', 'director', 'member1', 'member2')
      AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)
  `);
}
