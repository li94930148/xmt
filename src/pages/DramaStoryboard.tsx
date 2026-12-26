import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, Download, MessageSquare, Plus, RefreshCw, Save, Send, Video } from 'lucide-react';
import {
  addDramaShotComment,
  batchAssignDramaShots,
  createDramaScene,
  createDramaShot,
  getDramaProject,
  getDramaStoryboard,
  getEligibleDramaMembers,
  getDramaShotComments,
  updateDramaShot,
  reorderDramaShot,
  downloadDramaStoryboardCsv,
  DramaApiError,
  type DramaProjectDetail,
  type DramaShot,
  type DramaShotComment,
  type DramaShotStatus,
  type DramaStoryboard,
  type DramaStoryboardScene,
  type EligibleDramaMember,
} from '@/api/drama';
import ActionButton from '@/components/studio/ActionButton';
import AnimatedPage from '@/components/studio/AnimatedPage';
import EmptyState from '@/components/studio/EmptyState';
import GlassPanel from '@/components/studio/GlassPanel';
import PageHeader from '@/components/studio/PageHeader';
import PageShell from '@/components/studio/PageShell';
import { usePermission } from '@/hooks/usePermission';
import { formatBeijingTime } from '@/lib/utils';
import { useAuthStore } from '@/store';
import { createShotDraft, isShotDraftDirty, shotDraftPatch, shotDraftReducer, type ShotDraftState } from './drama/shotDraft';
import { getDramaShotDraftCache, type DramaShotDraftCache } from './drama/shotDraftCache';
import {
  confirmNewSceneCreated, confirmNewShotCreated, emptyNewSceneDraft, emptyNewShotDraft,
  isNewSceneDraftDirty, isNewShotDraftDirty, type NewSceneDraft, type NewShotDraft,
} from './drama/createDrafts';

const STATUS_LABELS: Record<DramaShotStatus, string> = {
  todo: '待处理',
  in_progress: '进行中',
  blocked: '有阻塞',
  completed: '已完成',
};

function isProjectManager(project: DramaProjectDetail, userId: number | undefined) {
  return Boolean(userId && (project.created_by === userId || project.members.some((member) => member.user_id === userId && ['producer', 'director'].includes(member.project_role))));
}

export default function DramaStoryboard() {
  const { projectId, episodeId } = useParams<{ projectId: string; episodeId: string }>();
  const actorId = useAuthStore((state) => state.user?.id);
  return <DramaStoryboardContent key={`${actorId ?? ''}:${projectId ?? ''}:${episodeId ?? ''}`} />;
}

