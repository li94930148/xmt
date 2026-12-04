import assert from 'node:assert/strict';
import { expect, test, vi } from 'vitest';
import type { Production } from '../../src/types';
import { createProductionDetailMutationHandlers } from '../../src/pages/production/productionDetailMutationHandlers';
import {
  createProductionTransitionRecovery,
  fingerprintProductionContent,
  isAmbiguousProductionTransitionError,
  readProductionTransitionRecovery,
  writeProductionTransitionRecovery,
  type ProductionTransitionRecovery,
} from '../../src/pages/production/productionTransitionRecovery';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

function recovery(overrides: Partial<ProductionTransitionRecovery> = {}): ProductionTransitionRecovery {
  return {
    version: 1,
    userId: 91,
    productionId: 77,
    operation: 'review-submit',
    previousStatus: 'draft',
    targetStatus: 'review',
    contentFingerprint: 'a'.repeat(64),
    phase: 'uncertain',
    ...overrides,
  };
}

test('transition markers are scoped to the same user and production', () => {
  const storage = new MemoryStorage();
  const marker = recovery();
  const recoveredMarker = { ...marker, previousVersion: undefined, versionAction: undefined };

  writeProductionTransitionRecovery('77', 91, marker, storage);

  assert.deepEqual(readProductionTransitionRecovery('77', 91, storage), recoveredMarker);
  assert.equal(readProductionTransitionRecovery('77', 92, storage), null);
  assert.equal(readProductionTransitionRecovery('78', 91, storage), null);
});

test('legacy transition markers migrate only after a valid scoped read', () => {
  const storage = new MemoryStorage();
  const legacyKey = 'xmt:production-transition-recovery:77';
  const currentKey = 'xmt:production-transition-recovery:v1:user:91:production:77';
  const marker = recovery({ phase: 'ready' });
  storage.setItem(legacyKey, JSON.stringify(marker));

  assert.deepEqual(readProductionTransitionRecovery('77', 91, storage), { ...marker, previousVersion: undefined, versionAction: undefined });
  assert.deepEqual(JSON.parse(storage.getItem(currentKey) || 'null'), JSON.parse(JSON.stringify(marker)));
  assert.equal(storage.getItem(legacyKey), null);

  const foreignStorage = new MemoryStorage();
  foreignStorage.setItem(legacyKey, JSON.stringify(marker));
  assert.equal(readProductionTransitionRecovery('77', 92, foreignStorage), null);
  assert.equal(foreignStorage.getItem(legacyKey), JSON.stringify(marker));
});

test('invalid markers fail closed and cannot be written as another record', () => {
  const storage = new MemoryStorage();
  const key = 'xmt:production-transition-recovery:v1:user:91:production:77';
  storage.setItem(key, JSON.stringify(recovery({ contentFingerprint: 'bad' })));
  assert.equal(readProductionTransitionRecovery('77', 91, storage), null);

  assert.throws(
    () => writeProductionTransitionRecovery('78', 91, recovery(), storage),
    /无法保存本次状态核实标记/,
  );
  assert.equal(JSON.parse(storage.getItem(key) || 'null')?.contentFingerprint, 'bad');
});

test('marker cleanup removes only matching legacy ownership and write failures stay fail closed', () => {
  const storage = new MemoryStorage();
  const legacyKey = 'xmt:production-transition-recovery:77';
  storage.setItem(legacyKey, JSON.stringify(recovery()));
  writeProductionTransitionRecovery('77', 91, null, storage);
  assert.equal(storage.getItem(legacyKey), null);

  const foreignLegacy = recovery({ userId: 92 });
  storage.setItem(legacyKey, JSON.stringify(foreignLegacy));
  writeProductionTransitionRecovery('77', 91, null, storage);
  assert.equal(storage.getItem(legacyKey), JSON.stringify(foreignLegacy));

  const unreadableAfterWrite = {
    getItem() { return null; },
    setItem() {},
    removeItem() {},
  } as unknown as Storage;
  assert.throws(() => writeProductionTransitionRecovery('77', 91, recovery(), unreadableAfterWrite), /操作未发送/);
});

