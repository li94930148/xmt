import { db } from '../connection.js';
import { ensureAchievementSchemaColumns } from '../achievement-schema.js';
import { renameLegacyDouyinVideosTable } from '../douyin-videos-schema.js';
import { ensureDouyinSchemaColumns } from '../douyin-schema-columns.js';
import { ensureLegacySchemaColumns } from '../legacy-schema-columns.js';

export async function initializeContentSchema() {
  // === 新增表 ===

  // 灵感池
  await db.execute(`CREATE TABLE IF NOT EXISTS inspirations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT DEFAULT 'general',
    creator_id INTEGER,
    votes INTEGER DEFAULT 0,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 灵感投票记录
  await db.execute(`CREATE TABLE IF NOT EXISTS inspiration_votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspiration_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(inspiration_id, user_id)
  )`);

  // 灵感评论
  await db.execute(`CREATE TABLE IF NOT EXISTS inspiration_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspiration_id INTEGER NOT NULL,
    creator_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 选题模板
  await db.execute(`CREATE TABLE IF NOT EXISTS topic_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    platform TEXT,
    description TEXT,
    template_data TEXT,
    creator_id INTEGER,
    is_default BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 成就/徽章
  await db.execute(`CREATE TABLE IF NOT EXISTS achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    icon TEXT,
    condition_type TEXT,
    condition_value INTEGER DEFAULT 0,
    points INTEGER DEFAULT 10,
    category TEXT DEFAULT 'milestone',
    rarity TEXT DEFAULT 'common',
    sort_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS user_achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    achievement_id INTEGER NOT NULL,
    earned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, achievement_id)
  )`);

  // 只为旧表补齐缺失字段；schema 查询或 ALTER 失败必须阻断初始化。
  await ensureAchievementSchemaColumns(db);

  // 公告/便签
  await db.execute(`CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content TEXT NOT NULL,
    type TEXT DEFAULT 'note',
    pinned BOOLEAN DEFAULT 0,
    creator_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // 番茄钟记录
  await db.execute(`CREATE TABLE IF NOT EXISTS pomodoro_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    duration INTEGER DEFAULT 25,
    topic_id INTEGER,
    completed BOOLEAN DEFAULT 0,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME
  )`);

  // 排期日历事件
  await db.execute(`CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    event_date DATETIME NOT NULL,
    event_type TEXT DEFAULT 'other',
    topic_id INTEGER,
    creator_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Deprecated legacy crawl tables. They are retained during the OpenAPI migration.
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    profile_url TEXT NOT NULL,
    douyin_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    username TEXT,
    followers INTEGER DEFAULT 0,
    likes INTEGER DEFAULT 0,
    following_count INTEGER DEFAULT 0,
    ip_location TEXT,
    bio TEXT,
    video_count INTEGER DEFAULT 0,
    raw_data TEXT,
    scraped_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE
  )`);

  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL,
    title TEXT,
    likes INTEGER DEFAULT 0,
    comments INTEGER DEFAULT 0,
    shares INTEGER DEFAULT 0,
    is_pinned BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (snapshot_id) REFERENCES douyin_snapshots(id) ON DELETE CASCADE
  )`);

  // OpenAPI data model. Existing douyin_accounts is extended in-place so historical
  // crawl records remain recoverable; legacy columns are documented as deprecated.
  await ensureLegacySchemaColumns(db, 'douyin_accounts');

  // The prior douyin_videos requires snapshot_id and is a crawl-only contract.
  // Rename, do not drop, then create the OpenAPI-owned video table.
  await renameLegacyDouyinVideosTable(db);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    title TEXT,
    cover TEXT,
    share_url TEXT,
    publish_time DATETIME,
    play_count INTEGER DEFAULT 0,
    like_count INTEGER DEFAULT 0,
    comment_count INTEGER DEFAULT 0,
    share_count INTEGER DEFAULT 0,
    collect_count INTEGER DEFAULT 0,
    sync_time DATETIME NOT NULL,
    raw_data TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, item_id),
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    last_refresh_time DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_sync_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    sync_type TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE SET NULL
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_webhook_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT UNIQUE,
    event_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME,
    status TEXT NOT NULL DEFAULT 'received'
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_video_statistics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id INTEGER NOT NULL,
    play_count INTEGER DEFAULT 0,
    like_count INTEGER DEFAULT 0,
    comment_count INTEGER DEFAULT 0,
    share_count INTEGER DEFAULT 0,
    collect_count INTEGER DEFAULT 0,
    snapshot_date DATE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, snapshot_date),
    FOREIGN KEY (video_id) REFERENCES douyin_videos(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_account_statistics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    fans_count INTEGER DEFAULT 0,
    following_count INTEGER DEFAULT 0,
    video_count INTEGER DEFAULT 0,
    play_count INTEGER DEFAULT 0,
    new_fans INTEGER DEFAULT 0,
    new_like_count INTEGER DEFAULT 0,
    new_comment_count INTEGER DEFAULT 0,
    profile_view_count INTEGER DEFAULT 0,
    raw_data_json TEXT,
    douyin_data_source TEXT NOT NULL DEFAULT 'oauth',
    snapshot_date DATE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, snapshot_date),
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE
  )`);
  // Old installations may lack these columns. Only missing fields are added;
  // schema and ALTER failures must stop initialization instead of being hidden.
  await ensureDouyinSchemaColumns(db);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_fans_source_statistics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    snapshot_date DATE NOT NULL,
    source_type TEXT NOT NULL,
    count INTEGER DEFAULT 0,
    raw_data_json TEXT,
    douyin_data_source TEXT NOT NULL DEFAULT 'oauth',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id, snapshot_date, source_type, douyin_data_source),
    FOREIGN KEY (account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    account_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    encryption_key_hash TEXT NOT NULL,
    last_active_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, platform, device_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  await ensureLegacySchemaColumns(db, 'creator_agents');
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_agent_binding_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL DEFAULT 'douyin',account_id TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,expires_at DATETIME NOT NULL,used_at DATETIME,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_creator_agent_binding_expiry ON creator_agent_binding_codes(expires_at,used_at)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_agent_nonces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL,
    nonce TEXT NOT NULL,
    request_time DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(agent_id, nonce),
    FOREIGN KEY (agent_id) REFERENCES creator_agents(id) ON DELETE CASCADE
  )`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_creator_agent_nonces_created ON creator_agent_nonces(created_at)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_data_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    account_id TEXT NOT NULL,
    snapshot_time DATETIME NOT NULL,
    data_json TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'local_agent',
    agent_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (agent_id) REFERENCES creator_agents(id) ON DELETE SET NULL
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_center_data (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL,account_id TEXT NOT NULL,snapshot_time DATETIME NOT NULL,account_json TEXT NOT NULL,source TEXT NOT NULL,agent_id INTEGER,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_work_data (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL,account_id TEXT NOT NULL,item_id TEXT NOT NULL,snapshot_time DATETIME NOT NULL,work_json TEXT NOT NULL,detail_json TEXT,source TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_dashboard_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL,account_id TEXT NOT NULL,snapshot_time DATETIME NOT NULL,dashboard_json TEXT NOT NULL,content_analysis_json TEXT,source TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_fans_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL,account_id TEXT NOT NULL,snapshot_time DATETIME NOT NULL,fans_json TEXT NOT NULL,source TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  const creatorFansColumns = new Set((await db.execute(`PRAGMA table_info(creator_fans_snapshots)`)).rows.map(row => String(row.name)));
  for (const [column, definition] of [
    ['user_id', 'INTEGER'], ['platform', `TEXT DEFAULT 'douyin'`], ['account_id', 'TEXT'], ['snapshot_time', 'DATETIME'],
    ['fans_count', 'INTEGER DEFAULT 0'], ['fans_json', 'TEXT'], ['raw_json', 'TEXT'], ['source', `TEXT DEFAULT 'local_creator_center'`], ['created_at', 'DATETIME'],
  ] as const) {
    if (!creatorFansColumns.has(column)) await db.execute(`ALTER TABLE creator_fans_snapshots ADD COLUMN ${column} ${definition}`);
  }
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_creator_work_history ON creator_work_data(user_id,account_id,item_id,snapshot_time)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_creator_dashboard_history ON creator_dashboard_snapshots(user_id,account_id,snapshot_time)`);

  // v2.9.0 platform-neutral Creator Data Center. Keep this runtime schema in
  // sync with docs/migrations/v2.9.0.sql for fresh and existing installations.
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_platform_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,platform TEXT NOT NULL,platform_uid TEXT NOT NULL,nickname TEXT,avatar TEXT,account_name TEXT,status TEXT NOT NULL DEFAULT 'active',created_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,platform,platform_uid),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_content_items (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,platform TEXT NOT NULL,platform_item_id TEXT NOT NULL,title TEXT,cover_url TEXT,publish_time DATETIME,duration REAL,status TEXT,raw_json TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE(account_id,platform,platform_item_id),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_cover_assets (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,platform_item_id TEXT NOT NULL,mime_type TEXT NOT NULL,sha256 TEXT NOT NULL,size_bytes INTEGER NOT NULL,bytes BLOB NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE(account_id,platform_item_id),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_content_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT,content_id INTEGER NOT NULL,snapshot_time DATETIME NOT NULL,play_count INTEGER DEFAULT 0,like_count INTEGER DEFAULT 0,comment_count INTEGER DEFAULT 0,share_count INTEGER DEFAULT 0,favorite_count INTEGER DEFAULT 0,play_duration REAL,completion_rate REAL,cover_click_rate REAL,raw_json TEXT NOT NULL,UNIQUE(content_id,snapshot_time),FOREIGN KEY(content_id) REFERENCES creator_content_items(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_content_trends (id INTEGER PRIMARY KEY AUTOINCREMENT,content_id INTEGER NOT NULL,metric_name TEXT NOT NULL,metric_value REAL NOT NULL,record_time DATETIME NOT NULL,UNIQUE(content_id,metric_name,record_time),FOREIGN KEY(content_id) REFERENCES creator_content_items(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_account_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,snapshot_time DATETIME NOT NULL,fans_count INTEGER DEFAULT 0,play_count INTEGER DEFAULT 0,interaction_count INTEGER DEFAULT 0,profile_visit_count INTEGER DEFAULT 0,growth_json TEXT NOT NULL,raw_json TEXT NOT NULL,UNIQUE(account_id,snapshot_time),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_fans_portraits (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,snapshot_time DATETIME NOT NULL,gender_json TEXT NOT NULL,age_json TEXT NOT NULL,city_json TEXT NOT NULL,province_json TEXT NOT NULL,interest_json TEXT NOT NULL,active_time_json TEXT NOT NULL,raw_json TEXT NOT NULL,UNIQUE(account_id,snapshot_time),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_api_raw_records (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,agent_id INTEGER,platform TEXT NOT NULL,page_type TEXT NOT NULL,api_url TEXT NOT NULL,method TEXT NOT NULL,response_json TEXT NOT NULL,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,platform,page_type,api_url,method,created_at),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(agent_id) REFERENCES creator_agents(id) ON DELETE SET NULL)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_sync_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT,agent_id INTEGER,task_id TEXT NOT NULL,start_time DATETIME NOT NULL,end_time DATETIME,platform TEXT NOT NULL,account TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','success','partial_success','failed')),success_count INTEGER DEFAULT 0,failed_count INTEGER DEFAULT 0,error_message TEXT,module_status_json TEXT NOT NULL DEFAULT '{}',UNIQUE(agent_id,task_id),FOREIGN KEY(agent_id) REFERENCES creator_agents(id) ON DELETE SET NULL)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_insights (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,analysis_type TEXT NOT NULL CHECK(analysis_type IN ('daily','weekly','monthly','content')),content TEXT NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_page_schema (id INTEGER PRIMARY KEY AUTOINCREMENT,page TEXT NOT NULL,tab TEXT NOT NULL,api TEXT NOT NULL,fields TEXT NOT NULL,updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE(page,tab,api))`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_account_access (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,user_id INTEGER NOT NULL,access_level TEXT NOT NULL DEFAULT 'view' CHECK(access_level IN ('view','manage')),created_at DATETIME DEFAULT CURRENT_TIMESTAMP,UNIQUE(account_id,user_id),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE,FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_work_analysis (id INTEGER PRIMARY KEY AUTOINCREMENT,work_id INTEGER NOT NULL,score REAL NOT NULL DEFAULT 0,level TEXT NOT NULL CHECK(level IN ('viral','excellent','normal','low')),analysis_json TEXT NOT NULL DEFAULT '{}',created_at DATETIME DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(work_id) REFERENCES creator_content_items(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_trend_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,period TEXT NOT NULL CHECK(period IN ('7d','30d','90d')),metric TEXT NOT NULL CHECK(metric IN ('plays','fans','interactions','publishes')),value REAL NOT NULL DEFAULT 0,snapshot_time DATETIME NOT NULL,UNIQUE(account_id,period,metric,snapshot_time),FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS creator_reports (id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,type TEXT NOT NULL CHECK(type IN ('daily','weekly','monthly')),content_json TEXT NOT NULL DEFAULT '{}',created_at DATETIME DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(account_id) REFERENCES creator_platform_accounts(id) ON DELETE CASCADE)`);
  await ensureLegacySchemaColumns(db, 'douyin_sync_logs');
  await db.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_douyin_accounts_uid ON douyin_accounts(douyin_uid)`);
  await db.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_douyin_accounts_creator_scope ON douyin_accounts(creator_account_id)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_works (
    id INTEGER PRIMARY KEY AUTOINCREMENT,content_id INTEGER,account_id INTEGER NOT NULL,aweme_id TEXT NOT NULL,title TEXT NOT NULL,cover_url TEXT,publish_time DATETIME,
    play_count INTEGER NOT NULL DEFAULT 0,like_count INTEGER NOT NULL DEFAULT 0,comment_count INTEGER NOT NULL DEFAULT 0,share_count INTEGER NOT NULL DEFAULT 0,collect_count INTEGER NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,completion_rate REAL NOT NULL DEFAULT 0,interaction_rate REAL NOT NULL DEFAULT 0,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id,aweme_id),FOREIGN KEY(content_id) REFERENCES creator_content_items(id) ON DELETE SET NULL,FOREIGN KEY(account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE)`);
  await ensureLegacySchemaColumns(db, 'douyin_works');
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_daily_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,snapshot_date DATE NOT NULL,fans_count INTEGER NOT NULL DEFAULT 0,works_count INTEGER NOT NULL DEFAULT 0,
    play_count INTEGER NOT NULL DEFAULT 0,like_count INTEGER NOT NULL DEFAULT 0,comment_count INTEGER NOT NULL DEFAULT 0,share_count INTEGER NOT NULL DEFAULT 0,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(account_id,snapshot_date),FOREIGN KEY(account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE)`);
  await ensureLegacySchemaColumns(db, 'douyin_daily_snapshots');
  await db.execute(`UPDATE douyin_accounts SET fans_count_available=1 WHERE fans_count>0 AND fans_count_available=0`);
  await db.execute(`UPDATE douyin_daily_snapshots SET fans_count_available=1 WHERE fans_count>0 AND fans_count_available=0`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_work_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_id INTEGER NOT NULL,snapshot_time DATETIME NOT NULL,play_count INTEGER NOT NULL DEFAULT 0,like_count INTEGER NOT NULL DEFAULT 0,comment_count INTEGER NOT NULL DEFAULT 0,
    share_count INTEGER NOT NULL DEFAULT 0,collect_count INTEGER NOT NULL DEFAULT 0,completion_rate REAL NOT NULL DEFAULT 0,interaction_rate REAL NOT NULL DEFAULT 0,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(work_id,snapshot_time),FOREIGN KEY(work_id) REFERENCES douyin_works(id) ON DELETE CASCADE)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS douyin_analysis_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,work_id INTEGER,analysis_type TEXT NOT NULL DEFAULT 'work_review',viral_tag TEXT,content_category TEXT,content_json TEXT NOT NULL DEFAULT '{}',
    ai_analysis_json TEXT NOT NULL DEFAULT '{}',snapshot_time DATETIME NOT NULL,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(work_id,analysis_type,snapshot_time),FOREIGN KEY(account_id) REFERENCES douyin_accounts(id) ON DELETE CASCADE,FOREIGN KEY(work_id) REFERENCES douyin_works(id) ON DELETE CASCADE)`);
  for (const statement of [
    `CREATE INDEX IF NOT EXISTS idx_douyin_works_account_publish ON douyin_works(account_id,publish_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_douyin_works_account_play ON douyin_works(account_id,play_count DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_douyin_daily_account_date ON douyin_daily_snapshots(account_id,snapshot_date DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_douyin_work_snapshots_time ON douyin_work_snapshots(work_id,snapshot_time ASC)`,
    `CREATE INDEX IF NOT EXISTS idx_douyin_analysis_work_time ON douyin_analysis_records(work_id,snapshot_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_douyin_sync_logs_account_time ON douyin_sync_logs(account_id,sync_time DESC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_douyin_sync_logs_snapshot ON douyin_sync_logs(account_id,snapshot_id) WHERE snapshot_id IS NOT NULL`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_douyin_works_content ON douyin_works(content_id) WHERE content_id IS NOT NULL`,
  ]) await db.execute(statement);
  await ensureLegacySchemaColumns(db, 'creator_api_raw_records');
  for (const sql of [
    `CREATE INDEX IF NOT EXISTS idx_creator_accounts_owner ON creator_platform_accounts(user_id,platform)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_items_account_publish ON creator_content_items(account_id,publish_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_metrics_content_time ON creator_content_metrics(content_id,snapshot_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_trends_content_metric_time ON creator_content_trends(content_id,metric_name,record_time)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_account_metrics_time ON creator_account_metrics(account_id,snapshot_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_fans_portraits_time ON creator_fans_portraits(account_id,snapshot_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_raw_records_api ON creator_api_raw_records(platform,api_url,created_at DESC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_raw_hash ON creator_api_raw_records(user_id,platform,hash) WHERE hash IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_creator_sync_tasks_status_time ON creator_sync_tasks(status,start_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_insights_account_type_time ON creator_insights(account_id,analysis_type,created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_access_user ON creator_account_access(user_id,access_level)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_work_analysis_latest ON creator_work_analysis(work_id,created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_trend_period_time ON creator_trend_snapshots(account_id,period,metric,snapshot_time DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_creator_reports_account_type_time ON creator_reports(account_id,type,created_at DESC)`,
  ]) await db.execute(sql);


}
