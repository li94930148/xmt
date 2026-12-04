import { useAuthStore } from '../store';
import type { Achievement, AchievementStats, AchievementProgress, LeaderboardEntry, RecentAchievement } from '@shared/types';
import { readApiPayload } from './response';

const BASE_URL = '/api';

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type { Achievement, AchievementStats, AchievementProgress, LeaderboardEntry, RecentAchievement };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function unwrapAchievementPayload<T>(payload: unknown): T {
  const record = asRecord(payload);
  if (record?.success === true) return record.data as T;
  // Keep compatibility with the previous `{ data: ... }` achievement API.
  if (record && Object.prototype.hasOwnProperty.call(record, 'data')) return record.data as T;
  return payload as T;
}

// 获取所有成就定义
export async function getAchievements(
  category?: string,
  rarity?: string,
  options?: { cache?: RequestCache },
): Promise<Achievement[]> {
  const params = new URLSearchParams();
  if (category && category !== 'all') params.set('category', category);
  if (rarity && rarity !== 'all') params.set('rarity', rarity);
  const qs = params.toString();
  const url = `${BASE_URL}/achievements${qs ? '?' + qs : ''}`;

  const response = await fetch(url, { headers: getAuthHeader(), cache: options?.cache ?? 'no-store' });
  return unwrapAchievementPayload<Achievement[]>(await readApiPayload(response, '获取成就列表失败'));
}

// 获取当前用户的成就
export async function getMyAchievements(): Promise<Achievement[]> {
  const response = await fetch(`${BASE_URL}/achievements/me`, { headers: getAuthHeader(), cache: 'no-store' });
  return unwrapAchievementPayload<Achievement[]>(await readApiPayload(response, '获取我的成就失败'));
}

// 获取成就进度
export async function getAchievementProgress(): Promise<Record<number, AchievementProgress>> {
  const response = await fetch(`${BASE_URL}/achievements/progress`, { headers: getAuthHeader(), cache: 'no-store' });
  return unwrapAchievementPayload<Record<number, AchievementProgress>>(await readApiPayload(response, '获取成就进度失败'));
}

// 获取成就统计
export async function getAchievementStats(): Promise<AchievementStats> {
  const response = await fetch(`${BASE_URL}/achievements/stats`, { headers: getAuthHeader(), cache: 'no-store' });
  return unwrapAchievementPayload<AchievementStats>(await readApiPayload(response, '获取成就统计失败'));
}

// 获取积分排行榜
export async function getLeaderboard(): Promise<LeaderboardEntry[]> {
  const response = await fetch(`${BASE_URL}/achievements/leaderboard`, { headers: getAuthHeader(), cache: 'no-store' });
  return unwrapAchievementPayload<LeaderboardEntry[]>(await readApiPayload(response, '获取排行榜失败'));
}

// 获取最近获得的成就
export async function getRecentAchievements(limit = 10): Promise<RecentAchievement[]> {
  const response = await fetch(`${BASE_URL}/achievements/recent?limit=${limit}`, { headers: getAuthHeader(), cache: 'no-store' });
  return unwrapAchievementPayload<RecentAchievement[]>(await readApiPayload(response, '获取最近成就失败'));
}

// 检查并授予成就
export async function checkAchievements(): Promise<{ message: string; newAchievements: Achievement[] }> {
  const response = await fetch(`${BASE_URL}/achievements/check`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
  });
  return unwrapAchievementPayload<{ message: string; newAchievements: Achievement[] }>(await readApiPayload(response, '检查成就失败'));
}

// 创建成就（管理员）
export async function createAchievement(data: Partial<Achievement>): Promise<{ id: number }> {
  const response = await fetch(`${BASE_URL}/achievements`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return unwrapAchievementPayload<{ id: number }>(await readApiPayload(response, '创建成就失败'));
}

// 更新成就（管理员）
export async function updateAchievement(id: number, data: Partial<Achievement>): Promise<void> {
  const response = await fetch(`${BASE_URL}/achievements/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await readApiPayload(response, '更新成就失败');
}

// 删除成就（管理员）
export async function deleteAchievement(id: number): Promise<void> {
  const response = await fetch(`${BASE_URL}/achievements/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader(),
  });
  await readApiPayload(response, '删除成就失败');
}

// 初始化预设成就（管理员）
export async function seedAchievements(): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/achievements/seed`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
  });
  let payload: unknown;
  try {
    payload = await readApiPayload(response, '初始化成就失败');
  } catch (error) {
    if (response.status >= 400) {
      throw new AchievementApiError(error instanceof Error ? error.message : '初始化成就失败', response.status);
    }
    throw error;
  }
  return unwrapAchievementPayload<{ message: string }>(payload);
}

export class AchievementApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AchievementApiError';
  }
}