test('only ambiguous transition failures require status recovery', () => {
  assert.equal(isAmbiguousProductionTransitionError(new Error('network unavailable')), true);
  assert.equal(isAmbiguousProductionTransitionError({ status: 503 }), true);
  assert.equal(isAmbiguousProductionTransitionError({ status: 409 }), false);
  assert.equal(isAmbiguousProductionTransitionError({ status: 403 }), false);
});

test('transition recovery creation accepts each supported write operation', async () => {
  const cases: Array<{
    operation: ProductionTransitionRecovery['operation'];
    previousStatus: string;
    targetStatus: string;
    version?: { previousVersion: string; versionAction?: 'minor' | 'major' };
  }> = [
    { operation: 'review-submit', previousStatus: 'draft', targetStatus: 'review' },
    { operation: 'status-update', previousStatus: 'rejected', targetStatus: 'draft' },
    { operation: 'version-save', previousStatus: 'review', targetStatus: 'review', version: { previousVersion: 'v1.0', versionAction: 'minor' } },
    { operation: 'delete', previousStatus: 'approved', targetStatus: 'deleted', version: { previousVersion: 'v2.0' } },
  ];

  for (const item of cases) {
    const result = await createProductionTransitionRecovery({
      id: '77', userId: 91, productionId: 77, content: '确认后的正文', ...item,
    });
    assert.equal(result.userId, 91);
    assert.equal(result.productionId, 77);
    assert.equal(result.operation, item.operation);
    assert.equal(result.phase, 'uncertain');
    assert.equal(result.contentFingerprint.length, 64);
  }
});

test('invalid transitions and incomplete identity fail before creating a marker', async () => {
  await assert.rejects(
    createProductionTransitionRecovery({ id: '77', userId: 91, productionId: 77, operation: 'review-submit', previousStatus: 'draft', targetStatus: 'approved', content: '正文' }),
    /状态变更与当前流程不匹配/,
  );
  await assert.rejects(
    createProductionTransitionRecovery({ id: '77', userId: 91, productionId: 77, operation: 'version-save', previousStatus: 'draft', targetStatus: 'draft', content: '正文', version: { previousVersion: 'v1.0' } }),
    /状态变更与当前流程不匹配/,
  );
  await assert.rejects(
    createProductionTransitionRecovery({ id: '77', userId: undefined, productionId: 77, operation: 'delete', previousStatus: 'draft', targetStatus: 'deleted', content: '正文', version: { previousVersion: 'v1.0' } }),
    /账号或创作记录尚未确认/,
  );
});

test('explicit retries require identical content, status and version scope', async () => {
  const marker = await createProductionTransitionRecovery({
    id: '77', userId: 91, productionId: 77, operation: 'version-save', previousStatus: 'draft', targetStatus: 'draft',
    content: '已保存正文', version: { previousVersion: 'v1.0', versionAction: 'major' },
  });

  await assert.rejects(
    createProductionTransitionRecovery({
      id: '77', userId: 91, productionId: 77, operation: 'version-save', previousStatus: 'draft', targetStatus: 'draft',
      content: '不同正文', existing: marker, version: { previousVersion: 'v1.0', versionAction: 'major' },
    }),
    /待重试内容或状态已变化/,
  );
  await assert.rejects(
    createProductionTransitionRecovery({
      id: '77', userId: 91, productionId: 77, operation: 'version-save', previousStatus: 'draft', targetStatus: 'draft',
      content: '已保存正文', existing: marker, version: { previousVersion: 'v2.0', versionAction: 'major' },
    }),
    /待重试内容或状态已变化/,
  );
  const retry = await createProductionTransitionRecovery({
    id: '77', userId: 91, productionId: 77, operation: 'version-save', previousStatus: 'draft', targetStatus: 'draft',
    content: '已保存正文', existing: { ...marker, phase: 'ready' }, version: { previousVersion: 'v1.0', versionAction: 'major' },
  });
  assert.equal(retry.phase, 'uncertain');
});

