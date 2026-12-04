import { useAuthStore } from '../store';

import { getApiErrorMessage, unwrapApiResponse } from './response';

const BASE_URL = '/api';

async function readApiResponse<T>(response: Response, fallback: string): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(getApiErrorMessage(payload, fallback));
  return unwrapApiResponse<T>(payload, fallback);
}

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function getRoles() {
  const response = await fetch(`${BASE_URL}/roles`, { headers: getAuthHeader() });
  return readApiResponse(response, 'Failed to load roles');
}

export async function getRole(id: number) {
  const response = await fetch(`${BASE_URL}/roles/${id}`, { headers: getAuthHeader() });
  return readApiResponse(response, 'Failed to load role');
}

export async function createRole(data: { code: string; name: string; description?: string; permission_ids?: number[] }) {
  const response = await fetch(`${BASE_URL}/roles`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readApiResponse(response, 'Failed to create role');
}

export async function updateRole(id: number, data: { name?: string; description?: string; permission_ids?: number[] }) {
  const response = await fetch(`${BASE_URL}/roles/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readApiResponse(response, 'Failed to update role');
}

export async function deleteRole(id: number) {
  const response = await fetch(`${BASE_URL}/roles/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readApiResponse(response, 'Failed to delete role');
}

export async function getUserRoles(userId: number) {
  const response = await fetch(`${BASE_URL}/roles/user/${userId}`, { headers: getAuthHeader() });
  return readApiResponse(response, 'Failed to load user roles');
}

export async function assignUserRoles(userId: number, roleIds: number[]) {
  const response = await fetch(`${BASE_URL}/roles/user/${userId}`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ role_ids: roleIds })
  });
  return readApiResponse(response, 'Failed to assign user roles');
}

export async function getPermissions() {
  const response = await fetch(`${BASE_URL}/permissions`, { headers: getAuthHeader() });
  return readApiResponse(response, 'Failed to load permissions');
}

export async function getMyPermissions() {
  const response = await fetch(`${BASE_URL}/permissions/my`, { headers: getAuthHeader() });
  return readApiResponse(response, 'Failed to load current permissions');
}

export async function createPermission(data: { code: string; name: string; module: string }) {
  const response = await fetch(`${BASE_URL}/permissions`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readApiResponse(response, 'Failed to create permission');
}

export async function deletePermission(id: number) {
  const response = await fetch(`${BASE_URL}/permissions/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readApiResponse(response, 'Failed to delete permission');
}
