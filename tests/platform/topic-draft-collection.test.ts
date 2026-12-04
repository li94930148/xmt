import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  clearTopicDraftCollection,
  legacyDesktopTopicDraftKey,
  persistTopicDraftCollection,
  readTopicDraftCollection,
  removeTopicDraftEntry,
  topicDraftKey,
  upsertTopicDraftEntry,
  type TopicDraft,
} from '../../src/utils/topicDraft.js';
import { readSafeDraftValue } from '../../src/platform/safe-draft.js';

let values = new Map<string, string>();
let storageWritesAvailable = true;
const unavailableDeleteKeys = new Set<string>();
const deleteAttempts: string[] = [];

beforeEach(() => {
  values = new Map<string, string>();
  storageWritesAvailable = true;
  unavailableDeleteKeys.clear();
  deleteAttempts.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!storageWritesAvailable) throw new Error('storage quota exceeded');
      values.set(key, value);
    },
    removeItem: (key: string) => {
      deleteAttempts.push(key);
      if (unavailableDeleteKeys.has(key)) throw new Error('storage deletion unavailable');
      values.delete(key);
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const oldDraft: TopicDraft = {
  title: '旧版单草稿继续编辑', platform: '小红书', deadline: '', assignee_id: '3',
  projectBackground: '保留旧内容', targetAudience: '', expectedGoal: '', budget: '', outline: '大纲',
};

function getKeys() {
  return { key: topicDraftKey(21)!, legacyKey: legacyDesktopTopicDraftKey(21)! };
}

function seedSubmittedDraftCopies(key: string, legacyKey: string, value: unknown) {
  values.set(`xmt:safe-draft:v1:${key}`, JSON.stringify({ savedAt: Date.now(), value }));
  values.set(`xmt:safe-draft:v1:${legacyKey}`, JSON.stringify({ savedAt: Date.now(), value: oldDraft }));
}

describe('topic draft collection storage', () => {
  test('migrates a single legacy draft and keeps multiple entries recoverable', () => {
    const { key, legacyKey } = getKeys();
    values.set(`xmt:safe-draft:v1:${legacyKey}`, JSON.stringify({ savedAt: Date.now(), value: oldDraft }));
    let collection = readTopicDraftCollection(key, legacyKey);
    expect(collection.drafts).toHaveLength(1);
    expect(collection.drafts[0].draft).toEqual(oldDraft);
    expect(collection.activeDraftId).toBe(collection.drafts[0].id);
    expect(readSafeDraftValue(key)).toMatchObject({ schemaVersion: 1 });

    const firstId = collection.drafts[0].id;
    const secondDraft = { ...oldDraft, title: '第二份独立草稿', platform: '抖音' };
    collection = {
      ...collection,
      activeDraftId: firstId,
      drafts: upsertTopicDraftEntry(collection.drafts, firstId, { ...oldDraft, title: '续写后的第一份草稿' }, 200),
    };
    collection.drafts = upsertTopicDraftEntry(collection.drafts, 'draft-second', secondDraft, 300);
    expect(persistTopicDraftCollection(key, legacyKey, collection)).toBe(true);

    const restored = readTopicDraftCollection(key, legacyKey);
    expect(restored.activeDraftId).toBe(firstId);
    expect(restored.drafts.map((entry) => entry.draft.title)).toEqual(['第二份独立草稿', '续写后的第一份草稿']);
    expect(restored.drafts.find((entry) => entry.id === firstId)?.draft.platform).toBe('小红书');
    expect(removeTopicDraftEntry(restored.drafts, 'draft-second').map((entry) => entry.id)).toEqual([firstId]);

    expect(clearTopicDraftCollection(key, legacyKey)).toBe(true);
    values.set(`xmt:safe-draft:v1:${legacyKey}`, JSON.stringify({ savedAt: Date.now(), value: oldDraft }));
    expect(readTopicDraftCollection(key, legacyKey).drafts[0]?.draft.title).toBe(oldDraft.title);
    expect(readSafeDraftValue(legacyKey)).toBeNull();
  });

  test('keeps a migrated draft usable when local storage writes fail', () => {
    const { key, legacyKey } = getKeys();
    values.set(`xmt:safe-draft:v1:${key}`, JSON.stringify({ savedAt: Date.now(), value: oldDraft }));
    storageWritesAvailable = false;
    const collection = readTopicDraftCollection(key, legacyKey);
    expect(collection.drafts[0]?.draft.title).toBe(oldDraft.title);
    expect(readSafeDraftValue(key)).toMatchObject({ title: oldDraft.title });
    expect(persistTopicDraftCollection(key, legacyKey, { ...collection, activeDraftId: 'new-active', drafts: [] })).toBe(false);
  });

  test('reports partial cleanup failures, preserves remaining copies, and can retry', () => {
    const { key, legacyKey } = getKeys();
    const currentStorageKey = `xmt:safe-draft:v1:${key}`;
    const legacyStorageKey = `xmt:safe-draft:v1:${legacyKey}`;

    seedSubmittedDraftCopies(key, legacyKey, { title: '待清理草稿' });
    unavailableDeleteKeys.add(currentStorageKey);
    expect(clearTopicDraftCollection(key, legacyKey)).toBe(false);
    expect(deleteAttempts).toEqual([currentStorageKey, legacyStorageKey]);
    expect(readSafeDraftValue(key)).not.toBeNull();
    expect(readSafeDraftValue(legacyKey)).toBeNull();

    unavailableDeleteKeys.clear();
    seedSubmittedDraftCopies(key, legacyKey, { title: '待清理草稿' });
    unavailableDeleteKeys.add(legacyStorageKey);
    expect(clearTopicDraftCollection(key, legacyKey)).toBe(false);
    expect(readSafeDraftValue(key)).toBeNull();
    expect(readSafeDraftValue(legacyKey)).toEqual(oldDraft);

    unavailableDeleteKeys.clear();
    expect(clearTopicDraftCollection(key, legacyKey)).toBe(true);
    expect(readTopicDraftCollection(key, legacyKey).drafts).toHaveLength(0);
    expect(clearTopicDraftCollection(null)).toBe(true);
  });
});