type MutationOptions = Parameters<typeof createProductionDetailMutationHandlers>[0];
type MutationWorkflowApi = Awaited<ReturnType<MutationOptions['loadProductionApi']>>;

function mutationHandlers(overrides: Partial<MutationOptions> = {}) {
  const updateProduction = vi.fn(async () => ({ message: 'updated', version: 'v1.1' }));
  const deleteProduction = vi.fn(async () => ({ message: 'deleted' }));
  const fetchData = vi.fn(async () => 'success' as const);
  const verifyPendingStatusTransition = vi.fn(async () => {});
  const navigate = vi.fn();
  const addNotification = vi.fn();
  const confirmedRefreshLockRef = { current: false };
  const productionMutationLockRef = { current: false };
  const pendingStatusTransitionRef = { current: null as ProductionTransitionRecovery | null };
  const setConfirmedStatusRefreshPending = vi.fn();
  const defaultOptions: MutationOptions = {
    production: { id: 77, topic_id: 900, status: 'review', content: 'server body', version: 'v1.0', topic_title: '稿件' } as Production,
    authUserId: 91,
    editStatus: 'review',
    canEditSelectedVersion: true,
    canReviewProduction: false,
    superseded: null,
    pendingStatusTransitionRef,
    productionMutationLockRef,
    confirmedRefreshLockRef,
    persistedContentRef: { current: 'server body' },
    latestEditContentRef: { current: 'server body' },
    currentProductionIdRef: { current: '77' },
    flushProductionEditorBeforeMutation: vi.fn(async () => true),
    getFlushedProductionEditorContent: vi.fn(() => 'server body'),
    flushReviewEditor: vi.fn(async () => ({ status: 'synced' as const })),
    prepareStatusTransition: vi.fn(async (operation, previousStatus, targetStatus, content, existing, version) => ({
      version: 1 as const,
      userId: 91,
      productionId: 77,
      operation,
      previousStatus,
      targetStatus,
      contentFingerprint: await fingerprintProductionContent(content),
      previousVersion: version?.previousVersion,
      versionAction: version?.versionAction,
      phase: 'uncertain' as const,
      ...existing,
    })),
    verifyPendingStatusTransition,
    updatePendingStatusTransition: vi.fn((value) => { pendingStatusTransitionRef.current = value; }),
    loadProductionApi: vi.fn(async () => ({ updateProduction, deleteProduction } as unknown as MutationWorkflowApi)),
    fetchData,
    setProductionContentDocument: vi.fn(async () => true),
    addNotification,
    setProduction: vi.fn() as unknown as MutationOptions['setProduction'],
    setEditData: vi.fn() as unknown as MutationOptions['setEditData'],
    setSelectedVersionId: vi.fn() as unknown as MutationOptions['setSelectedVersionId'],
    setSuperseded: vi.fn() as unknown as MutationOptions['setSuperseded'],
    setShowDeleteModal: vi.fn() as unknown as MutationOptions['setShowDeleteModal'],
    setReviewSubmitPhase: vi.fn() as unknown as MutationOptions['setReviewSubmitPhase'],
    setStatusUpdating: vi.fn() as unknown as MutationOptions['setStatusUpdating'],
    setVersionSaving: vi.fn() as unknown as MutationOptions['setVersionSaving'],
    setDeleting: vi.fn() as unknown as MutationOptions['setDeleting'],
    setConfirmedVersionRefreshPending: vi.fn() as unknown as MutationOptions['setConfirmedVersionRefreshPending'],
    setConfirmedReviewRefreshPending: vi.fn() as unknown as MutationOptions['setConfirmedReviewRefreshPending'],
    setConfirmedStatusRefreshPending,
    getUserFacingErrorMessage: (error, fallback) => error instanceof Error ? error.message : fallback,
    productionStatusLabel: (status) => status,
    celebrateMilestone: vi.fn(),
    navigate,
  };
  const options = { ...defaultOptions, ...overrides };
  return {
    handlers: createProductionDetailMutationHandlers(options),
    options,
    updateProduction,
    deleteProduction,
    fetchData,
    verifyPendingStatusTransition,
    navigate,
    setConfirmedStatusRefreshPending,
    confirmedRefreshLockRef,
    productionMutationLockRef,
  };
}

