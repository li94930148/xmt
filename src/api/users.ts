import { useAuthStore } from '../store';
import type { ActivityLog, User } from '../types';
import { getApiErrorMessage, unwrapApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function getErrorMessage(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({}));
  return getApiErrorMessage(body, fallback);
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

export function normalizeUserRecord(value: unknown): User {
  const record = asRecord(value);
  if (!Object.keys(record).length) throw new Error('成员信息格式不正确');
  const enabledValue = record.enabled;
  if (enabledValue !== true && enabledValue !== false && enabledValue !== 1 && enabledValue !== 0) {
    throw new Error('成员启用状态格式不正确');
  }
  return { ...record, enabled: enabledValue === true || enabledValue === 1 } as unknown as User;
}

async function readJsonPayload(response: Response, fallback: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(fallback);
  }
}

async function readResponseData<T>(response: Response, fallback: string): Promise<T> {
  return unwrapApiResponse<T>(await readJsonPayload(response, fallback), fallback);
}

async function readMutationResult<T extends object>(response: Response, fallback: string): Promise<T> {
  const payload = await readJsonPayload(response, fallback);
  const data = unwrapApiResponse<unknown>(payload, fallback);
  const envelope = asRecord(payload);
  if (envelope.success === true) {
    return {
      ...asRecord(data),
      message: typeof envelope.message === 'string' ? envelope.message : '',
    } as T;
  }
  return data as T;
}

function normalizePaginatedResponse<T>(payload: unknown, fallback: string) {
  const data = unwrapApiResponse<unknown>(payload, fallback);
  const legacy = asRecord(data);
  const envelope = asRecord(payload);
  const pagination = asRecord(envelope.pagination ?? legacy.pagination);
  const rows = Array.isArray(data) ? data : legacy.data;
  if (!Array.isArray(rows)) throw new Error(fallback);

  const total = Number(pagination.total ?? legacy.total ?? rows.length);
  const page = Number(pagination.page ?? legacy.page ?? 1);
  const limit = Number(pagination.limit ?? legacy.limit ?? rows.length);
  if (!Number.isSafeInteger(total) || total < 0
    || !Number.isSafeInteger(page) || page < 1
    || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error(fallback);
  }
  return { data: rows as T[], total, page, limit };
}

export type AssignableRole = {
  id: number;
  code: string;
  name: string;
};

export async function getUsers(params?: { page?: number; limit?: number; search?: string }): Promise<{ data: User[]; total: number; page: number; limit: number }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const response = await fetch(`${BASE_URL}/users?${query}`, {
    cache: 'no-store',
    headers: getAuthHeader()
  });
  if (!response.ok) throw new Error(await getErrorMessage(response, '成员列表加载失败'));
  const result = normalizePaginatedResponse<unknown>(await readJsonPayload(response, '成员列表加载失败'), '成员列表加载失败');
  return { ...result, data: result.data.map(normalizeUserRecord) };
}

