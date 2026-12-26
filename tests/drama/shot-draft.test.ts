import { describe, expect, it } from 'vitest';
import type { DramaShot } from '../../src/api/drama';
import { createShotDraft, isShotDraftDirty, shotDraftPatch, shotDraftReducer } from '../../src/pages/drama/shotDraft';
import {
  confirmNewSceneCreated, confirmNewShotCreated, emptyNewSceneDraft, emptyNewShotDraft,
  isNewSceneDraftDirty, isNewShotDraftDirty,
} from '../../src/pages/drama/createDrafts';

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

describe('新场次与镜头草稿', () => {
  it('创建期间重挂载共享等待状态，确认结果通知新页面，账号清理隔离迟到完成', async () => {
    const { createDramaShotDraftCache } = await import('../../src/pages/drama/shotDraftCache');
    const cache = createDramaShotDraftCache();
    const scope = cache.get(7, 2, 1);
    const snapshots: Array<[boolean, number, string]> = [];
    const unsubscribe = scope.subscribe(() => snapshots.push([scope.isCreating(), scope.getCreationRevision(), scope.newScene.title]));
    scope.newScene = { ...emptyNewSceneDraft(), title: '创建中的场次' };
    expect(scope.beginCreate('scene')).toBe(true);
    const remounted = cache.get(7, 2, 1);
    expect(remounted.isCreating()).toBe(true);
    expect(remounted.beginCreate(2)).toBe(false);
    remounted.newScene = confirmNewSceneCreated(remounted.newScene, scope.newScene);
    remounted.finishCreate('scene', true);
    expect(snapshots).toEqual([[true, 0, '创建中的场次'], [false, 1, '']]);
    expect(remounted.beginCreate(2)).toBe(true);
    remounted.finishCreate(2, false);
    expect(remounted.getCreationRevision()).toBe(1);
    expect(remounted.beginCreate(2)).toBe(true);
    cache.clear();
    expect(scope.isCreating()).toBe(false);
    scope.finishCreate(2, true);
    expect(scope.getCreationRevision()).toBe(0);
    expect(cache.get(7, 2, 1).getCreationRevision()).toBe(0);
    unsubscribe();
    const count = snapshots.length;
    scope.publish();
    expect(snapshots.length).toBe(count);
  });

  it('权限复核、筛选或重挂载后保留输入与展开状态，按账号和剧集隔离', async () => {
    const { createDramaShotDraftCache } = await import('../../src/pages/drama/shotDraftCache');
    const cache = createDramaShotDraftCache();
    const scope = cache.get(7, 2, 1);
    scope.newScene = { sceneNo: '9', title: '待提交场次', location: '老宅', timeOfDay: 'night', notes: '场次备注' };
    scope.newShots.set(2, {
      expanded: true, insertBeforeId: '12', action: '待提交动作', shotSize: '近景',
      cameraMove: '固定', dialogueSound: '第一行\n第二行', targetSeconds: '4.5', ownerUserId: '7',
    });
    expect(cache.get(7, 2, 1).newScene).toEqual(scope.newScene);
    expect(cache.get(7, 2, 1).newShots.get(2)).toEqual(scope.newShots.get(2));
    expect(cache.get(7, 2, 3).newScene).toEqual(emptyNewSceneDraft());
    expect(cache.get(8, 2, 1).newShots.size).toBe(0);
    expect(cache.get(undefined, 2, 1).newShots.size).toBe(0);
    cache.clear();
    expect(scope.newScene).toEqual(emptyNewSceneDraft());
    expect(scope.newShots.size).toBe(0);
    expect(cache.get(7, 2, 1).newScene).toEqual(emptyNewSceneDraft());
  });

  it('确认创建仅清理已提交输入，保留请求期间的新修改与当前展开选择', () => {
    const scene = { ...emptyNewSceneDraft(), title: '提交的场次' };
    expect(isNewSceneDraftDirty(scene)).toBe(true);
    expect(confirmNewSceneCreated({ ...scene }, scene)).toEqual(emptyNewSceneDraft());
    const changedScene = { ...scene, notes: '请求期间的新备注' };
    expect(confirmNewSceneCreated(changedScene, scene)).toBe(changedScene);

    const submitted = { ...emptyNewShotDraft(), expanded: true, action: '提交的镜头', targetSeconds: '5' };
    const collapsed = { ...submitted, expanded: false };
    const confirmed = confirmNewShotCreated(collapsed, submitted);
    expect(isNewShotDraftDirty(confirmed)).toBe(false);
    expect(confirmed.expanded).toBe(false);
    const changedShot = { ...submitted, dialogueSound: '请求期间的新台词' };
    expect(confirmNewShotCreated(changedShot, submitted)).toBe(changedShot);
  });
});