test('status mutation writes only after recovery is prepared, then refreshes once', async () => {
  const trace: string[] = [];
  const prepareStatusTransition: MutationOptions['prepareStatusTransition'] = async (operation, previousStatus, targetStatus, content) => {
      trace.push('recovery');
      return {
        version: 1, userId: 91, productionId: 77, operation, previousStatus, targetStatus,
        contentFingerprint: await fingerprintProductionContent(content), phase: 'uncertain',
      };
  };
  const setup = mutationHandlers({ prepareStatusTransition: vi.fn(prepareStatusTransition) });
  setup.updateProduction.mockImplementation(async () => {
    trace.push('write');
    return { message: 'updated', version: 'v1.1' };
  });

  await setup.handlers.handleStatusUpdate('approved');

  expect(setup.options.addNotification).toHaveBeenCalledWith(expect.objectContaining({ title: '状态更新成功', type: 'success' }));
  expect(setup.options.loadProductionApi).toHaveBeenCalledTimes(1);
  expect(trace).toEqual(['recovery', 'write']);
  expect(setup.updateProduction).toHaveBeenCalledTimes(1);
  expect(setup.updateProduction).toHaveBeenCalledWith(77, expect.objectContaining({ status: 'approved', content: 'server body' }));
  expect(setup.fetchData).toHaveBeenCalledTimes(1);
  expect(setup.setConfirmedStatusRefreshPending).toHaveBeenCalledWith(true);
  expect(setup.confirmedRefreshLockRef.current).toBe(true);
  expect(setup.productionMutationLockRef.current).toBe(false);
});

test('ambiguous mutation failure is verified without a second write', async () => {
  const setup = mutationHandlers();
  setup.updateProduction.mockRejectedValueOnce(new Error('network unavailable'));

  await setup.handlers.handleStatusUpdate('approved');

  expect(setup.updateProduction).toHaveBeenCalledTimes(1);
  expect(setup.verifyPendingStatusTransition).toHaveBeenCalledTimes(1);
  expect(setup.productionMutationLockRef.current).toBe(false);
});

test('unconfirmed editor and denied permissions never reach the API', async () => {
  const denied = mutationHandlers({ canEditSelectedVersion: false, canReviewProduction: false });
  await denied.handlers.handleStatusUpdate('approved');
  expect(denied.updateProduction).not.toHaveBeenCalled();

  const unflushed = mutationHandlers({
    flushReviewEditor: vi.fn(async () => ({ status: 'timed_out' as const })),
  });
  await unflushed.handlers.handleSubmitReview();
  expect(unflushed.updateProduction).not.toHaveBeenCalled();
  expect(unflushed.options.addNotification).toHaveBeenCalledWith(expect.objectContaining({ title: '正文尚未确认保存' }));
});

test('version save and delete use their matching write endpoints', async () => {
  const versionSave = mutationHandlers();
  await versionSave.handlers.handleVersionedSave('minor');
  expect(versionSave.updateProduction).toHaveBeenCalledTimes(1);
  expect(versionSave.updateProduction).toHaveBeenCalledWith(77, expect.objectContaining({ change_type: 'minor', version_action: 'minor' }));
  expect(versionSave.fetchData).toHaveBeenCalledTimes(1);

  const deletion = mutationHandlers();
  await deletion.handlers.handleDelete();
  expect(deletion.deleteProduction).toHaveBeenCalledWith(77);
  expect(deletion.navigate).toHaveBeenCalledWith('/production');
});
