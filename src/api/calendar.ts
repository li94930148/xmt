import { useAuthStore } from '../store';
import type { CalendarEvent } from '@shared/types';
import { readApiPayload, unwrapApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type { CalendarEvent };

function asRecord(payload: unknown): Record<string, unknown> | null {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null;
}

async function readCalendarMutation<T extends Record<string, unknown>>(response: Response, fallback: string): Promise<T> {
  const payload = await readApiPayload(response, fallback);
  const result = unwrapApiResponse<T>(payload, fallback);
  const envelope = asRecord(payload);
  const data = asRecord(result);
  if (envelope?.success === true && typeof envelope.message === 'string' && data && typeof data.message !== 'string') {
    return { ...data, message: envelope.message } as unknown as T;
  }
  return result;
}

export async function getCalendarEvents(params: { year: number; month: number }): Promise<{ data: CalendarEvent[] }> {
  const query = new URLSearchParams({ year: String(params.year), month: String(params.month) });
  const response = await fetch(`${BASE_URL}/calendar?${query}`, {
    headers: getAuthHeader()
  });
  const payload = await readApiPayload(response, '获取日历事件失败');
  const result = unwrapApiResponse<unknown>(payload, '获取日历事件失败');
  const events = Array.isArray(result) ? result : asRecord(result)?.data;
  if (!Array.isArray(events)) throw new Error('日历数据格式不正确');
  return { data: events as CalendarEvent[] };
}

export type CalendarEventCreatePayload = { title: string; description?: string; event_date: string; event_type?: string; topic_id?: number };

export async function getCalendarEventCreateStatus(clientRequestId: string): Promise<
  | { status: 'missing' }
  | { status: 'deleted' }
  | { status: 'created'; eventId: number }
> {
  const response = await fetch(`${BASE_URL}/calendar/create-request/${encodeURIComponent(clientRequestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return { status: 'missing' };
  if (response.status === 410) return { status: 'deleted' };
  const payload = await readApiPayload(response, '核实日历事件创建状态失败');
  const result = unwrapApiResponse<unknown>(payload, '核实日历事件创建状态失败');
  const eventId = Number(asRecord(result)?.eventId);
  if (!Number.isSafeInteger(eventId) || eventId <= 0) throw new Error('日历事件状态与请求编号不一致');
  return { status: 'created', eventId };
}

export async function createCalendarEvent(data: CalendarEventCreatePayload, clientRequestId?: string): Promise<{ message: string; id: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/calendar`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(clientRequestId ? { ...data, client_request_id: clientRequestId } : data)
  });
  try {
    return await readCalendarMutation(response, '创建日历事件失败') as { message: string; id: number; idempotent_replay?: boolean };
  } catch (caught) {
    const error = (caught instanceof Error ? caught : new Error('创建日历事件失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
}

export async function updateCalendarEvent(id: number, data: Partial<{ title: string; description: string; event_date: string; event_type: string; topic_id: number }>): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/calendar/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readCalendarMutation(response, '更新日历事件失败') as Promise<{ message: string }>;
}

export async function deleteCalendarEvent(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/calendar/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readCalendarMutation(response, '删除日历事件失败') as Promise<{ message: string }>;
}
