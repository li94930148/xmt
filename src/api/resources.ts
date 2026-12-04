import { useAuthStore } from '../store';
import { readApiPayload } from './response';

const BASE_URL = '/api';

async function readResourceResponse<T>(response: Response, fallback: string, unwrapData = false): Promise<T> {
  let payload: unknown;
  try {
    payload = await readApiPayload(response, fallback);
  } catch (error) {
    const wrapped = new Error(error instanceof Error ? error.message : fallback) as Error & { status?: number };
    wrapped.status = response.status;
    throw wrapped;
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true) {
      if (unwrapData) return record.data as T;
      const legacyShape = { ...record };
      delete legacyShape.success;
      return legacyShape as T;
    }
    if (unwrapData && Object.prototype.hasOwnProperty.call(record, 'data')) return record.data as T;
  }
  return payload as T;
}

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function deleteResource(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/resources/archives/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readResourceResponse<{ message: string }>(response, '删除归档失败', true);
}

export async function getCategories(): Promise<string[]> {
  const response = await fetch(`${BASE_URL}/resources/categories`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  return readResourceResponse<string[]>(response, '获取分类失败', true);
}

export async function getArchives(params?: { search?: string; page?: number; limit?: number }): Promise<{ data: any[]; total: number; page: number; limit: number }> {
  const query = new URLSearchParams(params as Record<string, string>);
  const response = await fetch(`${BASE_URL}/resources/archives?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  return readResourceResponse<{ data: any[]; total: number; page: number; limit: number }>(response, '获取归档列表失败');
}

export async function getArchiveDetail(id: number): Promise<any> {
  const response = await fetch(`${BASE_URL}/resources/archives/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  return readResourceResponse(response, '获取归档详情失败', true);
}
