import type { Topic } from '../types';
import { isSameTopicStatusRecovery, type TopicStatusRecoveryIdentity } from './topicStatusRecovery';

export type PendingTopicStatusWrite = TopicStatusRecoveryIdentity & {
  kind: 'write';
  before: Topic['status'];
  target: Topic['status'];
  createdAt: number;
};

type InvalidTopicStatusRecovery = TopicStatusRecoveryIdentity & {
  kind: 'invalid';
  reason: 'expired' | 'corrupt';
};

export type TopicStatusRecovery = PendingTopicStatusWrite | InvalidTopicStatusRecovery;

const TOPIC_STATUS_RECOVERY_PREFIX = 'xmt:topic-status-pending:v1';
const TOPIC_STATUS_RECOVERY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const TOPIC_STATUSES: readonly Topic['status'][] = ['pending', 'approved', 'production', 'shooting', 'publishing', 'completed', 'rejected'];

function topicStatusRecoveryKey(userId: number, topicId: number) {
  return `${TOPIC_STATUS_RECOVERY_PREFIX}:user:${userId}:topic:${topicId}`;
}

function isTopicStatus(value: unknown): value is Topic['status'] {
  return typeof value === 'string' && TOPIC_STATUSES.includes(value as Topic['status']);
}

export function loadPendingTopicStatusWrite(userId: number | undefined, topicId: number | undefined): TopicStatusRecovery | null {
  if (!userId || !topicId || typeof window === 'undefined') return null;
  const key = topicStatusRecoveryKey(userId, topicId);
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(key);
  } catch {
    return { kind: 'invalid', topicId, userId, reason: 'corrupt' };
  }
  if (raw === null) return null;

  try {
    const value = JSON.parse(raw) as Partial<PendingTopicStatusWrite>;
    if (value.kind !== 'write' || Number(value.topicId) !== topicId || Number(value.userId) !== userId
      || !isTopicStatus(value.before) || !isTopicStatus(value.target)
      || !Number.isFinite(value.createdAt) || Number(value.createdAt) <= 0) {
      return { kind: 'invalid', topicId, userId, reason: 'corrupt' };
    }
    if (Date.now() - Number(value.createdAt) > TOPIC_STATUS_RECOVERY_MAX_AGE_MS) {
      return { kind: 'invalid', topicId, userId, reason: 'expired' };
    }
    return {
      kind: 'write',
      topicId,
      userId,
      before: value.before,
      target: value.target,
      createdAt: Number(value.createdAt),
    };
  } catch {
    return { kind: 'invalid', topicId, userId, reason: 'corrupt' };
  }
}

export function persistPendingTopicStatusWrite(pending: PendingTopicStatusWrite) {
  if (typeof window === 'undefined') throw new Error('当前环境无法保存阶段核实标记');
  const key = topicStatusRecoveryKey(pending.userId, pending.topicId);
  sessionStorage.setItem(key, JSON.stringify(pending));
  const stored = loadPendingTopicStatusWrite(pending.userId, pending.topicId);
  if (!stored || stored.kind !== 'write' || stored.target !== pending.target
    || stored.before !== pending.before || stored.createdAt !== pending.createdAt) {
    throw new Error('阶段核实标记未能完整保存，本次未发送状态更新');
  }
}

export function removePendingTopicStatusWrite(userId: number, topicId: number, expected?: TopicStatusRecoveryIdentity) {
  if (typeof window === 'undefined') return;
  try {
    const key = topicStatusRecoveryKey(userId, topicId);
    if (expected && !isSameTopicStatusRecovery(loadPendingTopicStatusWrite(userId, topicId), expected)) return;
    sessionStorage.removeItem(key);
  } catch {
    // A remaining marker will trigger a read-only verification after reopening.
  }
}