function DramaStoryboardContent() {
  const { projectId: projectIdValue, episodeId: episodeIdValue } = useParams<{ projectId: string; episodeId: string }>();
  const projectId = Number(projectIdValue);
  const episodeId = Number(episodeIdValue);
  const navigate = useNavigate();
  const actorId = useAuthStore((state) => state.user?.id);
  const { hasPermission } = usePermission();
  const canWrite = hasPermission('production:update');
  const [project, setProject] = useState<DramaProjectDetail | null>(null);
  const [storyboard, setStoryboard] = useState<DramaStoryboard | null>(null);
  const [eligibleMembers, setEligibleMembers] = useState<EligibleDramaMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionSaving, setSaving] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [sceneFilter, setSceneFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const reloadSequence = useRef(0);
  const shotDrafts = useMemo(() => getDramaShotDraftCache(actorId, projectId, episodeId), [actorId, projectId, episodeId]);
  const newSceneDraft = useSyncExternalStore(shotDrafts.subscribe, () => shotDrafts.newScene);
  const creating = useSyncExternalStore(shotDrafts.subscribe, shotDrafts.isCreating);
  const creationRevision = useSyncExternalStore(shotDrafts.subscribe, shotDrafts.getCreationRevision);
  const saving = actionSaving || creating;
  const setNewSceneDraft = (draft: NewSceneDraft) => {
    shotDrafts.newScene = draft;
    shotDrafts.publish();
  };
  const updateNewSceneDraft = (patch: Partial<NewSceneDraft>) => {
    setNewSceneDraft({ ...shotDrafts.newScene, ...patch });
  };
  const canManage = Boolean(project && isProjectManager(project, actorId) && canWrite);
  const canCreate = canManage && project?.status === 'active' && storyboard?.episode.status === 'active';
  const canReorder = !mineOnly && !ownerFilter && !statusFilter;

  const filters = useMemo(() => ({
    ...(mineOnly ? { mine: true } : {}),
    ...(sceneFilter ? { scene_id: Number(sceneFilter) } : {}),
    ...(!mineOnly && ownerFilter ? { owner_user_id: Number(ownerFilter) } : {}),
    ...(statusFilter ? { status: statusFilter as DramaShotStatus } : {}),
  }), [mineOnly, ownerFilter, sceneFilter, statusFilter]);

  const reload = useCallback(async () => {
    const sequence = ++reloadSequence.current;
    setLoading(true);
    setError('');
    try {
      if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(episodeId) || episodeId <= 0) {
        throw new Error('项目或剧集编号无效');
      }
      const [nextProject, nextBoard] = await Promise.all([
        getDramaProject(projectId),
        getDramaStoryboard(episodeId, filters),
      ]);
      if (sequence !== reloadSequence.current) return;
      if (Number(nextBoard.episode.project_id) !== projectId) throw new Error('剧集不属于当前剧目');
      setProject(nextProject);
      setStoryboard(nextBoard);
      const manager = isProjectManager(nextProject, actorId);
      setEligibleMembers([]);
      if (manager && canWrite && nextProject.status === 'active') {
        try {
          const members = await getEligibleDramaMembers(projectId);
          if (sequence === reloadSequence.current) setEligibleMembers(members);
        } catch {
          if (sequence === reloadSequence.current) setActionError('可分配成员名单暂不可用，请刷新后重试。');
        }
      }
    } catch (reason) {
      if (sequence !== reloadSequence.current) return;
      setError(reason instanceof Error ? reason.message : '读取分镜表失败');
      if (reason instanceof DramaApiError && [401, 403, 404].includes(reason.status)) {
        setProject(null);
        setStoryboard(null);
        setEligibleMembers([]);
      }
    } finally {
      if (sequence === reloadSequence.current) setLoading(false);
    }
  }, [actorId, canWrite, episodeId, filters, projectId]);

  useEffect(() => { void reload(); }, [creationRevision, reload]);

  const uniqueMembers = useMemo(() => {
    const seen = new Set<number>();
    return project?.members.filter((member) => {
      if (seen.has(member.user_id)) return false;
      seen.add(member.user_id);
      return true;
    }) ?? [];
  }, [project?.members]);

  const totalSeconds = storyboard?.scenes.flatMap((scene) => scene.shots)
    .reduce((total, shot) => total + (Number(shot.target_seconds) || 0), 0) ?? 0;
  const sceneOptions = storyboard?.scene_options ?? storyboard?.scenes ?? [];
  const usedSceneNumbers = new Set(sceneOptions.map((scene) => scene.scene_no));
  const highestSceneNumber = Math.max(0, ...usedSceneNumbers);
  const nextSceneNumber = highestSceneNumber < 999 ? highestSceneNumber + 1
    : Array.from({ length: 999 }, (_, index) => index + 1).find((number) => !usedSceneNumbers.has(number));

  const handleAddScene = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!storyboard || !canCreate || saving) return;
    const submitted = shotDrafts.newScene;
    if (!shotDrafts.beginCreate('scene')) return;
    let created = false;
    setSaving(true);
    setActionError('');
    setNotice('');
    try {
      await createDramaScene(episodeId, {
        scene_no: Number(submitted.sceneNo ?? nextSceneNumber),
        title: submitted.title,
        location: submitted.location,
        time_of_day: submitted.timeOfDay,
        notes: submitted.notes,
      });
      created = true;
      setNewSceneDraft(confirmNewSceneCreated(shotDrafts.newScene, submitted));
      setNotice('场次已创建。');
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '创建场次失败');
    } finally {
      shotDrafts.finishCreate('scene', created);
      setSaving(false);
    }
  };

  const handleAddShot = async (scene: DramaStoryboardScene, input: {
    beforeShotId?: number | null; action: string; shotSize: string; cameraMove: string;
    dialogueSound: string; targetSeconds: number | null; ownerUserId: number | null;
  }): Promise<boolean> => {
    if (!canManage || actionSaving) return false;
    setSaving(true);
    setActionError('');
    setNotice('');
    try {
      await createDramaShot(scene.id, {
        expected_layout_revision: scene.layout_revision,
        before_shot_id: input.beforeShotId ?? null,
        action: input.action,
        shot_size: input.shotSize,
        camera_move: input.cameraMove,
        dialogue_sound: input.dialogueSound,
        target_seconds: input.targetSeconds,
        owner_user_id: input.ownerUserId,
      });
      setNotice(input.beforeShotId ? '新镜头已插入，原镜头编号和批注保持关联。' : '镜头已添加。');
      return true;
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '添加镜头失败');
      if (reason instanceof Error && /被他人更新|刷新后重试/.test(reason.message)) await reload();
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateShot = async (shot: DramaShot, patch: Partial<Pick<DramaShot, 'action' | 'shot_size' | 'camera_move' | 'dialogue_sound' | 'target_seconds' | 'owner_user_id' | 'status'>>): Promise<DramaShot | null> => {
    if (!canWrite || saving) return null;
    setSaving(true);
    setActionError('');
    try {
      const updated = await updateDramaShot(shot.id, { ...patch, expected_revision: shot.revision });
      setStoryboard((current) => current ? {
        ...current,
        scenes: current.scenes.map((scene) => ({
          ...scene, shots: scene.shots.map((item) => item.id === updated.id ? { ...item, ...updated } : item),
        })),
      } : current);
      setNotice(`镜头 #${shot.id} 已更新。`);
      await reload();
      return updated;
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '更新镜头失败');
      if (reason instanceof Error && /已被其他成员更新/.test(reason.message)) await reload();
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleBatchAssign = async (scene: DramaStoryboardScene, shotIds: number[], ownerUserId: number | null) => {
    if (!canManage || saving || shotIds.length === 0) return;
    setSaving(true);
    setActionError('');
    try {
      await batchAssignDramaShots(scene.id, {
        expected_layout_revision: scene.layout_revision,
        shot_ids: shotIds,
        owner_user_id: ownerUserId,
      });
      setNotice(`已为 ${shotIds.length} 个镜头更新负责人。`);
      await reload();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '批量分派失败');
      if (reason instanceof Error && /已被更新/.test(reason.message)) await reload();
    } finally {
      setSaving(false);
    }
  };

  const handleMoveShot = async (scene: DramaStoryboardScene, shotId: number, direction: 'up' | 'down') => {
    if (!canManage || !canReorder || saving) return;
    setSaving(true);
    setActionError('');
    setNotice('');
    try {
      await reorderDramaShot(scene.id, { shot_id: shotId, direction, expected_layout_revision: scene.layout_revision });
      setNotice('镜头顺序已更新，原有批注和负责人保持关联。');
      await reload();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '调整镜头顺序失败');
      if (reason instanceof DramaApiError && reason.status === 409) await reload();
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      await downloadDramaStoryboardCsv(episodeId, filters);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : '导出分镜表失败');
    }
  };

  if (loading && !storyboard) return <PageShell><AnimatedPage><GlassPanel role="status" className="p-5 text-sm text-studio-text-muted">正在读取分镜表…</GlassPanel></AnimatedPage></PageShell>;

  return (
    <PageShell>
      <AnimatedPage className="space-y-5">
        <PageHeader
          title={storyboard ? `第 ${storyboard.episode.episode_no} 集 · ${storyboard.episode.title} · 分镜表` : '分镜表'}
          description="镜头链接使用稳定编号；插入和调整顺序不会改变已有批注、负责人和链接。"
          actions={<>
            <ActionButton onClick={() => navigate(`/drama/${projectId}`)}><ArrowLeft className="h-4 w-4" />返回剧目</ActionButton>
            <ActionButton onClick={() => void handleExport()} disabled={!storyboard || totalShots(storyboard) === 0}><Download className="h-4 w-4" />导出 CSV</ActionButton>
            <ActionButton onClick={() => void reload()}><RefreshCw className="h-4 w-4" />刷新</ActionButton>
          </>}
        />
        {error ? <GlassPanel role="alert" className="p-4 text-sm text-studio-coral-contrast">{error}<Link className="ml-3 underline" to={`/drama/${projectId}`}>返回剧目详情</Link></GlassPanel> : null}
        {actionError ? <p role="alert" className="rounded-xl border border-studio-coral/30 bg-studio-coral/10 p-3 text-sm text-studio-coral-contrast">{actionError}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-studio-success/30 bg-studio-success/10 p-3 text-sm text-studio-success-contrast">{notice}</p> : null}
        {storyboard && project ? (
          <>
            <GlassPanel className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
              <label className="flex items-center gap-2 text-sm font-medium text-studio-text-secondary"><input type="checkbox" checked={mineOnly} disabled={saving} onChange={(event) => setMineOnly(event.target.checked)} />我的镜头</label>
              <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">场次
                <select aria-label="场次" className="xmt-field" value={sceneFilter} disabled={saving} onChange={(event) => setSceneFilter(event.target.value)}><option value="">全部场次</option>{sceneOptions.map((scene) => <option key={scene.id} value={scene.id}>场 {scene.scene_no} · {scene.title}</option>)}</select>
              </label>
              {!mineOnly ? <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">负责人
                <select className="xmt-field" value={ownerFilter} disabled={saving} onChange={(event) => setOwnerFilter(event.target.value)}><option value="">所有负责人</option>{uniqueMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.name || member.username || `成员 ${member.user_id}`}</option>)}</select>
              </label> : null}
              <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">处理状态
                <select className="xmt-field" value={statusFilter} disabled={saving} onChange={(event) => setStatusFilter(event.target.value)}><option value="">全部状态</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              </label>
              <div className="text-sm text-studio-text-secondary">{storyboard.total_shots} 镜 · 合计 {totalSeconds.toFixed(1)} 秒</div>
            </GlassPanel>
            {canManage && !canReorder ? <p className="text-sm text-studio-text-secondary">清除我的镜头、负责人和状态筛选后，可新增、插入或调整镜头顺序。</p> : null}

            {canCreate || isNewSceneDraftDirty(newSceneDraft) ? (
              <GlassPanel className="p-4">
                <h2 className="mb-3 text-base font-semibold text-studio-text-primary">新增场次</h2>
                {!canCreate ? <p role="status" className="mb-3 text-sm text-studio-amber-contrast">当前不可新增场次，未提交内容已保留。可复制或清空草稿，恢复可编辑状态后可继续。</p> : null}
                <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end" onSubmit={(event) => void handleAddScene(event)}>
                  <label className="grid gap-1.5 text-sm text-studio-text-secondary">场次号<input className="xmt-field" type="number" name="scene_no" min="1" max="999" value={newSceneDraft.sceneNo ?? nextSceneNumber ?? ''} onChange={(event) => updateNewSceneDraft({ sceneNo: event.target.value })} readOnly={!canCreate || saving} required /></label>
                  <label className="grid gap-1.5 text-sm text-studio-text-secondary">场次名称<input className="xmt-field" name="title" maxLength={160} value={newSceneDraft.title} onChange={(event) => updateNewSceneDraft({ title: event.target.value })} readOnly={!canCreate || saving} required placeholder="例：老宅·夜·内" /></label>
                  <label className="grid gap-1.5 text-sm text-studio-text-secondary">地点<input className="xmt-field" name="location" maxLength={240} value={newSceneDraft.location} onChange={(event) => updateNewSceneDraft({ location: event.target.value })} readOnly={!canCreate || saving} /></label>
                  <label className="grid gap-1.5 text-sm text-studio-text-secondary">日夜<select className="xmt-field" name="time_of_day" value={newSceneDraft.timeOfDay} onChange={(event) => updateNewSceneDraft({ timeOfDay: event.target.value as NewSceneDraft['timeOfDay'] })} disabled={!canCreate || saving}><option value="unspecified">未指定</option><option value="day">日</option><option value="night">夜</option><option value="dawn">晨</option><option value="dusk">暮</option></select></label>
                  <label className="grid gap-1.5 text-sm text-studio-text-secondary lg:col-span-2">场次备注<input className="xmt-field" name="notes" maxLength={4000} value={newSceneDraft.notes} onChange={(event) => updateNewSceneDraft({ notes: event.target.value })} readOnly={!canCreate || saving} /></label>
                  <ActionButton type="submit" variant="primary" disabled={!canCreate || saving || nextSceneNumber === undefined}><Plus className="h-4 w-4" />创建场次</ActionButton>
                  {isNewSceneDraftDirty(newSceneDraft) ? <ActionButton type="button" variant="ghost" disabled={saving} onClick={() => setNewSceneDraft(emptyNewSceneDraft())}>清空场次草稿</ActionButton> : null}
                </form>
              </GlassPanel>
            ) : null}

            {storyboard.scenes.length === 0 ? (
              <GlassPanel><EmptyState icon={Video} title="还没有分镜场次" description={canManage ? '先创建场次，再逐镜填写画面、运镜、台词和负责人。' : '项目负责人创建场次后，镜头会显示在这里。'} /></GlassPanel>
            ) : storyboard.scenes.map((scene) => (
              <SceneBoard
                key={scene.id}
                scene={scene}
                canManage={canManage && project.status === 'active' && storyboard.episode.status === 'active'}
                canWrite={canWrite && project.status === 'active' && storyboard.episode.status === 'active'}
                actorId={actorId}
                members={uniqueMembers}
                eligibleMembers={eligibleMembers}
                saving={saving}
                shotDrafts={shotDrafts}
                canReorder={canReorder}
                onAddShot={handleAddShot}
                onUpdateShot={handleUpdateShot}
                onBatchAssign={handleBatchAssign}
                onMove={handleMoveShot}
              />
            ))}
          </>
        ) : null}
      </AnimatedPage>
    </PageShell>
  );
}

