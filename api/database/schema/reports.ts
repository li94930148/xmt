import { db } from '../connection.js';
import { ensureLegacySchemaColumns } from '../legacy-schema-columns.js';

export async function initializeReportingSchema() {
  // 历史遗留的剪辑/编辑表，需保留以兼容现有数据
  await db.execute(`CREATE TABLE IF NOT EXISTS editing (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER,
    version TEXT,
    status TEXT DEFAULT 'pending',
    file_path TEXT,
    feedback TEXT,
    operator_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // === 日报系统 MVP 表 ===
  await db.execute(`CREATE TABLE IF NOT EXISTS daily_report_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    sections_json TEXT NOT NULL,
    is_default BOOLEAN DEFAULT 0,
    active BOOLEAN DEFAULT 1,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`);
  await ensureLegacySchemaColumns(db, 'daily_report_templates');

  await db.execute(`CREATE TABLE IF NOT EXISTS daily_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    report_date TEXT NOT NULL,
    team_id INTEGER,
    template_id INTEGER,
    status TEXT NOT NULL DEFAULT 'draft',
    content TEXT,
    summary TEXT,
    tomorrow_plan TEXT,
    receiver_ids TEXT,
    cc_user_ids TEXT,
    manual_summary_md TEXT,
    auto_summary_json TEXT,
    risk_level TEXT DEFAULT 'normal',
    version INTEGER NOT NULL DEFAULT 1,
    submitted_at DATETIME,
    reviewed_at DATETIME,
    reviewed_by INTEGER,
    review_comment TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, report_date),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (template_id) REFERENCES daily_report_templates(id),
    FOREIGN KEY (reviewed_by) REFERENCES users(id)
  )`);
  await ensureLegacySchemaColumns(db, 'daily_reports');

  await db.execute(`CREATE TABLE IF NOT EXISTS daily_report_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL,
    section_key TEXT NOT NULL,
    title TEXT,
    content_md TEXT,
    source_type TEXT,
    source_id INTEGER,
    sort_order INTEGER DEFAULT 0,
    meta_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (report_id) REFERENCES daily_reports(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS daily_report_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscriber_id INTEGER NOT NULL,
    target_user_id INTEGER,
    team_id INTEGER,
    active BOOLEAN DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (subscriber_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(subscriber_id, target_user_id, team_id)
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS daily_report_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER,
    user_id INTEGER,
    action TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT,
    comment TEXT,
    payload_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (report_id) REFERENCES daily_reports(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);

  // === 数据复盘系统 MVP 表 ===
  await db.execute(`CREATE TABLE IF NOT EXISTS retro_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'custom',
    description TEXT,
    schema_json TEXT,
    metric_bindings_json TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS retrospectives (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER,
    title TEXT NOT NULL,
    scope_type TEXT NOT NULL DEFAULT 'custom',
    scope_id INTEGER,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    summary_md TEXT,
    owner_id INTEGER,
    published_at DATETIME,
    archived_at DATETIME,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    version INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (template_id) REFERENCES retro_templates(id),
    FOREIGN KEY (owner_id) REFERENCES users(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS retro_metric_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    retro_id INTEGER NOT NULL,
    metric_key TEXT NOT NULL,
    metric_name TEXT NOT NULL,
    value_num REAL,
    value_text TEXT,
    compare_value_num REAL,
    dimension_json TEXT,
    source_ref_json TEXT,
    captured_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (retro_id) REFERENCES retrospectives(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS retro_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    retro_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description_md TEXT,
    owner_id INTEGER,
    due_date TEXT,
    status TEXT NOT NULL DEFAULT 'todo',
    result_md TEXT,
    closed_at DATETIME,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (retro_id) REFERENCES retrospectives(id) ON DELETE CASCADE,
    FOREIGN KEY (owner_id) REFERENCES users(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS retro_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    retro_id INTEGER,
    actor_id INTEGER,
    action TEXT NOT NULL,
    before_status TEXT,
    after_status TEXT,
    comment TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (retro_id) REFERENCES retrospectives(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id)
  )`);


}
