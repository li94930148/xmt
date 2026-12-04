export interface PublishingDetailData {
  id: number;
  topic_id: number;
  topic_title: string;
  topic_description: string;
  topic_platform: string;
  topic_deadline: string;
  topic_status: string;
  platform: string;
  url: string;
  status: string;
  publish_time: string;
  script_content: string | null;
  script_source_production_id?: number | null;
  script_source_version?: string | null;
  script_source_production?: {
    id: number;
    version: string;
    status: string;
    created_at?: string;
    version_timestamp?: string;
    operator_name?: string | null;
  } | null;
  operator_name: string;
  created_at: string;
  updated_at: string;
  production: {
    id: number;
    version: string;
    content: string;
    content_markdown: string;
    status: string;
    created_at: string;
    updated_at?: string;
    version_timestamp?: string;
    operator_name: string;
  } | null;
  shooting: {
    id: number;
    plan_date: string;
    location: string;
    equipment: string;
    status: string;
    operator_name: string;
    created_at: string;
  } | null;
  topicHistory: Array<{
    action: string;
    comment: string;
    created_at: string;
    operator_name: string;
  }>;
  published_archive_script_sync_pending?: boolean | null;
  can_sync_published_archive?: boolean;
}