function totalShots(storyboard: DramaStoryboard) { return storyboard.total_shots; }

function SceneBoard({
  scene, canManage, canWrite, canReorder, actorId, members, eligibleMembers, saving, shotDrafts, onAddShot, onUpdateShot, onBatchAssign, onMove,
}: {
  scene: DramaStoryboardScene;
  canManage: boolean;
  canWrite: boolean;
  canReorder: boolean;
  actorId: number | undefined;
  members: DramaProjectDetail['members'];
  eligibleMembers: EligibleDramaMember[];
  saving: boolean;
  shotDrafts: DramaShotDraftCache;
  onAddShot: (scene: DramaStoryboardScene, input: { beforeShotId?: number | null; action: string; shotSize: string; cameraMove: string; dialogueSound: string; targetSeconds: number | null; ownerUserId: number | null }) => Promise<boolean>;
  onUpdateShot: (shot: DramaShot, patch: Partial<Pick<DramaShot, 'action' | 'shot_size' | 'camera_move' | 'dialogue_sound' | 'target_seconds' | 'owner_user_id' | 'status'>>) => Promise<DramaShot | null>;
  onBatchAssign: (scene: DramaStoryboardScene, shotIds: number[], ownerUserId: number | null) => Promise<void>;
  onMove: (scene: DramaStoryboardScene, shotId: number, direction: 'up' | 'down') => Promise<void>;
}) {
  const emptyDraft = useMemo(() => emptyNewShotDraft(), []);
  const newShotDraft = useSyncExternalStore(shotDrafts.subscribe, () => shotDrafts.newShots.get(scene.id) ?? emptyDraft);
  const setNewShotDraft = (draft: NewShotDraft) => {
    shotDrafts.newShots.set(scene.id, draft);
    shotDrafts.publish();
  };
  const updateNewShotDraft = (patch: Partial<NewShotDraft>) => {
    setNewShotDraft({ ...(shotDrafts.newShots.get(scene.id) ?? newShotDraft), ...patch });
  };
  const canCreate = canManage && canReorder;
  const [selectedShotIds, setSelectedShotIds] = useState<number[]>([]);
  const [batchOwnerId, setBatchOwnerId] = useState('');
  const visibleSelectedShotIds = selectedShotIds.filter((id) => scene.shots.some((shot) => shot.id === id));
  useEffect(() => {
    setSelectedShotIds((current) => {
      const visible = current.filter((id) => scene.shots.some((shot) => shot.id === id));
      return visible.length === current.length ? current : visible;
    });
  }, [scene.shots]);
  const shotSeconds = scene.shots.reduce((total, shot) => total + (Number(shot.target_seconds) || 0), 0);
  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate || saving) return;
    const submitted = shotDrafts.newShots.get(scene.id) ?? newShotDraft;
    if (!shotDrafts.beginCreate(scene.id)) return;
    let created = false;
    try {
      created = await onAddShot(scene, {
        beforeShotId: submitted.insertBeforeId ? Number(submitted.insertBeforeId) : null,
        action: submitted.action,
        shotSize: submitted.shotSize,
        cameraMove: submitted.cameraMove,
        dialogueSound: submitted.dialogueSound,
        targetSeconds: submitted.targetSeconds ? Number(submitted.targetSeconds) : null,
        ownerUserId: submitted.ownerUserId ? Number(submitted.ownerUserId) : null,
      });
      if (created) {
        const next = confirmNewShotCreated(shotDrafts.newShots.get(scene.id) ?? newShotDraft, submitted);
        setNewShotDraft(next);
      }
    } finally {
      shotDrafts.finishCreate(scene.id, created);
    }
  };

  const toggleShot = (shotId: number, checked: boolean) => setSelectedShotIds((current) => (
    checked ? [...new Set([...current, shotId])] : current.filter((id) => id !== shotId)
  ));

  return (
    <GlassPanel className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-studio-border-soft p-4">
        <div><h2 className="text-base font-semibold text-studio-text-primary">场 {scene.scene_no} · {scene.title}</h2><p className="mt-1 text-xs text-studio-text-muted">{scene.location || '地点未指定'} · {scene.time_of_day} · {scene.shots.length} 镜 · {shotSeconds.toFixed(1)} 秒</p></div>
        <p className="text-xs text-studio-text-muted">排序版本 {scene.layout_revision}</p>
      </div>
      {canManage && scene.shots.length ? (
        <form className="flex flex-wrap items-end gap-3 border-b border-studio-border-soft bg-studio-surface-soft p-4" onSubmit={(event) => { event.preventDefault(); void onBatchAssign(scene, visibleSelectedShotIds, batchOwnerId ? Number(batchOwnerId) : null); }}>
          <span className="min-w-32 text-sm text-studio-text-secondary">已选 {visibleSelectedShotIds.length} 镜</span>
          <label className="grid min-w-48 gap-1.5 text-sm text-studio-text-secondary">批量负责人<select className="xmt-field" value={batchOwnerId} onChange={(event) => setBatchOwnerId(event.target.value)}><option value="">取消分派</option>{eligibleMembers.map((member) => <option key={member.id} value={member.id}>{member.name || member.username}</option>)}</select></label>
          <ActionButton type="submit" disabled={saving || visibleSelectedShotIds.length === 0}><Save className="h-4 w-4" />批量分派</ActionButton>
          <ActionButton type="button" onClick={() => setSelectedShotIds([])} disabled={visibleSelectedShotIds.length === 0}>清除选择</ActionButton>
        </form>
      ) : null}
      <div className="divide-y divide-studio-border-soft">
        {scene.shots.length === 0 ? <p className="p-4 text-sm text-studio-text-muted">该场次还没有镜头。</p> : scene.shots.map((shot) => (
          <ShotRow
            key={shot.id}
            shot={shot}
            number={shot.sort_order}
            canManage={canManage}
            canEdit={canWrite && (canManage || shot.owner_user_id === actorId)}
            canReorder={canManage && canReorder}
            isLast={shot.sort_order === scene.shots.length}
            saving={saving}
            shotDrafts={shotDrafts}
            onMove={(direction) => void onMove(scene, shot.id, direction)}
            members={members}
            selected={visibleSelectedShotIds.includes(shot.id)}
            onSelect={toggleShot}
            onSave={onUpdateShot}
          />
        ))}
      </div>
      {canCreate || newShotDraft.expanded || isNewShotDraftDirty(newShotDraft) ? (
        <details className="border-t border-studio-border-soft p-4" open={newShotDraft.expanded} onToggle={(event) => updateNewShotDraft({ expanded: event.currentTarget.open })}>
          <summary className="cursor-pointer text-sm font-medium text-studio-primary">新增或插入镜头</summary>
          {!canCreate ? <p role="status" className="mt-3 text-sm text-studio-amber-contrast">当前不可新增镜头，未提交内容已保留。可复制或清空草稿，恢复可编辑状态并清除筛选后可继续。</p> : null}
          <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={handleCreate}>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">插入位置<select className="xmt-field" value={newShotDraft.insertBeforeId} onChange={(event) => updateNewShotDraft({ insertBeforeId: event.target.value })} disabled={!canCreate || saving}><option value="">追加到场次末尾</option>{newShotDraft.insertBeforeId && !scene.shots.some((shot) => String(shot.id) === newShotDraft.insertBeforeId) ? <option value={newShotDraft.insertBeforeId}>镜头 #{newShotDraft.insertBeforeId}（待重新确认）</option> : null}{scene.shots.map((shot) => <option key={shot.id} value={shot.id}>插入到镜 {shot.sort_order} 前（#{shot.id}）</option>)}</select></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary sm:col-span-2">画面动作<textarea className="xmt-field min-h-20" name="action" maxLength={6000} value={newShotDraft.action} onChange={(event) => updateNewShotDraft({ action: event.target.value })} readOnly={!canCreate || saving} /></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">景别<input className="xmt-field" name="shot_size" maxLength={80} placeholder="近景、全景…" value={newShotDraft.shotSize} onChange={(event) => updateNewShotDraft({ shotSize: event.target.value })} readOnly={!canCreate || saving} /></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">运镜<input className="xmt-field" name="camera_move" maxLength={240} placeholder="固定、推、摇…" value={newShotDraft.cameraMove} onChange={(event) => updateNewShotDraft({ cameraMove: event.target.value })} readOnly={!canCreate || saving} /></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">台词或声音<textarea className="xmt-field min-h-20" name="dialogue_sound" maxLength={4000} value={newShotDraft.dialogueSound} onChange={(event) => updateNewShotDraft({ dialogueSound: event.target.value })} readOnly={!canCreate || saving} /></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">目标时长（秒）<input className="xmt-field" type="number" name="target_seconds" min="0" max="3600" step="0.1" value={newShotDraft.targetSeconds} onChange={(event) => updateNewShotDraft({ targetSeconds: event.target.value })} readOnly={!canCreate || saving} /></label>
            <label className="grid gap-1.5 text-sm text-studio-text-secondary">负责人<select className="xmt-field" name="owner_user_id" value={newShotDraft.ownerUserId} onChange={(event) => updateNewShotDraft({ ownerUserId: event.target.value })} disabled={!canCreate || saving}><option value="">暂不指定</option>{newShotDraft.ownerUserId && !members.some((member) => String(member.user_id) === newShotDraft.ownerUserId) ? <option value={newShotDraft.ownerUserId}>成员 #{newShotDraft.ownerUserId}（待重新确认）</option> : null}{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.name || member.username}</option>)}</select></label>
            <ActionButton type="submit" variant="primary" disabled={!canCreate || saving}><Plus className="h-4 w-4" />添加镜头</ActionButton>
            {isNewShotDraftDirty(newShotDraft) ? <ActionButton type="button" variant="ghost" disabled={saving} onClick={() => setNewShotDraft({ ...emptyNewShotDraft(), expanded: newShotDraft.expanded })}>清空镜头草稿</ActionButton> : null}
          </form>
        </details>
      ) : null}
    </GlassPanel>
  );
}

