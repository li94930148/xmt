import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearSafeDraft, readSafeDraftValue, userSafeDraftKey, writeSafeDraft } from '../../src/platform/safe-draft.js';

const values = new Map<string, string>();
let storageWritesAvailable = true;
let storageDeletesAvailable = true;
let storageDeletesApplied = true;

beforeEach(() => {
  values.clear();
  storageWritesAvailable = true;
  storageDeletesAvailable = true;
  storageDeletesApplied = true;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!storageWritesAvailable) throw new Error('storage quota exceeded');
      values.set(key, value);
    },
    removeItem: (key: string) => {
      if (!storageDeletesAvailable) throw new Error('storage deletion unavailable');
      if (storageDeletesApplied) values.delete(key);
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('mobile safe draft storage', () => {
  test('isolates drafts by account and keeps legacy unscoped drafts out of other accounts', () => {
    expect(readSafeDraftValue('daily:2026-08-13')).toBeNull();
    const firstAccount = userSafeDraftKey(1, 'daily:2026-08-13')!;
    const secondAccount = userSafeDraftKey(2, 'daily:2026-08-13')!;
    expect(userSafeDraftKey(null, 'daily:2026-08-13')).toBeNull();
    expect(userSafeDraftKey(0, 'daily:2026-08-13')).toBeNull();
    writeSafeDraft(firstAccount, '第一位账号的日报');
    expect(readSafeDraftValue(secondAccount)).toBeNull();
    expect(readSafeDraftValue(firstAccount)).toBe('第一位账号的日报');
    expect(writeSafeDraft('daily:2026-08-13', [{ sectionKey: 'today', contentMd: '完成移动端验证' }])).toBe(true);
    expect(readSafeDraftValue(secondAccount)).toBeNull();
    expect(readSafeDraftValue('daily:2026-08-13')).toEqual([{ sectionKey: 'today', contentMd: '完成移动端验证' }]);
  });

  test('failed writes do not replace the last recoverable draft', () => {
    const key = userSafeDraftKey(1, 'daily:2026-08-13')!;
    writeSafeDraft(key, '第一位账号的日报');
    storageWritesAvailable = false;
    expect(writeSafeDraft(key, '无法持久化的内容')).toBe(false);
    expect(readSafeDraftValue(key)).toBe('第一位账号的日报');
  });

  test('failed deletes preserve recoverable data and allow a later retry', () => {
    const key = 'daily:2026-08-13';
    const value = [{ sectionKey: 'today', contentMd: '完成移动端验证' }];
    writeSafeDraft(key, value);
    storageDeletesAvailable = false;
    expect(clearSafeDraft(key)).toBe(false);
    expect(readSafeDraftValue(key)).toEqual(value);
    storageDeletesAvailable = true;
    storageDeletesApplied = false;
    expect(clearSafeDraft(key)).toBe(false);
    expect(readSafeDraftValue(key)).toEqual(value);
    storageDeletesApplied = true;
    expect(clearSafeDraft(key)).toBe(true);
    expect(readSafeDraftValue(key)).toBeNull();
    expect(clearSafeDraft(key)).toBe(true);
  });

  test('clearing one account draft leaves another account draft intact', () => {
    const firstAccount = userSafeDraftKey(1, 'daily:2026-08-13')!;
    const secondAccount = userSafeDraftKey(2, 'daily:2026-08-13')!;
    writeSafeDraft(firstAccount, '第一位账号的日报');
    writeSafeDraft(secondAccount, '第二位账号的日报');
    expect(clearSafeDraft(secondAccount)).toBe(true);
    expect(readSafeDraftValue(firstAccount)).toBe('第一位账号的日报');
  });
});
