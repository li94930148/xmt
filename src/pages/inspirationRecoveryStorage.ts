export type InspirationRecoveryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export type PendingCommentRequest = {
  clientRequestId: string;
  content: string;
  inspirationId: number;
  userId: number;
  needsVerification: boolean;
};

export type PendingInspirationCreate = {
  clientRequestId: string;
  userId: number;
  title: string;
  description: string;
  category: string;
  needsVerification: boolean;
};

export type PendingInspirationVote = {
  clientRequestId: string;
  userId: number;
  inspirationId: number;
  desiredVoted: boolean;
  needsVerification: boolean;
};

const commentStorageKey = (userId: number, inspirationId: number) => `xmt:inspiration-comment-pending:v1:${userId}:${inspirationId}`;
const voteStoragePrefix = 'xmt:inspiration-vote-pending:v1:';
const voteStorageKey = (userId: number, inspirationId: number) => `${voteStoragePrefix}${userId}:${inspirationId}`;
const inspirationCreateStorageKey = (userId: number) => `xmt:inspiration-create-pending:v1:${userId}`;
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function resolveStorage(storage?: InspirationRecoveryStorage | null): InspirationRecoveryStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export const commentRecoveryKey = (userId: number, inspirationId: number) => `${userId}:${inspirationId}`;
export const voteRecoveryKey = (userId: number, inspirationId: number) => `${userId}:${inspirationId}`;

export function readStoredInspirationVote(userId: number, inspirationId: number, storage?: InspirationRecoveryStorage | null): PendingInspirationVote | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    const value = target.getItem(voteStorageKey(userId, inspirationId));
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<PendingInspirationVote>;
    if (parsed.userId !== userId || parsed.inspirationId !== inspirationId || typeof parsed.desiredVoted !== 'boolean'
      || typeof parsed.clientRequestId !== 'string' || !requestIdPattern.test(parsed.clientRequestId)) return null;
    return {
      userId,
      inspirationId,
      desiredVoted: parsed.desiredVoted,
      clientRequestId: parsed.clientRequestId.toLowerCase(),
      needsVerification: parsed.needsVerification !== false,
    };
  } catch {
    return null;
  }
}

export function readStoredInspirationVotes(userId: number, storage?: InspirationRecoveryStorage | null): PendingInspirationVote[] {
  const pending: PendingInspirationVote[] = [];
  const target = resolveStorage(storage);
  if (!target) return pending;
  const userPrefix = `${voteStoragePrefix}${userId}:`;
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (!key?.startsWith(userPrefix)) continue;
      const inspirationId = Number(key.slice(userPrefix.length));
      if (!Number.isSafeInteger(inspirationId) || inspirationId <= 0) continue;
      const request = readStoredInspirationVote(userId, inspirationId, target);
      if (request) pending.push(request);
    }
  } catch {
    return pending;
  }
  return pending;
}

export function persistInspirationVote(pending: PendingInspirationVote, storage?: InspirationRecoveryStorage | null): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    const key = voteStorageKey(pending.userId, pending.inspirationId);
    const serialized = JSON.stringify(pending);
    target.setItem(key, serialized);
    return target.getItem(key) === serialized;
  } catch {
    return false;
  }
}

export function removeStoredInspirationVote(userId: number, inspirationId: number, clientRequestId?: string, storage?: InspirationRecoveryStorage | null) {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    const key = voteStorageKey(userId, inspirationId);
    const stored = readStoredInspirationVote(userId, inspirationId, target);
    if (!clientRequestId || stored?.clientRequestId === clientRequestId) target.removeItem(key);
  } catch {
    // The server-side request ledger remains authoritative if local cleanup is unavailable.
  }
}

