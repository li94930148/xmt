import { useAuthStore } from '../store';
import type { Inspiration, InspirationComment } from '@shared/types';
import { readApiPayload, readApiResponse, unwrapApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export type { Inspiration, InspirationComment };

export class InspirationDeleteError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'InspirationDeleteError';
  }
}

export async function getInspirations(params?: {
  search?: string;
  category?: string;
  page?: number;
  limit?: number;
}): Promise<{ data: Inspiration[]; total: number }> {
  const query = new URLSearchParams();
  if (params?.search) query.set('search', params.search);
  if (params?.category) query.set('category', params.category);
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));

  const response = await fetch(`${BASE_URL}/inspirations?${query}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  const payload = await readApiPayload(response, '获取灵感列表失败');
  const envelope = asRecord(payload);
  const unwrapped = unwrapApiResponse<unknown>(payload, '获取灵感列表失败');
  const legacy = asRecord(unwrapped);
  const pagination = asRecord(envelope?.pagination ?? legacy?.pagination);
  const data = Array.isArray(unwrapped) ? unwrapped : legacy?.data;
  if (!Array.isArray(data)) throw new Error('获取灵感列表失败');
  const total = Number(pagination?.total ?? legacy?.total ?? envelope?.total ?? data.length);
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('获取灵感列表失败');
  return { data: data as Inspiration[], total };
}

export async function createInspirition(data: {
  title: string;
  description?: string;
  category?: string;
}, clientRequestId?: string): Promise<{ message: string; id: number; inspiration: Inspiration; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/inspirations`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, ...(clientRequestId ? { client_request_id: clientRequestId } : {}) }),
  });
  return readApiResponse(response, '创建灵感失败');
}

export async function getInspirationCreateRequest(clientRequestId: string): Promise<{ id: number; inspiration: Inspiration; deleted: false } | { deleted: true } | null> {
  const response = await fetch(`${BASE_URL}/inspirations/create-request/${encodeURIComponent(clientRequestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return null;
  if (response.status === 410) return { deleted: true };
  const result = await readApiResponse<{ id: number; inspiration: Inspiration }>(response, '核实灵感创建状态失败');
  return { ...result, deleted: false };
}

export type InspirationVoteRequest = { clientRequestId: string; voted: boolean };
export type InspirationVoteResult = {
  message: string;
  /** Current actor state; on an idempotent replay this may reflect a later request. */
  voted: boolean;
  /** State processed by this request key when it was first accepted. */
  processedVoted?: boolean;
  votes?: number;
  idempotent_replay?: boolean;
};

export async function voteInspiration(id: number, request?: InspirationVoteRequest): Promise<InspirationVoteResult> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}/vote`, {
    method: 'POST',
    headers: request
      ? { ...getAuthHeader(), 'Content-Type': 'application/json' }
      : getAuthHeader(),
    ...(request ? { body: JSON.stringify({ client_request_id: request.clientRequestId, voted: request.voted }) } : {}),
    ...(request ? { cache: 'no-store' as RequestCache } : {}),
  });
  return readApiResponse(response, '投票失败');
}

export type InspirationVoteRequestStatus = {
  inspirationId: number;
  processedVoted: boolean;
  voted: boolean;
  votes: number;
} | { deleted: true };

export async function getInspirationVoteRequest(clientRequestId: string): Promise<InspirationVoteRequestStatus | null> {
  const response = await fetch(`${BASE_URL}/inspirations/vote-requests/${encodeURIComponent(clientRequestId)}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return null;
  if (response.status === 410) return { deleted: true };
  return readApiResponse<InspirationVoteRequestStatus>(response, '核实点赞状态失败');
}

export async function deleteInspiration(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader(),
  });
  try {
    return await readApiResponse(response, '删除灵感失败');
  } catch (error) {
    throw new InspirationDeleteError(error instanceof Error ? error.message : '删除灵感失败', response.status);
  }
}

export async function getInspirationDeleteStatus(id: number): Promise<'present' | 'missing'> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return 'missing';
  await readApiResponse<unknown>(response, '核实灵感删除状态失败');
  return 'present';
}

export async function promoteInspiration(id: number): Promise<{ message: string; topicId: number }> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}/promote`, {
    method: 'POST',
    headers: getAuthHeader(),
  });
  return readApiResponse(response, '转为选题失败');
}

async function requestInspirationDetail(
  id: number,
  cache?: RequestCache,
): Promise<{ inspiration: Inspiration; comments: InspirationComment[] }> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}`, {
    headers: getAuthHeader(),
    ...(cache ? { cache } : {}),
  });
  return readApiResponse<{ inspiration: Inspiration; comments: InspirationComment[] }>(response, '获取灵感详情失败');
}

export async function getInspirationDetail(id: number): Promise<{ inspiration: Inspiration; comments: InspirationComment[] }> {
  return requestInspirationDetail(id);
}

export async function getInspirationDetailForRecovery(id: number): Promise<{ inspiration: Inspiration; comments: InspirationComment[] }> {
  return requestInspirationDetail(id, 'no-store');
}

export async function createInspirationComment(
  id: number,
  content: string,
  clientRequestId?: string
): Promise<{ message: string; comment: InspirationComment; comment_count: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/inspirations/${id}/comments`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, ...(clientRequestId ? { client_request_id: clientRequestId } : {}) }),
  });
  return readApiResponse(response, '发表评论失败');
}
