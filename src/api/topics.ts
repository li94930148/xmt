import { useAuthStore } from '../store';
import type { Topic, User } from '../types';
import type { TopicCreatePayload } from '../utils/topicCreateRecovery';
import { readApiPayload, readApiResponse, unwrapApiResponse } from './response';

const BASE_URL = '/api';

export class TopicApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'TopicApiError';
  }
}

export type GetTopicsParams = {
  status?: string;
  topic_filter?: 'mine' | 'active';
  association_stage?: 'production' | 'shooting' | 'publishing';
  search?: string;
  page?: number;
  limit?: number;
};

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function getErrorMessage(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  if (payload && typeof payload === 'object') {
    const record = payload as { message?: unknown; error?: unknown };
    if (typeof record.message === 'string' && record.message) {
      return record.message;
    }
    if (typeof record.error === 'string' && record.error) {
      return record.error;
    }
  }
  return fallback;
}

function buildTopicsQuery(params?: GetTopicsParams): string {
  const query = new URLSearchParams();
  const status = params?.status?.trim();
  const topicFilter = params?.topic_filter;
  const associationStage = params?.association_stage;
  const search = params?.search?.trim();
  if (status) query.set('status', status);
  if (topicFilter) query.set('topic_filter', topicFilter);
  if (associationStage) query.set('association_stage', associationStage);
  if (search) query.set('search', search);
  query.set('page', String(params?.page ?? 1));
  query.set('limit', String(params?.limit ?? 10));
  return query.toString();
}

type TopicsListResponse = {
  data: Topic[];
  total: number;
  page: number;
  limit: number;
};

export type AssignableTopicUser = Pick<User, 'id' | 'name' | 'role' | 'enabled'>;

export async function getTopics(params?: GetTopicsParams): Promise<TopicsListResponse> {
  const query = buildTopicsQuery(params);
  const response = await fetch(`${BASE_URL}/topics?${query}`, {
    headers: getAuthHeader()
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '获取选题列表失败'), response.status);

  const result = await response.json();

  if (result?.success) {
    return {
      data: result.data || [],
      total: result.pagination?.total || 0,
      page: result.pagination?.page || params?.page || 1,
      limit: result.pagination?.limit || params?.limit || 10,
    };
  }

  return {
    data: result?.data || [],
    total: result?.total || 0,
    page: result?.page || params?.page || 1,
    limit: result?.limit || params?.limit || 10,
  };
}

export async function getAssignableTopicUsers(topicId: number): Promise<AssignableTopicUser[]> {
  const response = await fetch(`${BASE_URL}/topics/${topicId}/assignable-users`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  return readApiResponse<AssignableTopicUser[]>(response, '负责人名单暂不可用');
}

export async function getTopic(id: number, options?: { cache?: RequestCache }): Promise<Topic> {
  const response = await fetch(`${BASE_URL}/topics/${id}`, {
    headers: getAuthHeader(),
    ...(options?.cache ? { cache: options.cache } : {}),
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '获取选题详情失败'), response.status);
  const result = await response.json();
  const topic = result?.data;
  if (!topic || typeof topic !== 'object' || Array.isArray(topic) || !Number.isSafeInteger(topic.id) || topic.id !== id) {
    throw new Error('选题详情响应格式异常');
  }
  return topic as Topic;
}

export async function getTopicDeleteStatus(id: number): Promise<'present' | 'missing'> {
  try {
    await getTopic(id, { cache: 'no-store' });
    return 'present';
  } catch (error) {
    if (error instanceof TopicApiError && error.status === 404) return 'missing';
    throw error;
  }
}

export async function repairCurrentTopicStageRecord(id: number, expectedStatus: Topic['status']): Promise<{ stage: 'production' | 'shooting' | 'publishing'; created: boolean }> {
  const response = await fetch(`${BASE_URL}/topics/${id}/repair-stage-record`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_status: expectedStatus }),
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '补齐阶段记录失败'), response.status);
  const result: unknown = await response.json();
  const envelope = result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : null;
  const data = envelope?.data && typeof envelope.data === 'object' && !Array.isArray(envelope.data)
    ? envelope.data as Record<string, unknown> : null;
  const expectedStage = expectedStatus === 'approved' || expectedStatus === 'production' ? 'production'
    : expectedStatus === 'shooting' ? 'shooting'
      : expectedStatus === 'publishing' ? 'publishing' : null;
  if (envelope?.success !== true || !data || expectedStage === null
    || data.stage !== expectedStage || typeof data.created !== 'boolean') {
    throw new Error('阶段记录操作结果无法确认');
  }
  return { stage: expectedStage, created: data.created };
}

