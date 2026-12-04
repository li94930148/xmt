import type { StatusTone } from '../../components/studio/StatusPill';
import type { Publishing as PublishingType } from '../../types';

export const initialFormData = {
  topic_id: '',
  platform: '',
  url: '',
  status: 'pending',
  publish_time: '',
  views: '',
  likes: '',
  shares: '',
  comments: '',
};

export type PublishingFormData = typeof initialFormData;

export const statusTone: Record<string, StatusTone> = {
  pending: 'amber',
  published: 'success',
  failed: 'coral',
  scheduled: 'cyan',
};

export const metricSourceLabels: Record<string, string> = {
  douyin_official_export: '官方',
  manual: '手录',
  douyin_creator_collection: '采集',
  douyin_legacy_current: '旧同步',
  legacy_analytics: '旧历史',
  unavailable: '待补',
};

export function formMetricValue(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function publishingDateInputValue(value: string | null | undefined) {
  return String(value ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T]|$)/)?.[1] || '';
}

export function publishingDateFromRecord(record: Pick<PublishingType, 'publishing_publish_time' | 'publish_time'>) {
  const storedDate = [record.publishing_publish_time, record.publish_time]
    .find((value) => typeof value === 'string' && value.trim().length > 0);
  return publishingDateInputValue(storedDate);
}

export function publishingFormDataFromRecord(record: PublishingType) {
  return {
    topic_id: String(record.topic_id),
    platform: record.publishing_platform ?? record.platform ?? '',
    url: record.url || '',
    status: record.publishing_status ?? record.status,
    publish_time: publishingDateFromRecord(record),
    views: record.manual_views?.toString() || '',
    likes: record.manual_likes?.toString() || '',
    shares: record.manual_shares?.toString() || '',
    comments: record.manual_comments?.toString() || '',
  };
}

export function getNextAction(status: string) {
  if (status === 'published') {
    return '查看数据';
  }
  if (status === 'failed') {
    return '处理异常';
  }
  if (status === 'scheduled') {
    return '确认排期';
  }
  return '准备发布';
}
