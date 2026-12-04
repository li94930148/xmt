import { useAuthStore } from '../store';
import type { Announcement } from '@shared/types';
import { getApiErrorMessage, unwrapApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function readPayload(response: Response, fallback: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(fallback);
  }
}

async function readError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  return getApiErrorMessage(payload, fallback);
}

async function readMutationData<T extends object>(response: Response, fallback: string): Promise<T> {
  const payload = await readPayload(response, fallback);
  const data = unwrapApiResponse<unknown>(payload, fallback);
  const envelope = asRecord(payload);
  return envelope.success === true
    ? {
      ...(Object.prototype.hasOwnProperty.call(envelope, 'data') ? asRecord(data) : {}),
      message: typeof envelope.message === 'string' ? envelope.message : '',
    } as T
    : data as T;
}

export type { Announcement };

export type AnnouncementCreateRequestStatus =
  | { state: 'not_found' | 'deleted' | 'conflict' }
  | { state: 'committed'; announcementId: number };

export async function getAnnouncements(): Promise<Announcement[]> {
  const response = await fetch(`${BASE_URL}/announcements`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(await readError(response, '获取公告列表失败'));
  const payload = await readPayload(response, '公告列表数据格式无效');
  const unwrapped = unwrapApiResponse<unknown>(payload, '公告列表读取失败');
  const legacyData = asRecord(unwrapped).data;
  const data = Array.isArray(unwrapped) ? unwrapped : legacyData;
  if (!Array.isArray(data)) throw new Error('公告列表数据格式无效');
  return data as Announcement[];
}

export async function createAnnouncement(data: { content: string; type?: string; pinned?: boolean }, requestId: string): Promise<{ message: string; id: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/announcements`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, client_request_id: requestId })
  });
  if (!response.ok) {
    const error = new Error(await readError(response, '创建公告失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return readMutationData(response, '公告创建响应格式无效');
}

export async function getAnnouncementCreateRequestStatus(requestId: string): Promise<AnnouncementCreateRequestStatus> {
  const response = await fetch(`${BASE_URL}/announcements/create-request/${encodeURIComponent(requestId)}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (!response.ok) {
    const error = new Error(await readError(response, '核实公告创建状态失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const body = unwrapApiResponse<AnnouncementCreateRequestStatus>(
    await readPayload(response, '公告创建状态响应格式无效'),
    '公告创建状态读取失败',
  );
  if (!body || !['not_found', 'deleted', 'conflict', 'committed'].includes(body.state)) {
    throw new Error('公告创建状态响应格式无效');
  }
  if (body.state === 'committed' && !Number.isSafeInteger(body.announcementId)) {
    throw new Error('公告创建状态响应格式无效');
  }
  return body;
}

export async function updateAnnouncement(id: number, data: Partial<{ content: string; type: string; pinned: boolean }>): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/announcements/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) throw new Error(await readError(response, '更新公告失败'));
  return readMutationData(response, '公告更新响应格式无效');
}

export async function deleteAnnouncement(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/announcements/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  if (!response.ok) {
    const error = new Error(await readError(response, '删除公告失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return readMutationData(response, '公告删除响应格式无效');
}
