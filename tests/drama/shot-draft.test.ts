import { describe, expect, it } from 'vitest';
import type { DramaShot } from '../../src/api/drama';
import { createShotDraft, isShotDraftDirty, shotDraftPatch, shotDraftReducer } from '../../src/pages/drama/shotDraft';

const shot: DramaShot = {
  id: 12, scene_id: 2, sort_order: 12, action: '开门', shot_size: '近景', camera_move: '固定',
  dialogue_sound: '', target_seconds: 3, owner_user_id: 7, owner_name: '编剧',
  status: 'todo', revision: 1, created_at: '', updated_at: '',
};

describe('分镜草稿与服务器刷新', () => {
  it('刷新相同版本时保留尚未保存的内容', () => {
    const edited = shotDraftReducer(createShotDraft(shot), { type: 'edit', patch: { status: 'in_progress' } });
    const refreshed = shotDraftReducer(edited, { type: 'receive', shot: { ...shot } });
    expect(refreshed.draft.status).toBe('in_progress');
    expect(isShotDraftDirty(refreshed)).toBe(true);
    expect(shotDraftPatch(refreshed, false)).toEqual({ status: 'in_progress' });
  });

  it('服务器有新版本时保留原始版本号，明确选择后才合并或丢弃', () => {
    const edited = shotDraftReducer(createShotDraft(shot), { type: 'edit', patch: { action: '推门' } });
    const incoming = { ...shot, revision: 2, camera_move: '推镜' };
    const refreshed = shotDraftReducer(edited, { type: 'receive', shot: incoming });
    expect(refreshed.base.revision).toBe(1);
    expect(refreshed.draft.action).toBe('推门');
    const rebased = shotDraftReducer(refreshed, { type: 'rebase', shot: incoming });
    expect(rebased.base.revision).toBe(2);
    expect(rebased.draft.cameraMove).toBe('推镜');
    expect(shotDraftPatch(rebased, true)).toEqual({ action: '推门' });
    expect(isShotDraftDirty(shotDraftReducer(refreshed, { type: 'discard', shot: incoming }))).toBe(false);
  });

  it('未编辑时接收新版本，保存期间的新修改仍保留', () => {
    const incoming = { ...shot, revision: 2, action: '推门' };
    const clean = shotDraftReducer(createShotDraft(shot), { type: 'receive', shot: incoming });
    expect(clean.draft.action).toBe('推门');
    const submitted = clean.draft;
    const edited = shotDraftReducer(clean, { type: 'edit', patch: { status: 'completed' } });
    const saved = shotDraftReducer(edited, { type: 'saved', shot: { ...incoming, revision: 3 }, submitted });
    expect(saved.base.revision).toBe(3);
    expect(shotDraftPatch(saved, false)).toEqual({ status: 'completed' });
    expect(shotDraftReducer(saved, { type: 'receive', shot }).base.revision).toBe(3);
  });
});

describe('分镜草稿账户范围', () => {
  it('页面权限刷新重挂载时保留草稿，切换账户或清理后不可读取', async () => {
    const { createDramaShotDraftCache } = await import('../../src/pages/drama/shotDraftCache');
    const cache = createDramaShotDraftCache();
    const draft = shotDraftReducer(createShotDraft(shot), { type: 'edit', patch: { action: '待保存' } });
    cache.get(7, 2, 1).current.set(shot.id, draft);
    expect(cache.get(7, 2, 1).current.get(shot.id)?.draft.action).toBe('待保存');
    expect(cache.get(8, 2, 1).current.size).toBe(0);
    expect(cache.get(7, 2, 3).current.size).toBe(0);
    expect(cache.get(undefined, 2, 1).current.size).toBe(0);
    cache.clear();
    expect(cache.get(7, 2, 1).current.size).toBe(0);
  });
});
