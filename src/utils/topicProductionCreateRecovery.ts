export type TopicProductionDraftInput = {
  topic_id: number;
  version: 'v1.0';
  content: string;
  status: 'draft';
  origin_type: 'topic_outline';
};

export type TopicProductionCreateRecovery = {
  version: 1;
  userId: number;
  topicId: number;
  requestId: string;
  payload: TopicProductionDraftInput;
  phase: 'unknown' | 'retryable';
};

export type TopicProductionCreateRecoveryRead = TopicProductionCreateRecovery | 'invalid' | null;
export type TopicProductionRecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const CREATE_RECOVERY_PREFIX = 'xmt:topic-production-handoff:v1';
const PRODUCTION_CREATE_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function browserSessionStorage(): TopicProductionRecoveryStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function topicProductionCreateRecoveryKey(userId: number, topicId: number) {
  return `${CREATE_RECOVERY_PREFIX}:user:${userId}:topic:${topicId}`;
}

function validRecovery(value: unknown, userId: number, topicId: number): value is TopicProductionCreateRecovery {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<TopicProductionCreateRecovery>;
  const payload = candidate.payload as Partial<TopicProductionDraftInput> | undefined;
  return candidate.version === 1
    && candidate.userId === userId
    && candidate.topicId === topicId
    && typeof candidate.requestId === 'string'
    && PRODUCTION_CREATE_REQUEST_ID.test(candidate.requestId)
    && (candidate.phase === 'unknown' || candidate.phase === 'retryable')
    && Boolean(payload)
    && payload?.topic_id === topicId
    && payload.version === 'v1.0'
    && typeof payload.content === 'string'
    && payload.status === 'draft'
    && payload.origin_type === 'topic_outline';
}

export function readTopicProductionCreateRecovery(
  userId: number | null | undefined,
  topicId: number | null | undefined,
  storage: TopicProductionRecoveryStorage | null = browserSessionStorage(),
): TopicProductionCreateRecoveryRead {
  if (!Number.isSafeInteger(userId) || Number(userId) <= 0 || !Number.isSafeInteger(topicId) || Number(topicId) <= 0) return null;
  if (!storage) return typeof window === 'undefined' ? null : 'invalid';
  try {
    const raw = storage.getItem(topicProductionCreateRecoveryKey(Number(userId), Number(topicId)));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return validRecovery(parsed, Number(userId), Number(topicId)) ? parsed : 'invalid';
  } catch {
    return 'invalid';
  }
}
