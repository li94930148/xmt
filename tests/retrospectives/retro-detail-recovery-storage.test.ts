import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  actionUpdateRecoveryToken,
  clearRetroSnapshotMarker,
  hasValidRecoveryMarkerFingerprint,
  parsePendingRetroActionCreate,
  parsePendingRetroActionUpdate,
  parsePendingRetroSnapshot,
  parsePendingRetroSummaryUpdate,
  persistRetroSnapshotMarker,
  readPendingRetroSnapshot,
  retroActionCreateStorageKey,
  retroActionUpdateStorageKey,
  retroSnapshotStorageKey,
  retroSummaryUpdateStorageKey,
  serializeRecoveryMarker,
  writeRecoveryMarkerAndReadBack,
  type PendingRetroActionCreate,
  type PendingRetroActionUpdate,
  type PendingRetroSnapshotRecovery,
  type PendingRetroSummaryUpdate,
  type RetroRecoveryStorage,
} from '../../src/pages/retrospectiveDetailRecoveryStorage';

class MemoryStorage implements RetroRecoveryStorage {
  private values = new Map<string, string>();
  setMode: 'normal' | 'drop' | 'other' | 'write_then_throw' = 'normal';
  failReads = false;

  getItem(key: string) {
    if (this.failReads) throw new Error('storage unavailable');
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    const mode = this.setMode;
    this.setMode = 'normal';
    if (mode === 'drop') return;
    if (mode === 'other') {
      this.values.set(key, JSON.stringify({ requestId: '223e4567-e89b-42d3-a456-426614174000' }));
      return;
    }
    this.values.set(key, value);
    if (mode === 'write_then_throw') throw new Error('write confirmation missing');
  }
  removeItem(key: string) { this.values.delete(key); }
}

const requestA = '123e4567-e89b-42d3-a456-426614174000';

function makeSnapshot(overrides: Partial<PendingRetroSnapshotRecovery> = {}): PendingRetroSnapshotRecovery {
  return { actorId: 5, retroId: 81, requestId: requestA, beforeSnapshotIds: [12, 13], ...overrides };
}

function makeSummary(overrides: Partial<PendingRetroSummaryUpdate> = {}): PendingRetroSummaryUpdate {
  return {
    actorId: 5,
    retroId: 81,
    requestId: requestA,
    payload: { title: '出行观察', summaryMd: '公交运力与天气有关。', version: 3 },
    phase: 'status',
    ...overrides,
  };
}

function makeActionCreate(overrides: Partial<PendingRetroActionCreate> = {}): PendingRetroActionCreate {
  return {
    actorId: 5,
    retroId: 81,
    requestId: requestA,
    payload: { title: '核对雨天班次' },
    ...overrides,
  };
}

function makeActionUpdate(overrides: Partial<PendingRetroActionUpdate> = {}): PendingRetroActionUpdate {
  return {
    actorId: 5,
    actionId: 27,
    retroId: 81,
    requestId: requestA,
    payload: { status: 'doing' },
    phase: 'status',
    ...overrides,
  };
}

test('snapshot recovery is scoped, fingerprinted, and only clears its own request', () => {
  const storage = new MemoryStorage();
  const marker = makeSnapshot();
  assert.equal(persistRetroSnapshotMarker(storage, marker), true);
  assert.equal(persistRetroSnapshotMarker(storage, marker), false);
  assert.deepEqual(readPendingRetroSnapshot(storage, 5, 81), { marker, error: '' });
  assert.deepEqual(readPendingRetroSnapshot(storage, 6, 81), { marker: null, error: '' });
  assert.equal(clearRetroSnapshotMarker(storage, { ...marker, requestId: '223e4567-e89b-42d3-a456-426614174000' }), false);
  assert.equal(clearRetroSnapshotMarker(storage, marker), true);
  assert.equal(storage.getItem(retroSnapshotStorageKey(5, 81)), null);
});

test('snapshot recovery rejects duplicate, foreign, and tampered records', () => {
  const marker = makeSnapshot();
  assert.equal(parsePendingRetroSnapshot(serializeRecoveryMarker({ ...marker, beforeSnapshotIds: [12, 12] }), 5, 81), null);
  assert.equal(parsePendingRetroSnapshot(serializeRecoveryMarker(marker), 6, 81), null);
  const tampered = JSON.parse(serializeRecoveryMarker(marker)) as Record<string, unknown>;
  tampered.retroId = 82;
  assert.equal(parsePendingRetroSnapshot(JSON.stringify(tampered), 5, 81), null);
});