export async function getUser(id: number): Promise<User | null> {
  const response = await fetch(`${BASE_URL}/users/${id}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(await getErrorMessage(response, '成员信息加载失败'));
  return normalizeUserRecord(await readResponseData<unknown>(response, '成员信息加载失败'));
}

export type UserCreateRequestStatus =
  | { state: 'created'; userId: number }
  | { state: 'not_found' };

export async function getUserCreateRequestStatus(requestId: string): Promise<UserCreateRequestStatus> {
  const response = await fetch(`${BASE_URL}/users/create-requests/${encodeURIComponent(requestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (!response.ok) throw new Error(await getErrorMessage(response, '无法确认成员是否已创建，请重新核实'));
  return readResponseData<UserCreateRequestStatus>(response, '无法确认成员是否已创建，请重新核实');
}

export type UserUpdateRequestStatus =
  | { state: 'updated' }
  | { state: 'not_found' };

export async function getUserUpdateRequestStatus(requestId: string, targetUserId: number): Promise<UserUpdateRequestStatus> {
  const response = await fetch(
    `${BASE_URL}/users/update-requests/${encodeURIComponent(requestId)}/${encodeURIComponent(String(targetUserId))}`,
    { cache: 'no-store', headers: getAuthHeader() },
  );
  if (!response.ok) throw new Error(await getErrorMessage(response, '无法确认成员信息是否已更新，请重新核实'));
  return readResponseData<UserUpdateRequestStatus>(response, '无法确认成员信息是否已更新，请重新核实');
}

export type UserDeleteRequestStatus =
  | { state: 'deleted' }
  | { state: 'not_found' };

export async function getUserDeleteRequestStatus(requestId: string, targetUserId: number): Promise<UserDeleteRequestStatus> {
  const response = await fetch(
    `${BASE_URL}/users/delete-requests/${encodeURIComponent(requestId)}/${encodeURIComponent(String(targetUserId))}`,
    { cache: 'no-store', headers: getAuthHeader() },
  );
  if (!response.ok) throw new Error(await getErrorMessage(response, '无法确认成员是否已删除，请重新核实'));
  return readResponseData<UserDeleteRequestStatus>(response, '无法确认成员是否已删除，请重新核实');
}

export async function getAssignableRoles(): Promise<AssignableRole[]> {
  const response = await fetch(`${BASE_URL}/users/assignable-roles`, {
    cache: 'no-store',
    headers: getAuthHeader()
  });
  if (!response.ok) throw new Error(await getErrorMessage(response, '可分配角色列表加载失败'));
  return readResponseData<AssignableRole[]>(response, '可分配角色列表加载失败');
}

export async function createUser(data: { username: string; password: string; email?: string; role?: string; name?: string; client_request_id?: string }): Promise<{ message: string; userId: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/users`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) {
    const error = new Error(await getErrorMessage(response, '成员创建失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return readMutationResult(response, '成员创建失败');
}

export async function updateUser(
  id: number,
  data: Partial<User> & { password?: string; client_request_id?: string },
): Promise<{ message: string; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/users/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!response.ok) {
    const error = new Error(await getErrorMessage(response, '成员信息更新失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return readMutationResult(response, '成员信息更新失败');
}

export async function deleteUser(id: number, clientRequestId?: string): Promise<{ message: string; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/users/${id}`, {
    method: 'DELETE',
    headers: clientRequestId
      ? { ...getAuthHeader(), 'Content-Type': 'application/json' }
      : getAuthHeader(),
    ...(clientRequestId ? { body: JSON.stringify({ client_request_id: clientRequestId }) } : {}),
  });
  if (!response.ok) {
    const error = new Error(await getErrorMessage(response, '成员删除失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return readMutationResult(response, '成员删除失败');
}

export async function getLogs(params?: { page?: number; limit?: number }): Promise<{ data: ActivityLog[]; total: number; page: number; limit: number }> {
  const query = new URLSearchParams(params as Record<string, string>);
  const response = await fetch(`${BASE_URL}/users/logs?${query}`, {
    cache: 'no-store',
    headers: getAuthHeader()
  });
  if (!response.ok) throw new Error(await getErrorMessage(response, '成员操作记录加载失败'));
  return normalizePaginatedResponse<ActivityLog>(await readJsonPayload(response, '成员操作记录加载失败'), '成员操作记录加载失败');
}

export async function getActivityLogs(params?: { page?: number; limit?: number; user_id?: number }): Promise<{ data: ActivityLog[]; total: number }> {
  const query = new URLSearchParams();
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));
  if (params?.user_id) query.set('user_id', String(params.user_id));
  const response = await fetch(`${BASE_URL}/users/activity-logs?${query}`, {
    cache: 'no-store',
    headers: getAuthHeader()
  });
  if (!response.ok) throw new Error(await getErrorMessage(response, '成员活动记录加载失败'));
  const result = normalizePaginatedResponse<ActivityLog>(await readJsonPayload(response, '成员活动记录加载失败'), '成员活动记录加载失败');
  return { data: result.data, total: result.total };
}