export type TopicCreateRequestStatus =
  | { state: 'not_found' }
  | { state: 'created'; topicId: number };

export async function createTopic(data: TopicCreatePayload & { client_request_id?: string }): Promise<{ message: string; topicId: number }> {
  const response = await fetch(`${BASE_URL}/topics`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '创建选题失败'), response.status);
  const result = await response.json();
  return { message: result.message, topicId: result.data.topicId };
}

export async function getTopicCreateRequestStatus(requestId: string): Promise<TopicCreateRequestStatus> {
  const response = await fetch(`${BASE_URL}/topics/create-requests/${encodeURIComponent(requestId)}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '核实选题创建状态失败'), response.status);
  const body: unknown = await response.json();
  const envelope = body as { data?: unknown } | null;
  const payload = envelope?.data && typeof envelope.data === 'object'
    ? envelope.data as { state?: unknown; topicId?: unknown }
    : body as { state?: unknown; topicId?: unknown } | null;
  const state = payload?.state;
  if (state === 'not_found') return { state };
  const topicId = Number(payload?.topicId);
  if (state !== 'created' || !Number.isSafeInteger(topicId) || topicId <= 0) {
    throw new Error('选题创建状态响应格式无效');
  }
  return { state, topicId };
}

export async function updateTopic(id: number, data: Partial<Topic> & { version_action?: 'minor' | 'major' | 'none'; expected_content?: string }): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/topics/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '更新选题失败'), response.status);
  return response.json();
}

export async function getTopicOutlineVersions(id: number): Promise<import('./workflow').WorkflowDocumentVersion[]> {
  const response = await fetch(`${BASE_URL}/topics/${id}/versions`, { headers: getAuthHeader() });
  if (!response.ok) throw new Error(await getErrorMessage(response, '获取选题版本历史失败'));
  const result = await response.json() as { data?: import('./workflow').WorkflowDocumentVersion[] };
  return Array.isArray(result.data) ? result.data : [];
}

export async function deleteTopic(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/topics/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '删除选题失败'), response.status);
  return response.json();
}

export async function auditTopic(id: number, data: { status: 'approved' | 'rejected'; comment: string; assignee_id?: number }): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/topics/${id}/audit`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) {
    const error = new TopicApiError(await getErrorMessage(response, '审核选题失败'), response.status);
    throw error;
  }
  return response.json();
}

export async function updateTopicStatus(id: number, status: string): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/topics/${id}/status`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '更新状态失败'), response.status);
  return response.json();
}

export interface TopicResource {
  id: number;
  title: string;
  summary: string | null;
  library_type: 'project' | 'content_archive' | 'knowledge' | 'media';
  category: { id: number; name: string; path?: string } | null;
}

async function getTopicResourcesWithCache(topicId: number, cache?: RequestCache): Promise<TopicResource[]> {
  const response = await fetch(`${BASE_URL}/topics/${topicId}/resources`, {
    headers: getAuthHeader(),
    ...(cache ? { cache } : {}),
  });
  const payload = await readApiPayload(response, '获取关联资料失败');
  const result = unwrapApiResponse<unknown>(payload, '获取关联资料失败');
  if (Array.isArray(result)) return result as TopicResource[];
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const legacyData = (result as { data?: unknown }).data;
    if (Array.isArray(legacyData)) return legacyData as TopicResource[];
  }
  throw new Error('关联资料响应格式异常');
}

export function getTopicResources(topicId: number): Promise<TopicResource[]> {
  return getTopicResourcesWithCache(topicId);
}

export function getTopicResourcesForRecovery(topicId: number): Promise<TopicResource[]> {
  return getTopicResourcesWithCache(topicId, 'no-store');
}

export async function addTopicResource(topicId: number, resourceId: number): Promise<void> {
  const response = await fetch(`${BASE_URL}/topics/${topicId}/resources`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ resource_id: resourceId }),
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '关联资料失败'), response.status);
}

export async function removeTopicResource(topicId: number, resourceId: number): Promise<void> {
  const response = await fetch(`${BASE_URL}/topics/${topicId}/resources/${resourceId}`, {
    method: 'DELETE',
    headers: getAuthHeader(),
  });
  if (!response.ok) throw new TopicApiError(await getErrorMessage(response, '解除关联失败'), response.status);
}
