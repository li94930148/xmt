import { db } from '../connection.js';
import { apiLogger } from '../../observability/logger.js';

export async function createIndexes() {
  apiLogger.info({ module: 'database', operation: 'indexes.create_started' }, 'api.database.indexes_create_started');

  const indexes = [
    // topics 表索引
    'CREATE INDEX IF NOT EXISTS idx_topics_status ON topics(status)',
    'CREATE INDEX IF NOT EXISTS idx_topics_creator ON topics(creator_id)',
    'CREATE INDEX IF NOT EXISTS idx_topics_assignee ON topics(assignee_id)',
    'CREATE INDEX IF NOT EXISTS idx_topics_created ON topics(created_at)',

    // topic_history 表索引
    'CREATE INDEX IF NOT EXISTS idx_topic_history_topic ON topic_history(topic_id)',

    // production 表索引
    'CREATE INDEX IF NOT EXISTS idx_production_topic ON production(topic_id)',

    // production_history 表索引
    'CREATE INDEX IF NOT EXISTS idx_production_history_production ON production_history(production_id)',

    // comments 表索引
    'CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id)',

    // messages 表索引
    'CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_messages_read ON messages(user_id, read)',

    // activity_log 表索引
    'CREATE INDEX IF NOT EXISTS idx_activity_log_user ON activity_log(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_activity_log_created ON activity_log(created_at)',

    // shooting 表索引
    'CREATE INDEX IF NOT EXISTS idx_shooting_topic ON shooting(topic_id)',

    // publishing 表索引
    'CREATE INDEX IF NOT EXISTS idx_publishing_topic ON publishing(topic_id)',

    // analytics 表索引
    'CREATE INDEX IF NOT EXISTS idx_analytics_topic ON analytics(topic_id)',

    // inspirations 表索引
    'CREATE INDEX IF NOT EXISTS idx_inspirations_creator ON inspirations(creator_id)',

    // inspiration_votes 表索引
    'CREATE INDEX IF NOT EXISTS idx_inpiration_votes_inspiration ON inspiration_votes(inspiration_id)',
    'CREATE INDEX IF NOT EXISTS idx_inpiration_votes_user ON inspiration_votes(user_id)',

    // inspiration_comments 表索引
    'CREATE INDEX IF NOT EXISTS idx_inspiration_comments_inspiration ON inspiration_comments(inspiration_id)',
    'CREATE INDEX IF NOT EXISTS idx_inspiration_comments_creator ON inspiration_comments(creator_id)',

    // achievements 表索引
    'CREATE INDEX IF NOT EXISTS idx_user_achievements_user ON user_achievements(user_id)',

    // calendar_events 表索引
    'CREATE INDEX IF NOT EXISTS idx_calendar_events_creator ON calendar_events(creator_id)',
    'CREATE INDEX IF NOT EXISTS idx_calendar_events_date ON calendar_events(event_date)',

    // douyin 表索引
    'CREATE INDEX IF NOT EXISTS idx_douyin_snapshots_account ON douyin_snapshots(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_snapshots_scraped_at ON douyin_snapshots(scraped_at)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_open_videos_account ON douyin_videos(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_open_videos_publish_time ON douyin_videos(publish_time)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_tokens_account ON douyin_tokens(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_sync_logs_account ON douyin_sync_logs(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_video_statistics_video_date ON douyin_video_statistics(video_id, snapshot_date)',
    'CREATE INDEX IF NOT EXISTS idx_douyin_account_statistics_account_date ON douyin_account_statistics(account_id, snapshot_date)',

    // social-review 表索引
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_social_accounts_platform_external ON social_accounts(platform, external_account_id)',
    'CREATE INDEX IF NOT EXISTS idx_social_accounts_credential_ref ON social_accounts(credential_ref)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_social_snapshots_account_date ON social_snapshots(account_id, snapshot_date)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_social_videos_platform_external_snapshot ON social_videos(platform, external_video_id, snapshot_id)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_social_videos_account_external ON social_videos(platform, account_id, external_video_id) WHERE external_video_id IS NOT NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_social_videos_platform_internal ON social_videos(platform, internal_video_key)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_jobs_account ON social_ingestion_jobs(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_jobs_status ON social_ingestion_jobs(status)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_jobs_created ON social_ingestion_jobs(created_at)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_jobs_trigger_source ON social_ingestion_jobs(trigger_source)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_jobs_failure_type ON social_ingestion_jobs(failure_type)',
    'CREATE INDEX IF NOT EXISTS idx_social_scheduled_jobs_enabled_next ON social_scheduled_jobs(enabled, next_run_at)',
    'CREATE INDEX IF NOT EXISTS idx_social_scheduled_jobs_account ON social_scheduled_jobs(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_social_ingestion_health_updated ON social_ingestion_health(updated_at)',
    'CREATE INDEX IF NOT EXISTS idx_social_metric_rollups_scope ON social_metric_rollups(scope_date)',
    'CREATE INDEX IF NOT EXISTS idx_social_metric_rollups_platform ON social_metric_rollups(platform)',
    'CREATE INDEX IF NOT EXISTS idx_social_metric_rollups_metric ON social_metric_rollups(metric_key)',
    'CREATE INDEX IF NOT EXISTS idx_social_credentials_account ON social_credentials(account_id)',
    'CREATE INDEX IF NOT EXISTS idx_social_credentials_status ON social_credentials(status)',
    'CREATE INDEX IF NOT EXISTS idx_social_login_sessions_account_status ON social_login_sessions(account_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_video_performance_scores_video ON video_performance_scores(video_id)',
    'CREATE INDEX IF NOT EXISTS idx_video_tags_video ON video_tags(video_id)',
    'CREATE INDEX IF NOT EXISTS idx_video_metric_snapshots_date ON video_metric_snapshots(snapshot_date)',
    'CREATE INDEX IF NOT EXISTS idx_video_metric_snapshots_video ON video_metric_snapshots(video_id)',
    'CREATE INDEX IF NOT EXISTS idx_video_insights_video ON video_insights(video_id)',
    'CREATE INDEX IF NOT EXISTS idx_video_content_features_video ON video_content_features(video_id)',
    'CREATE INDEX IF NOT EXISTS idx_video_content_features_type_value ON video_content_features(feature_type, feature_value)',
    'CREATE INDEX IF NOT EXISTS idx_social_review_reports_account_created ON social_review_reports(account_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_social_operation_suggestions_account ON social_operation_suggestions(account_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_content_categories_name ON content_categories(name)',
    'CREATE INDEX IF NOT EXISTS idx_video_category_relations_category ON video_category_relations(category_id)',

    // editing 表索引
    'CREATE INDEX IF NOT EXISTS idx_editing_topic ON editing(topic_id)',

    // pomodoro_sessions 表索引
    'CREATE INDEX IF NOT EXISTS idx_pomodoro_user ON pomodoro_sessions(user_id)',

    // notification_preferences 表索引
    'CREATE INDEX IF NOT EXISTS idx_notification_prefs_user ON notification_preferences(user_id)',

    // daily report 表索引
    'CREATE INDEX IF NOT EXISTS idx_daily_reports_user_date ON daily_reports(user_id, report_date)',
    'CREATE INDEX IF NOT EXISTS idx_daily_reports_date_status ON daily_reports(report_date, status)',
    'CREATE INDEX IF NOT EXISTS idx_daily_reports_team_date ON daily_reports(team_id, report_date)',
    'CREATE INDEX IF NOT EXISTS idx_daily_report_items_report ON daily_report_items(report_id)',
    'CREATE INDEX IF NOT EXISTS idx_daily_report_subscriptions_subscriber ON daily_report_subscriptions(subscriber_id)',

    // retrospectives 表索引
    'CREATE INDEX IF NOT EXISTS idx_retrospectives_status_period ON retrospectives(status, period_start, period_end)',
    'CREATE INDEX IF NOT EXISTS idx_retrospectives_scope ON retrospectives(scope_type, scope_id)',
    'CREATE INDEX IF NOT EXISTS idx_retrospectives_owner ON retrospectives(owner_id)',
    'CREATE INDEX IF NOT EXISTS idx_retro_metric_snapshots_retro ON retro_metric_snapshots(retro_id)',
    'CREATE INDEX IF NOT EXISTS idx_retro_metric_snapshots_key ON retro_metric_snapshots(metric_key)',
    'CREATE INDEX IF NOT EXISTS idx_retro_actions_retro ON retro_actions(retro_id)',
    'CREATE INDEX IF NOT EXISTS idx_retro_actions_owner_status ON retro_actions(owner_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_retro_actions_due_status ON retro_actions(due_date, status)',
  ];

  for (const sql of indexes) {
    try {
      await db.execute(sql);
    } catch (error) {
      const indexName = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z0-9_]+)/i)?.[1] ?? 'unknown';
      apiLogger.warn({
        module: 'database',
        operation: 'index.create_failed',
        indexName,
        error: { code: 'INDEX_CREATE_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
      }, 'api.database.index_create_failed');
    }
  }

  apiLogger.info({ module: 'database', operation: 'indexes.create_completed' }, 'api.database.indexes_create_completed');
}
