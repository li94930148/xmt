import { useAuthStore } from '../../store';
import type { ShotDraftState } from './shotDraft';

type DraftCache = { current: Map<number, ShotDraftState> };

// Permission refresh can unmount the route while the same user remains signed in.
// Keep drafts in memory across that remount, scoped to the account and episode.
export function createDramaShotDraftCache() {
  const scopes = new Map<string, DraftCache>();
  return {
    get(userId: number | undefined, projectId: number, episodeId: number): DraftCache {
      if (![userId, projectId, episodeId].every((id) => Number.isSafeInteger(id) && Number(id) > 0)) {
        return { current: new Map() };
      }
      const key = `${userId}:${projectId}:${episodeId}`;
      let cache = scopes.get(key);
      if (!cache) {
        cache = { current: new Map() };
        scopes.set(key, cache);
      }
      return cache;
    },
    clear() {
      for (const cache of scopes.values()) cache.current.clear();
      scopes.clear();
    },
  };
}

const cache = createDramaShotDraftCache();
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id || state.token !== previous.token) cache.clear();
});

export const getDramaShotDraftCache = cache.get;