export function readStoredCommentRequest(userId: number, inspirationId: number, storage?: InspirationRecoveryStorage | null): PendingCommentRequest | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    const value = target.getItem(commentStorageKey(userId, inspirationId));
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<PendingCommentRequest>;
    if (parsed.userId !== userId || (parsed.inspirationId !== undefined && parsed.inspirationId !== inspirationId)
      || typeof parsed.content !== 'string' || typeof parsed.clientRequestId !== 'string'
      || !requestIdPattern.test(parsed.clientRequestId)) return null;
    return {
      userId,
      inspirationId,
      content: parsed.content,
      clientRequestId: parsed.clientRequestId,
      needsVerification: parsed.needsVerification === true,
    };
  } catch {
    return null;
  }
}

export function commentRequestMatchesStored(inspirationId: number, pending: PendingCommentRequest, storage?: InspirationRecoveryStorage | null) {
  if (pending.inspirationId !== inspirationId) return false;
  const stored = readStoredCommentRequest(pending.userId, inspirationId, storage);
  return Boolean(stored
    && stored.userId === pending.userId
    && stored.inspirationId === inspirationId
    && stored.clientRequestId === pending.clientRequestId.toLowerCase()
    && stored.content === pending.content
    && stored.needsVerification === pending.needsVerification);
}

export function persistCommentRequest(inspirationId: number, pending: PendingCommentRequest, storage?: InspirationRecoveryStorage | null) {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.setItem(commentStorageKey(pending.userId, inspirationId), JSON.stringify(pending));
    return commentRequestMatchesStored(inspirationId, pending, target);
  } catch {
    return false;
  }
}

export function removeStoredCommentRequest(userId: number, inspirationId: number, clientRequestId?: string, storage?: InspirationRecoveryStorage | null) {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    const key = commentStorageKey(userId, inspirationId);
    const stored = readStoredCommentRequest(userId, inspirationId, target);
    if (!clientRequestId || stored?.clientRequestId === clientRequestId) target.removeItem(key);
  } catch {
    // Storage cleanup is best-effort; server-side idempotency remains authoritative.
  }
}

export function readStoredInspirationCreate(userId: number, storage?: InspirationRecoveryStorage | null): PendingInspirationCreate | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    const value = target.getItem(inspirationCreateStorageKey(userId));
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<PendingInspirationCreate>;
    if (parsed.userId !== userId || typeof parsed.clientRequestId !== 'string'
      || !requestIdPattern.test(parsed.clientRequestId)
      || typeof parsed.title !== 'string' || typeof parsed.description !== 'string' || typeof parsed.category !== 'string') return null;
    return {
      userId,
      clientRequestId: parsed.clientRequestId,
      title: parsed.title,
      description: parsed.description,
      category: parsed.category,
      needsVerification: parsed.needsVerification === true,
    };
  } catch {
    return null;
  }
}

export function inspirationCreateMatchesStored(pending: PendingInspirationCreate, storage?: InspirationRecoveryStorage | null) {
  const stored = readStoredInspirationCreate(pending.userId, storage);
  return Boolean(stored
    && stored.userId === pending.userId
    && stored.clientRequestId.toLowerCase() === pending.clientRequestId.toLowerCase()
    && stored.title === pending.title
    && stored.description === pending.description
    && stored.category === pending.category
    && stored.needsVerification === pending.needsVerification);
}

export function persistInspirationCreate(pending: PendingInspirationCreate, storage?: InspirationRecoveryStorage | null): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.setItem(inspirationCreateStorageKey(pending.userId), JSON.stringify(pending));
    return inspirationCreateMatchesStored(pending, target);
  } catch {
    return false;
  }
}

export function removeStoredInspirationCreate(userId: number, clientRequestId?: string, storage?: InspirationRecoveryStorage | null) {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    const stored = readStoredInspirationCreate(userId, target);
    if (!clientRequestId || stored?.clientRequestId === clientRequestId) {
      target.removeItem(inspirationCreateStorageKey(userId));
    }
  } catch {
    // Storage cleanup is best-effort; server-side idempotency remains authoritative.
  }
}
