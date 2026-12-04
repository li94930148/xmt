import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  commentRecoveryKey,
  commentRequestMatchesStored,
  inspirationCreateMatchesStored,
  persistCommentRequest,
  persistInspirationCreate,
  persistInspirationVote,
  readStoredCommentRequest,
  readStoredInspirationCreate,
  readStoredInspirationVote,
  readStoredInspirationVotes,
  removeStoredCommentRequest,
  removeStoredInspirationCreate,
  removeStoredInspirationVote,
  voteRecoveryKey,
  type InspirationRecoveryStorage,
  type PendingCommentRequest,
  type PendingInspirationCreate,
  type PendingInspirationVote,
} from '../../src/pages/inspirationRecoveryStorage';

class MemoryStorage implements InspirationRecoveryStorage {
  private values = new Map<string, string>();
  dropNextWrite = false;
  keepNextRemovedValue = false;

  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.dropNextWrite) {
      this.dropNextWrite = false;
      return;
    }
    this.values.set(key, value);
  }
  removeItem(key: string) {
    if (this.keepNextRemovedValue) {
      this.keepNextRemovedValue = false;
      return;
    }
    this.values.delete(key);
  }
}

const requestA = '123e4567-e89b-42d3-a456-426614174000';
const requestB = '223e4567-e89b-42d3-a456-426614174000';

function makeVote(overrides: Partial<PendingInspirationVote> = {}): PendingInspirationVote {
  return {
    clientRequestId: requestA,
    userId: 7,
    inspirationId: 901,
    desiredVoted: true,
    needsVerification: true,
    ...overrides,
  };
}

function makeComment(overrides: Partial<PendingCommentRequest> = {}): PendingCommentRequest {
  return {
    clientRequestId: requestA,
    content: '补充一下这个选题的开头。',
    inspirationId: 901,
    userId: 7,
    needsVerification: true,
    ...overrides,
  };
}

function makeCreate(overrides: Partial<PendingInspirationCreate> = {}): PendingInspirationCreate {
  return {
    clientRequestId: requestA,
    userId: 7,
    title: '雨天通勤选题',
    description: '记录雨天通勤的实用经验。',
    category: '科普',
    needsVerification: false,
    ...overrides,
  };
}

test('vote recovery round-trips per account and inspiration, normalizing the request id', () => {
  const storage = new MemoryStorage();
  const uppercaseId = requestA.toUpperCase();
  assert.equal(persistInspirationVote(makeVote({ clientRequestId: uppercaseId }), storage), true);
  assert.deepEqual(readStoredInspirationVote(7, 901, storage), makeVote());
  assert.equal(readStoredInspirationVote(8, 901, storage), null);
  assert.equal(readStoredInspirationVote(7, 902, storage), null);
  assert.equal(voteRecoveryKey(7, 901), '7:901');
});

test('vote refresh scan only returns valid markers for the active account', () => {
  const storage = new MemoryStorage();
  const pending = makeVote();
  assert.equal(persistInspirationVote(pending, storage), true);
  assert.equal(persistInspirationVote(makeVote({ userId: 8, inspirationId: 902, clientRequestId: requestB }), storage), true);
  storage.setItem('xmt:inspiration-vote-pending:v1:7:903', '{broken');
  storage.setItem('xmt:inspiration-vote-pending:v1:7:not-a-number', JSON.stringify(pending));

  assert.deepEqual(readStoredInspirationVotes(7, storage), [pending]);
});

test('vote write verification fails closed and stale completion cannot remove a newer request', () => {
  const storage = new MemoryStorage();
  storage.dropNextWrite = true;
  assert.equal(persistInspirationVote(makeVote(), storage), false);
  assert.equal(readStoredInspirationVote(7, 901, storage), null);

  const current = makeVote({ clientRequestId: requestB });
  assert.equal(persistInspirationVote(current, storage), true);
  removeStoredInspirationVote(7, 901, requestA, storage);
  assert.deepEqual(readStoredInspirationVote(7, 901, storage), current);
  removeStoredInspirationVote(7, 901, requestB, storage);
  assert.equal(readStoredInspirationVote(7, 901, storage), null);
});

test('comment recovery verifies account, record, and exact content before retry', () => {
  const storage = new MemoryStorage();
  const pending = makeComment();
  assert.equal(persistCommentRequest(901, pending, storage), true);
  assert.equal(commentRequestMatchesStored(901, pending, storage), true);
  assert.equal(commentRequestMatchesStored(902, pending, storage), false);
  assert.equal(commentRequestMatchesStored(901, { ...pending, content: 'different content' }, storage), false);
  assert.equal(readStoredCommentRequest(7, 901, storage)?.userId, 7);
  assert.equal(readStoredCommentRequest(8, 901, storage), null);
  assert.equal(commentRecoveryKey(7, 901), '7:901');

  removeStoredCommentRequest(7, 901, requestB, storage);
  assert.equal(readStoredCommentRequest(7, 901, storage)?.clientRequestId, requestA);
  removeStoredCommentRequest(7, 901, requestA, storage);
  assert.equal(readStoredCommentRequest(7, 901, storage), null);
});

test('comment reader accepts legacy records without an embedded inspiration id', () => {
  const storage = new MemoryStorage();
  storage.setItem('xmt:inspiration-comment-pending:v1:7:901', JSON.stringify({
    clientRequestId: requestA,
    content: 'legacy comment',
    userId: 7,
    needsVerification: true,
  }));

  assert.deepEqual(readStoredCommentRequest(7, 901, storage), makeComment({ content: 'legacy comment' }));
});

test('create recovery verifies payload and protects a newer request from stale cleanup', () => {
  const storage = new MemoryStorage();
  const pending = makeCreate();
  assert.equal(persistInspirationCreate(pending, storage), true);
  assert.equal(readStoredInspirationCreate(7, storage)?.title, pending.title);
  assert.equal(readStoredInspirationCreate(8, storage), null);

  const replacement = makeCreate({ clientRequestId: requestB, title: '新标题' });
  assert.equal(persistInspirationCreate(replacement, storage), true);
  removeStoredInspirationCreate(7, requestA, storage);
  assert.equal(readStoredInspirationCreate(7, storage)?.clientRequestId, requestB);
  assert.equal(inspirationCreateMatchesStored(pending, storage), false);
  storage.dropNextWrite = true;
  assert.equal(persistInspirationCreate(makeCreate(), storage), false);
  removeStoredInspirationCreate(7, requestB, storage);
  assert.equal(readStoredInspirationCreate(7, storage), null);
});

test('unavailable or failing storage remains fail-closed', () => {
  const throwingStorage: InspirationRecoveryStorage = {
    get length() { throw new Error('storage disabled'); },
    key() { return null; },
    getItem() { throw new Error('storage disabled'); },
    setItem() { throw new Error('storage disabled'); },
    removeItem() { throw new Error('storage disabled'); },
  };
  assert.equal(readStoredInspirationVote(7, 901, null), null);
  assert.deepEqual(readStoredInspirationVotes(7, null), []);
  assert.equal(persistInspirationVote(makeVote(), throwingStorage), false);
  assert.equal(readStoredCommentRequest(7, 901, throwingStorage), null);
  assert.equal(persistCommentRequest(901, makeComment(), throwingStorage), false);
  assert.equal(readStoredInspirationCreate(7, throwingStorage), null);
  assert.equal(persistInspirationCreate(makeCreate(), throwingStorage), false);
});
