import assert from 'node:assert/strict';
import { afterAll, afterEach, test, vi } from 'vitest';
import { act, createElement, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { ContentEditorRuntimeHandle } from '../../src/editor/contracts/contentEditorAdapter';
import type { EditorCommandHandle } from '../../src/components/ContentEditor';
import type { Production } from '../../src/types';
import type { ProductionAutosaveRecovery } from '../../src/pages/production/productionAutosaveRecovery';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://xmt.test/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });

const [
  { createRoot },
  { useProductionAutosaveRecovery },
  { persistProductionAutosaveRecovery, readProductionAutosaveRecovery },
  { fingerprintProductionContent },
] = await Promise.all([
  import('react-dom/client'),
  import('../../src/pages/production/useProductionAutosaveRecovery'),
  import('../../src/pages/production/productionAutosaveRecovery'),
  import('../../src/pages/production/productionTransitionRecovery'),
]);

type RecoveryHook = ReturnType<typeof useProductionAutosaveRecovery>;
type HarnessState = {
  recoveryHook: RecoveryHook;
  production: Production | null;
  editContent: string;
};
type Modules = {
  workflow: {
    getProductionByIdForRecovery: ReturnType<typeof vi.fn>;
    updateProduction: ReturnType<typeof vi.fn>;
  };
  setDocument: ReturnType<typeof vi.fn>;
  notifications: Array<{ title: string; message: string; type: string }>;
  confirmPersistedContent: ReturnType<typeof vi.fn>;
};

let root: ReturnType<typeof createRoot> | null = null;
let current: HarnessState | null = null;

function makeProduction(content: string): Production {
  return {
    id: 410,
    topic_id: 910,
    topic_title: '当前选题',
    version: 'v2.0',
    content,
    status: 'draft',
    created_at: '2026-11-20 10:00:00',
    updated_at: '2026-11-21 10:00:00',
  } as Production;
}

function makeModules(serverRecord: Production): Modules {
  return {
    workflow: {
      getProductionByIdForRecovery: vi.fn(async () => serverRecord),
      updateProduction: vi.fn(),
    },
    setDocument: vi.fn(async () => true),
    notifications: [],
    confirmPersistedContent: vi.fn(),
  };
}

function mount(userId: number, modules: Modules, editorContent: string) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  function Harness() {
    const [production, setProduction] = useState<Production | null>(makeProduction('基准正文'));
    const [editData, setEditData] = useState({ content: '基准正文', status: 'draft' });
    const runtimeHandleRef = useRef<ContentEditorRuntimeHandle | null>({
      confirmPersistedContent: modules.confirmPersistedContent,
      discardPendingSaves: vi.fn(),
    } as unknown as ContentEditorRuntimeHandle);
    const outlineEditorHandleRef = useRef<EditorCommandHandle | null>({
      getContent: () => editorContent,
    } as unknown as EditorCommandHandle);
    const persistedContentRef = useRef('基准正文');
    const latestEditContentRef = useRef('基准正文');
    const pendingStatusTransitionRef = useRef(null);
    const confirmedRefreshLockRef = useRef(false);
    const recoveryHook = useProductionAutosaveRecovery({
      id: '410',
      userId,
      production,
      canEditSelectedVersion: true,
      editStatus: editData.status,
      productionDraftKey: null,
      runtimeHandleRef,
      outlineEditorHandleRef,
      persistedContentRef,
      latestEditContentRef,
      pendingStatusTransitionRef,
      confirmedRefreshLockRef,
      loadProductionApi: async () => modules.workflow as never,
      setProductionContentDocument: modules.setDocument,
      addNotification: (notice) => modules.notifications.push(notice),
      setProduction,
      setEditData,
    });
    current = { recoveryHook, production, editContent: editData.content };
    return createElement('output');
  }
  act(() => root?.render(createElement(Harness)));
  assert(current);
  return { state: () => { assert(current); return current; } };
}

function makeRecovery(overrides: Partial<ProductionAutosaveRecovery> = {}): ProductionAutosaveRecovery {
  return {
    version: 1,
    userId: 81,
    productionId: 410,
    topicId: 910,
    productionVersion: 'v2.0',
    status: 'draft',
    baselineFingerprint: '0'.repeat(64),
    targetFingerprint: '1'.repeat(64),
    requestId: '6f97a6da-ecc8-4db1-8f6a-13b0840d6715',
    phase: 'ready',
    ...overrides,
  };
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  current = null;
  dom.window.sessionStorage.clear();
  vi.restoreAllMocks();
});

afterAll(() => dom.window.close());

test('confirms an account-scoped autosave readback without resending the edit', async () => {
  const targetContent = '已经保存到服务器的正文';
  const baselineFingerprint = await fingerprintProductionContent('基准正文');
  const targetFingerprint = await fingerprintProductionContent(targetContent);
  const pendingRecovery = makeRecovery({ baselineFingerprint, targetFingerprint });
  persistProductionAutosaveRecovery(pendingRecovery);
  const modules = makeModules(makeProduction(targetContent));
  const mounted = mount(81, modules, targetContent);

  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(mounted.state().recoveryHook.recovery, null);
  assert.equal(mounted.state().recoveryHook.recoveryHydrated, true);
  assert.equal(mounted.state().production?.content, targetContent);
  assert.equal(mounted.state().editContent, targetContent);
  assert.deepEqual(readProductionAutosaveRecovery(81, 410), { state: 'none' });
  assert.equal(modules.workflow.getProductionByIdForRecovery.mock.calls.length, 1);
  assert.equal(modules.workflow.updateProduction.mock.calls.length, 0);
  assert.equal(modules.setDocument.mock.calls.length, 1);
  assert.equal(modules.confirmPersistedContent.mock.calls.length, 1);
  assert.deepEqual(modules.notifications.map(({ title }) => title), ['自动保存已确认']);
});

test('does not load another account recovery marker for the same production', async () => {
  persistProductionAutosaveRecovery(makeRecovery());
  const modules = makeModules(makeProduction('账号 82 的正文'));
  const mounted = mount(82, modules, '账号 82 的正文');

  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(mounted.state().recoveryHook.recovery, null);
  assert.equal(mounted.state().recoveryHook.recoveryHydrated, true);
  assert.equal(modules.workflow.getProductionByIdForRecovery.mock.calls.length, 0);
  assert.equal(modules.workflow.updateProduction.mock.calls.length, 0);
});
