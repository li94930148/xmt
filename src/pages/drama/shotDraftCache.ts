import { useAuthStore } from '../../store';
import type { ShotDraftState } from './shotDraft';
import { emptyNewSceneDraft, type NewSceneDraft, type NewShotDraft } from './createDrafts';

export type DramaShotDraftCache = {
  current: Map<number, ShotDraftState>;
  newScene: NewSceneDraft;
  newShots: Map<number, NewShotDraft>;
  subscribe: (listener: () => void) => () => void;
  publish: () => void;
  isCreating: () => boolean;
  getCreationRevision: () => number;
  beginCreate: (key: 'scene' | number) => boolean;
  finishCreate: (key: 'scene' | number, created: boolean) => void;
  reset: () => void;
};

function emptyCache(): DramaShotDraftCache {
  const listeners = new Set<() => void>();
  const creating = new Set<'scene' | number>();
  let creationRevision = 0;
  const cache: DramaShotDraftCache = {
    current: new Map(), newScene: emptyNewSceneDraft(), newShots: new Map(),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    publish() { for (const listener of listeners) listener(); },
    isCreating: () => creating.size > 0,
    getCreationRevision: () => creationRevision,
    beginCreate(key) {
      if (creating.size > 0) return false;
      creating.add(key);
      cache.publish();
      return true;
    },
    finishCreate(key, created) {
      if (!creating.delete(key)) return;
      if (created) creationRevision += 1;
      cache.publish();
    },
    reset() {
      cache.current.clear();
      cache.newScene = emptyNewSceneDraft();
      cache.newShots.clear();
      creating.clear();
      creationRevision = 0;
      cache.publish();
    },
  };
  return cache;
}

// Permission refresh can unmount the route while the same user remains signed in.
// Keep drafts in memory across that remount, scoped to the account and episode.
export function createDramaShotDraftCache() {
  const scopes = new Map<string, DramaShotDraftCache>();
  return {
    get(userId: number | undefined, projectId: number, episodeId: number): DramaShotDraftCache {
      if (![userId, projectId, episodeId].every((id) => Number.isSafeInteger(id) && Number(id) > 0)) {
        return emptyCache();
      }
      const key = `${userId}:${projectId}:${episodeId}`;
      let cache = scopes.get(key);
      if (!cache) {
        cache = emptyCache();
        scopes.set(key, cache);
      }
      return cache;
    },
    clear() {
      for (const cache of scopes.values()) cache.reset();
      scopes.clear();
    },
  };
}

const cache = createDramaShotDraftCache();
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id || state.token !== previous.token) cache.clear();
});

export const getDramaShotDraftCache = cache.get;
