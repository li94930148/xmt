import { useAuthStore } from '../store';
import type { BackupFile } from '@shared/types';
import { getApiErrorMessage, readApiPayload, readApiResponse, unwrapApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type { BackupFile };

export type BackupInventory = {
  files: BackupFile[];
  sources: Array<{ id: string; label: string; available: boolean; fileCount: number }>;
};

export type BackupCreateRequestStatus =
  | { state: 'created'; name: string }
  | { state: 'pending' }
  | { state: 'not_found' };

export class BackupApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'BackupApiError';
  }
}

export async function createBackup(requestId: string): Promise<{ message: string; name: string }> {
  const response = await fetch(`${BASE_URL}/backup/create`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_request_id: requestId }),
    cache: 'no-store',
  });
  const payload = await readApiPayload(response, '备份创建失败');
  const data = unwrapApiResponse<{ name: string; message?: string }>(payload, '备份创建失败');
  const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : null;
  return {
    message: typeof record?.message === 'string' ? record.message : data.message || '备份创建成功',
    name: data.name,
  };
}

export async function getBackupCreateRequestStatus(requestId: string): Promise<BackupCreateRequestStatus> {
  const response = await fetch(`${BASE_URL}/backup/create-requests/${encodeURIComponent(requestId)}`, {
    headers: { ...getAuthHeader() },
    cache: 'no-store',
  });
  return readApiResponse<BackupCreateRequestStatus>(response, '暂时无法核实备份状态');
}

export async function getBackupList(): Promise<BackupFile[]> {
  const response = await fetch(`${BASE_URL}/backup/list`, {
    headers: { ...getAuthHeader() },
    cache: 'no-store',
  });
  return readApiResponse<BackupFile[]>(response, '获取备份列表失败');
}

export async function getBackupInventory(): Promise<BackupInventory> {
  const response = await fetch(`${BASE_URL}/backup/inventory`, { headers: { ...getAuthHeader() }, cache: 'no-store' });
  return readApiResponse<BackupInventory>(response, '获取服务器备份清单失败');
}

export async function downloadBackup(name: string): Promise<void> {
  const response = await fetch(`${BASE_URL}/backup/download/${encodeURIComponent(name)}`, {
    headers: { ...getAuthHeader() },
  });
  if (!response.ok) {
    await readApiPayload(response, '下载失败');
    throw new Error('下载失败');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadInventoryBackup(source: string, name: string): Promise<void> {
  const response = await fetch(`${BASE_URL}/backup/download/${encodeURIComponent(source)}/${encodeURIComponent(name)}`, {
    headers: { ...getAuthHeader() },
  });
  if (!response.ok) {
    await readApiPayload(response, '下载失败');
    throw new Error('下载失败');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export async function deleteBackup(name: string): Promise<void> {
  const response = await fetch(`${BASE_URL}/backup/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    headers: { ...getAuthHeader() },
    cache: 'no-store',
  });
  if (!response.ok) {
    try {
      await readApiPayload(response, '删除失败');
    } catch (error) {
      throw new BackupApiError(getApiErrorMessage({ message: error instanceof Error ? error.message : '' }, '删除失败'), response.status);
    }
    throw new BackupApiError('删除失败', response.status);
  }
  await readApiPayload(response, '删除失败');
}
