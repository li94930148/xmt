import { db } from '../connection.js';
import { ensureSocialVideoSchemaColumns } from '../social-videos-schema.js';
import { ensureSocialMetadataSchemaColumns } from '../social-metadata-schema.js';
import { ensureLegacySchemaColumns } from '../legacy-schema-columns.js';

export async function initializeSocialSchema() {
  await db.execute(`CREATE TABLE IF NOT EXISTS social_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    external_account_id TEXT,
    account_name TEXT NOT NULL,
    display_name TEXT,
    profile_url TEXT,
    avatar_url TEXT,
    owner_id INTEGER,
    active BOOLEAN DEFAULT 1,
    fetch_strategy TEXT DEFAULT 'manual',
    cookie_ref TEXT,
    credential_ref TEXT,
    remark TEXT,
    last_fetched_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(platform, external_account_id)
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    snapshot_date TEXT NOT NULL,
    followers INTEGER,
    following_count INTEGER,
    likes_total INTEGER,
    video_count INTEGER,
    works_count INTEGER,
    engagement_est REAL,
    source_method TEXT,
    source_project TEXT,
    raw_json TEXT,
    fetched_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, snapshot_date),
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    snapshot_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    internal_video_key TEXT,
    external_video_id TEXT,
    title TEXT,
    video_url TEXT,
    cover_url TEXT,
    publish_time DATETIME,
    likes INTEGER,
    comments INTEGER,
    shares INTEGER,
    collects INTEGER,
    views INTEGER,
    duration INTEGER,
    status TEXT,
    visibility TEXT,
    raw_json TEXT,
    source_type TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(platform, external_video_id, snapshot_id),
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE,
    FOREIGN KEY (snapshot_id) REFERENCES social_snapshots(id) ON DELETE CASCADE
  )`);

  await ensureSocialVideoSchemaColumns(db);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_ingestion_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    platform TEXT NOT NULL,
    strategy TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    retry_count INTEGER DEFAULT 0,
    last_error TEXT,
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE SET NULL
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS social_scheduled_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    schedule_type TEXT NOT NULL DEFAULT 'daily',
    enabled BOOLEAN NOT NULL DEFAULT 1,
    last_run_at DATETIME,
    next_run_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, schedule_type),
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS social_ingestion_health (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL UNIQUE,
    last_success_at DATETIME,
    last_failed_at DATETIME,
    success_rate REAL NOT NULL DEFAULT 0,
    total_jobs INTEGER NOT NULL DEFAULT 0,
    success_jobs INTEGER NOT NULL DEFAULT 0,
    failed_jobs INTEGER NOT NULL DEFAULT 0,
    last_failure_type TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_metric_rollups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope_date TEXT NOT NULL,
    platform TEXT NOT NULL,
    metric_key TEXT NOT NULL,
    metric_name TEXT NOT NULL,
    metric_value REAL NOT NULL DEFAULT 0,
    dimension_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    account_id INTEGER NOT NULL,
    credential_type TEXT NOT NULL,
    credential_ref TEXT NOT NULL UNIQUE,
    encrypted_payload TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    expires_at DATETIME,
    last_verified_at DATETIME,
    last_failed_at DATETIME,
    last_error TEXT,
    last_check_time DATETIME,
    last_success_time DATETIME,
    last_failure_time DATETIME,
    failure_reason TEXT,
    expire_detected_at DATETIME,
    created_by INTEGER,
    updated_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);
  // Credential health is metadata only. Authentication material is deliberately not
  // written here; browser sessions remain in the operator-controlled browser profile.
  await ensureSocialMetadataSchemaColumns(db);

  await db.execute(`CREATE TABLE IF NOT EXISTS social_login_sessions (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting_scan',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expired_at DATETIME NOT NULL,
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS social_account_metric_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, metric_name TEXT NOT NULL,
    metric_value REAL, snapshot_date TEXT NOT NULL, source TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, metric_name, snapshot_date), FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS video_performance_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    play_score REAL NOT NULL DEFAULT 0,
    interaction_score REAL NOT NULL DEFAULT 0,
    hot_score REAL NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await ensureLegacySchemaColumns(db, 'video_performance_scores');
  await db.execute(`CREATE TABLE IF NOT EXISTS video_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    tag TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, tag),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS video_metric_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    shares INTEGER NOT NULL DEFAULT 0,
    collects INTEGER NOT NULL DEFAULT 0,
    interaction_rate REAL NOT NULL DEFAULT 0,
    snapshot_date DATE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, snapshot_date),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS video_identity_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    account_id INTEGER NOT NULL,
    source_type TEXT NOT NULL,
    source_video_id TEXT NOT NULL,
    social_video_id INTEGER NOT NULL,
    confidence TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(platform, account_id, source_type, source_video_id),
    FOREIGN KEY (social_video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS video_identity_mapping_diagnostics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_id_type TEXT NOT NULL,
    matched_field TEXT NOT NULL,
    matched_count INTEGER NOT NULL DEFAULT 0,
    unmatched_count INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await ensureLegacySchemaColumns(db, 'video_metric_snapshots');
  await db.execute(`CREATE TABLE IF NOT EXISTS video_insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'system',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, type, source),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS video_content_features (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    feature_type TEXT NOT NULL,
    feature_value TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'system',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, feature_type, feature_value),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS social_review_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    report_type TEXT NOT NULL,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    summary_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, report_type, period_start, period_end),
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);
  await ensureLegacySchemaColumns(db, 'social_review_reports');
  await db.execute(`UPDATE social_review_reports SET report_json = summary_json WHERE report_json IS NULL`);
  await db.execute(`CREATE TABLE IF NOT EXISTS social_operation_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'system',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, type, title, content),
    FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS content_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS video_category_relations (
    video_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (video_id, category_id),
    FOREIGN KEY (video_id) REFERENCES social_videos(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES content_categories(id) ON DELETE CASCADE
  )`);


}
