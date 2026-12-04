import { db } from '../connection.js';
import { ensureWorkflowContentSchemaColumns, backfillMissingTopicSubmissionTimes } from '../workflow-content-schema.js';
import { migrateHtmlToMarkdown } from './data-migrations.js';
import { seedDefaultRolesAndPermissions, seedDefaultWorkflowTemplate, seedBootstrapUsers } from '../seed.js';

export async function initializeAccessWorkflowSchema() {
  // === 权限系统表 ===

  // 角色表
  await db.execute(`CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    is_system BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 权限表
  await db.execute(`CREATE TABLE IF NOT EXISTS permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    module TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 角色-权限映射表
  await db.execute(`CREATE TABLE IF NOT EXISTS role_permissions (
    role_id INTEGER NOT NULL,
    permission_id INTEGER NOT NULL,
    PRIMARY KEY (role_id, permission_id),
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
  )`);

  // 用户-角色映射表（支持多角色）
  await db.execute(`CREATE TABLE IF NOT EXISTS user_roles (
    user_id INTEGER NOT NULL,
    role_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, role_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
  )`);

  await seedDefaultRolesAndPermissions();

  // === 审批流自定义表 ===

  // 审批流模板表
  await db.execute(`CREATE TABLE IF NOT EXISTS workflow_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    is_default BOOLEAN DEFAULT 0,
    creator_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 审批节点表
  await db.execute(`CREATE TABLE IF NOT EXISTS workflow_nodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    node_order INTEGER NOT NULL,
    status_from TEXT NOT NULL,
    status_to TEXT NOT NULL,
    approver_type TEXT DEFAULT 'role',
    approver_value TEXT,
    is_required BOOLEAN DEFAULT 1,
    FOREIGN KEY (template_id) REFERENCES workflow_templates(id) ON DELETE CASCADE
  )`);

  // 审批记录表
  await db.execute(`CREATE TABLE IF NOT EXISTS approval_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER NOT NULL,
    node_id INTEGER NOT NULL,
    approver_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    comment TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS workflow_shadow_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER,
    node_id INTEGER,
    from_state TEXT,
    to_state TEXT,
    user_id INTEGER,
    action TEXT,
    reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Add legacy topic/workflow/editor columns by schema inspection. Schema and
  // ALTER errors remain fatal instead of being mistaken for duplicate columns.
  await ensureWorkflowContentSchemaColumns(db);
  // The tables and submitted_at column are now guaranteed to exist; preserve
  // the historical created_at fallback and let unexpected backfill errors surface.
  await backfillMissingTopicSubmissionTimes(db);

  // 数据回填：将现有 HTML content 转为 markdown
  await migrateHtmlToMarkdown();

  await seedDefaultWorkflowTemplate();

  // === 通知增强表 ===

  // 通知偏好表
  await db.execute(`CREATE TABLE IF NOT EXISTS notification_preferences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    channel TEXT NOT NULL,
    event_type TEXT NOT NULL,
    enabled BOOLEAN DEFAULT 1,
    config TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, channel, event_type)
  )`);

  await seedBootstrapUsers();

}
