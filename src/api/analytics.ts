import { useAuthStore } from '../store';
import type { Analytics, TeamStats, MonthlyStats, UserStats } from '../types';
import { readApiResponse } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function getTeamStats(params?: { month?: number; year?: number }): Promise<TeamStats> {
  const query = new URLSearchParams(params as Record<string, string>);
  const response = await fetch(`${BASE_URL}/analytics/team?${query}`, {
    headers: getAuthHeader()
  });
  return readApiResponse<TeamStats>(response, '获取团队统计失败');
}

export async function getMonthlyStats(params?: { month?: number; year?: number }): Promise<MonthlyStats> {
  const query = new URLSearchParams(params as Record<string, string>);
  const response = await fetch(`${BASE_URL}/analytics/monthly?${query}`, {
    headers: getAuthHeader()
  });
  return readApiResponse<MonthlyStats>(response, '获取月度统计失败');
}

export async function getUserStats(params?: { month?: number; year?: number }): Promise<UserStats[]> {
  const query = new URLSearchParams(params as Record<string, string>);
  const response = await fetch(`${BASE_URL}/analytics/user?${query}`, {
    headers: getAuthHeader()
  });
  return readApiResponse<UserStats[]>(response, '获取用户统计失败');
}

export async function createAnalytics(data: { publishing_id: number; views?: number | null; likes?: number | null; shares?: number | null; comments?: number | null }): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/analytics`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readApiResponse<{ message: string }>(response, '录入数据失败');
}

export async function getTopicAnalytics(topicId: number): Promise<Analytics[]> {
  const response = await fetch(`${BASE_URL}/analytics/topic/${topicId}`, {
    headers: getAuthHeader()
  });
  return readApiResponse<Analytics[]>(response, '获取选题数据失败');
}