test('marker fingerprints allow legacy records without fingerprints and detect tampering', () => {
  assert.equal(hasValidRecoveryMarkerFingerprint({ requestId: requestA }), true);
  const marked = JSON.parse(serializeRecoveryMarker({ requestId: requestA, phase: 'status' })) as Record<string, unknown>;
  assert.equal(hasValidRecoveryMarkerFingerprint(marked), true);
  marked.phase = 'conflict_detail';
  assert.equal(hasValidRecoveryMarkerFingerprint(marked), false);
});

test('read-back reports stored, cleared, conflicting, and unavailable recovery markers', () => {
  const key = retroSummaryUpdateStorageKey(5, 81);
  const marker = makeSummary();
  const storage = new MemoryStorage();
  assert.equal(writeRecoveryMarkerAndReadBack(storage, key, marker), 'written');

  storage.removeItem(key);
  storage.setMode = 'drop';
  assert.equal(writeRecoveryMarkerAndReadBack(storage, key, marker), 'cleared');

  storage.setMode = 'other';
  assert.equal(writeRecoveryMarkerAndReadBack(storage, key, marker), 'other');

  storage.setMode = 'write_then_throw';
  assert.equal(writeRecoveryMarkerAndReadBack(storage, key, marker), 'written');

  storage.failReads = true;
  assert.equal(writeRecoveryMarkerAndReadBack(storage, key, marker), 'unavailable');
});

test('summary recovery checks its actor, retrospective, version, and phase', () => {
  const marker = makeSummary();
  const serialized = serializeRecoveryMarker(marker);
  assert.deepEqual(parsePendingRetroSummaryUpdate(serialized, 5, 81), marker);
  assert.equal(parsePendingRetroSummaryUpdate(serialized, 6, 81), null);
  assert.equal(parsePendingRetroSummaryUpdate(serialized, 5, 82), null);
  assert.equal(parsePendingRetroSummaryUpdate(serializeRecoveryMarker({ ...marker, payload: { ...marker.payload, version: 0 } }), 5, 81), null);
  assert.equal(parsePendingRetroSummaryUpdate(serializeRecoveryMarker({ ...marker, phase: 'other' }), 5, 81), null);
});

test('action create recovery normalizes optional fields and rejects invalid titles', () => {
  const marker = makeActionCreate();
  assert.deepEqual(parsePendingRetroActionCreate(serializeRecoveryMarker(marker), 5, 81), {
    ...marker,
    payload: { title: '核对雨天班次', descriptionMd: '', ownerId: null, dueDate: null },
  });
  assert.equal(parsePendingRetroActionCreate(serializeRecoveryMarker({ ...marker, payload: { title: '  ' } }), 5, 81), null);
  assert.equal(retroActionCreateStorageKey(5, 81), 'xmt:retro-action-create:5:81');
});

test('action update recovery validates fields and scopes request tokens', () => {
  const marker = makeActionUpdate();
  const parsed = parsePendingRetroActionUpdate(serializeRecoveryMarker(marker), 5, 27, 81);
  assert.deepEqual(parsed, { ...marker, resetTableDraftOnSuccess: true });
  assert.equal(parsePendingRetroActionUpdate(serializeRecoveryMarker(marker), 6, 27, 81), null);
  assert.equal(parsePendingRetroActionUpdate(serializeRecoveryMarker({ ...marker, payload: { unexpected: true } }), 5, 27, 81), null);
  assert.equal(actionUpdateRecoveryToken(marker), '5:27:123e4567-e89b-42d3-a456-426614174000:status');
  assert.equal(retroActionUpdateStorageKey(5, 27), 'xmt:retro-action-update:5:27');
});

test('snapshot storage errors fail closed with an actionable message', () => {
  const storage = new MemoryStorage();
  storage.failReads = true;
  assert.match(readPendingRetroSnapshot(storage, 5, 81).error, /暂不可用/);
  assert.equal(readPendingRetroSnapshot(storage, 0, 81).error, '');
});