function ShotRow({ shot, number, canManage, canEdit, canReorder, isLast, saving, shotDrafts, onMove, members, selected, onSelect, onSave }: {
  shot: DramaShot;
  number: number;
  canManage: boolean;
  canEdit: boolean;
  canReorder: boolean;
  isLast: boolean;
  saving: boolean;
  shotDrafts: MutableRefObject<Map<number, ShotDraftState>>;
  onMove: (direction: 'up' | 'down') => void;
  members: DramaProjectDetail['members'];
  selected: boolean;
  onSelect: (shotId: number, checked: boolean) => void;
  onSave: (shot: DramaShot, patch: Partial<Pick<DramaShot, 'action' | 'shot_size' | 'camera_move' | 'dialogue_sound' | 'target_seconds' | 'owner_user_id' | 'status'>>) => Promise<DramaShot | null>;
}) {
  const [draftState, dispatch] = useReducer(shotDraftReducer, shot, (initial) => {
    const cached = shotDrafts.current.get(initial.id);
    return cached ? shotDraftReducer(cached, { type: 'receive', shot: initial }) : createShotDraft(initial);
  });
  const { action, shotSize, cameraMove, dialogueSound, targetSeconds, ownerUserId, status } = draftState.draft;
  const edit = (patch: Partial<typeof draftState.draft>) => dispatch({ type: 'edit', patch });
  const [comments, setComments] = useState<DramaShotComment[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [commentError, setCommentError] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);

  useEffect(() => { dispatch({ type: 'receive', shot }); }, [shot]);
  useLayoutEffect(() => {
    if (isShotDraftDirty(draftState)) shotDrafts.current.set(shot.id, draftState);
    else shotDrafts.current.delete(shot.id);
  }, [draftState, shot.id, shotDrafts]);
  const dirty = isShotDraftDirty(draftState);
  const conflict = dirty && shot.revision > draftState.base.revision;
  const ownerChanged = ownerUserId !== (draftState.base.owner_user_id == null ? '' : String(draftState.base.owner_user_id));
  const saveDraft = async () => {
    const submitted = draftState.draft;
    const updated = await onSave(draftState.base, shotDraftPatch(draftState, canManage));
    if (updated) dispatch({ type: 'saved', shot: updated, submitted });
  };

  const loadComments = async () => {
    setCommentError('');
    try { setComments(await getDramaShotComments(shot.id)); }
    catch (reason) { setCommentError(reason instanceof Error ? reason.message : '读取批注失败'); }
  };

  const handleComment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!commentBody.trim() || commentBusy) return;
    setCommentBusy(true);
    setCommentError('');
    try { await addDramaShotComment(shot.id, commentBody); setCommentBody(''); await loadComments(); }
    catch (reason) { setCommentError(reason instanceof Error ? reason.message : '添加批注失败'); }
    finally { setCommentBusy(false); }
  };

  return (
    <article id={`shot-${shot.id}`} className="scroll-mt-24 p-4" aria-label={`镜头 ${number}`}>
      <div className="grid gap-3 lg:grid-cols-[65px_minmax(0,2fr)_minmax(120px,0.8fr)_minmax(130px,1fr)_110px_auto] lg:items-start">
        <div className="flex items-center gap-2"><span className="rounded-lg bg-studio-primary-soft px-2 py-1 text-sm font-semibold text-studio-primary">镜 {number}</span>{canManage ? <input aria-label={`选择镜头 ${number} 批量分派`} type="checkbox" checked={selected} onChange={(event) => onSelect(shot.id, event.target.checked)} /> : null}</div>
        <label className="grid gap-1 text-xs font-medium text-studio-text-muted">画面动作<textarea className="xmt-field min-h-16 text-sm" value={action} onChange={(event) => edit({ action: event.target.value })} readOnly={!canEdit} maxLength={6000} /></label>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <label className="grid gap-1 text-xs font-medium text-studio-text-muted">景别<input className="xmt-field text-sm" value={shotSize} onChange={(event) => edit({ shotSize: event.target.value })} readOnly={!canEdit} maxLength={80} /></label>
          <label className="grid gap-1 text-xs font-medium text-studio-text-muted">运镜<input className="xmt-field text-sm" value={cameraMove} onChange={(event) => edit({ cameraMove: event.target.value })} readOnly={!canEdit} maxLength={240} /></label>
        </div>
        <label className="grid gap-1 text-xs font-medium text-studio-text-muted">台词或声音<textarea className="xmt-field min-h-16 text-sm" value={dialogueSound} onChange={(event) => edit({ dialogueSound: event.target.value })} readOnly={!canEdit} maxLength={4000} /></label>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
          <label className="grid gap-1 text-xs font-medium text-studio-text-muted">秒数<input className="xmt-field text-sm" type="number" min="0" max="3600" step="0.1" value={targetSeconds} onChange={(event) => edit({ targetSeconds: event.target.value })} readOnly={!canEdit} /></label>
          <label className="grid gap-1 text-xs font-medium text-studio-text-muted">状态<select className="xmt-field text-sm" value={status} onChange={(event) => edit({ status: event.target.value as DramaShotStatus })} disabled={!canEdit}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-stretch">
          {canManage ? <label className="grid gap-1 text-xs font-medium text-studio-text-muted">负责人<select className="xmt-field text-sm" value={ownerUserId} onChange={(event) => edit({ ownerUserId: event.target.value })}>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.name || member.username || `成员 ${member.user_id}`}</option>)}<option value="">未分派</option></select></label> : <p className="text-xs text-studio-text-muted">负责人：{shot.owner_name || '未分派'}</p>}
          {conflict ? <div role="alert" className="space-y-2 text-xs text-studio-amber-contrast"><p>服务器已有新版本，草稿已保留。请选择如何继续。</p><ActionButton onClick={() => dispatch({ type: 'discard', shot })}>采用服务器版本</ActionButton><ActionButton onClick={() => dispatch({ type: 'rebase', shot })}>保留修改并基于新版本</ActionButton></div> : null}
          {ownerChanged && !canManage ? <p role="alert" className="text-xs text-studio-amber-contrast">当前无法保存负责人修改，请恢复管理权限后处理。</p> : null}
          {dirty && canEdit && !conflict && (!ownerChanged || canManage) ? <ActionButton onClick={() => void saveDraft()}><Save className="h-4 w-4" />保存</ActionButton> : null}
          {canReorder ? <div className="flex gap-1">
            <ActionButton type="button" aria-label={`镜头 ${number} 上移`} disabled={saving || number <= 1} onClick={() => onMove('up')}><ArrowUp className="h-4 w-4" /></ActionButton>
            <ActionButton type="button" aria-label={`镜头 ${number} 下移`} disabled={saving || isLast} onClick={() => onMove('down')}><ArrowDown className="h-4 w-4" /></ActionButton>
          </div> : null}
          <a className="text-xs text-studio-primary underline" href={`#shot-${shot.id}`}>镜头链接 · #{shot.id}</a>
          <ActionButton onClick={() => { const opening = !commentsOpen; setCommentsOpen(opening); if (opening) void loadComments(); }}><MessageSquare className="h-4 w-4" />批注 {shot.comment_count ?? comments.length}</ActionButton>
        </div>
      </div>
      {commentsOpen ? (
        <div className="mt-4 grid gap-3 border-t border-studio-border-soft pt-3">
          {commentError ? <p role="alert" className="text-xs text-studio-coral-contrast">{commentError}</p> : null}
          {comments.length ? <ul className="space-y-2">{comments.map((comment) => <li key={comment.id} className="rounded-lg bg-studio-surface-soft p-3"><p className="whitespace-pre-wrap text-sm text-studio-text-secondary">{comment.body}</p><p className="mt-1 text-xs text-studio-text-muted">{comment.author_name || '成员'} · {formatBeijingTime(comment.created_at)} · 镜头 #{comment.shot_id}</p></li>)}</ul> : <p className="text-xs text-studio-text-muted">暂时没有批注。</p>}
          {canEdit ? <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => void handleComment(event)}><input className="xmt-field flex-1" value={commentBody} onChange={(event) => setCommentBody(event.target.value)} maxLength={4000} placeholder="添加镜头批注" /><ActionButton type="submit" disabled={commentBusy || !commentBody.trim()}><Send className="h-4 w-4" />发送</ActionButton></form> : null}
        </div>
      ) : null}
    </article>
  );
}
