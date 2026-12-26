import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, BookOpenCheck, Clapperboard, Film, LoaderCircle, Plus, RotateCw, Users } from 'lucide-react';
import {
  addDramaProjectMember,
  createDramaEpisode,
  createDramaEpisodeSnapshot,
  createDramaProject,
  getDramaEpisodeSnapshots,
  getDramaProject,
  getDramaProjects,
  getEligibleDramaMembers,
  removeDramaProjectMember,
  updateDramaEpisode,
  updateDramaProject,
  type DramaEpisode,
  type DramaProject,
  type DramaProjectDetail,
  type DramaProjectMember,
  type DramaProjectRole,
  type DramaScriptSnapshot,
  type EligibleDramaMember,
} from '@/api/drama';
import { getTopics } from '@/api/topics';
import { getProduction } from '@/api/workflow';
import ActionButton from '@/components/studio/ActionButton';
import AnimatedPage from '@/components/studio/AnimatedPage';
import EmptyState from '@/components/studio/EmptyState';
import GlassPanel from '@/components/studio/GlassPanel';
import PageHeader from '@/components/studio/PageHeader';
import PageShell from '@/components/studio/PageShell';
import StatusPill from '@/components/studio/StatusPill';
import { formatBeijingTime } from '@/lib/utils';
import { useAuthStore } from '@/store';
import { usePermission } from '@/hooks/usePermission';
import type { Production, Topic } from '@/types';

const ROLE_LABELS: Record<DramaProjectRole, string> = {
  producer: '制片',
  writer: '编剧',
  director: '导演',
  art: '美术',
  post: '后期',
};

function projectRoleForMember(project: DramaProjectDetail, userId: number | undefined) {
  return project.members.filter((member) => member.user_id === userId).map((member) => member.project_role);
}

function canManageProject(project: DramaProjectDetail, userId: number | undefined) {
  return Boolean(userId && (project.created_by === userId
    || projectRoleForMember(project, userId).some((role) => role === 'producer' || role === 'director')));
}

function displayMember(member: Pick<DramaProjectMember, 'name' | 'username'> | EligibleDramaMember) {
  return member.name?.trim() || ('username' in member ? member.username : '') || '未命名成员';
}

export default function DramaProjects() {
  const { projectId: projectIdParam } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const actorId = useAuthStore((state) => state.user?.id);
  const { hasPermission } = usePermission();
  const canWrite = hasPermission('production:update');
  const projectId = projectIdParam ? Number(projectIdParam) : null;
  const [projects, setProjects] = useState<DramaProject[]>([]);
  const [projectPage, setProjectPage] = useState(1);
  const projectPageRef = useRef(1);
  const [projectTotal, setProjectTotal] = useState(0);
  const [project, setProject] = useState<DramaProjectDetail | null>(null);
  const [eligibleMembers, setEligibleMembers] = useState<EligibleDramaMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [memberId, setMemberId] = useState('');
  const [memberRole, setMemberRole] = useState<DramaProjectRole>('writer');
  const [episodeNo, setEpisodeNo] = useState('1');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [episodeTopicId, setEpisodeTopicId] = useState('');
  const [episodeOwnerId, setEpisodeOwnerId] = useState('');
  const [topicSearch, setTopicSearch] = useState('');
  const [topicResults, setTopicResults] = useState<Topic[]>([]);
  const [topicSearchError, setTopicSearchError] = useState('');
  const [topicSearchLoading, setTopicSearchLoading] = useState(false);
  const [projectSaveTitle, setProjectSaveTitle] = useState('');
  const [projectSaveDescription, setProjectSaveDescription] = useState('');
  const sequenceRef = useRef(0);

  const reload = useCallback(async (requestedPage = projectPageRef.current) => {
    const requestId = ++sequenceRef.current;
    setLoading(true);
    setLoadError('');
    setActionError('');
    try {
      if (projectId === null) {
        const result = await getDramaProjects(requestedPage, 50);
        if (requestId !== sequenceRef.current) return;
        setProjects(result.data);
        setProjectPage(result.page);
        projectPageRef.current = result.page;
        setProjectTotal(result.total);
        setProject(null);
        setEligibleMembers([]);
      } else {
        if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new Error('剧目编号无效');
        const result = await getDramaProject(projectId);
        if (requestId !== sequenceRef.current) return;
        setProject(result);
        setProjectSaveTitle(result.title);
        setProjectSaveDescription(result.description);
        setEpisodeNo(String(Math.max(0, ...result.episodes.map((episode) => episode.episode_no)) + 1));
        setEpisodeTopicId('');
        setEpisodeOwnerId('');
        const manager = canManageProject(result, actorId);
        if (manager && canWrite && result.status === 'active') {
          const users = await getEligibleDramaMembers(projectId);
          if (requestId !== sequenceRef.current) return;
          setEligibleMembers(users);
        } else {
          setEligibleMembers([]);
        }
      }
    } catch (error) {
      if (requestId === sequenceRef.current) setLoadError(error instanceof Error ? error.message : '读取剧目信息失败');
    } finally {
      if (requestId === sequenceRef.current) setLoading(false);
    }
  }, [actorId, canWrite, projectId]);

  useEffect(() => {
    void reload(projectId === null ? projectPageRef.current : 1);
    return () => { sequenceRef.current += 1; };
  }, [projectId, reload]);

  useEffect(() => {
    if (projectId === null || !project || !canManageProject(project, actorId) || !canWrite || project.status !== 'active') return;
    const search = topicSearch.trim();
    if (Array.from(search).length < 2) {
      setTopicResults([]);
      setTopicSearchError('');
      setTopicSearchLoading(false);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setTopicSearchLoading(true);
      void getTopics({ association_stage: 'shooting', search, page: 1, limit: 20 })
        .then((result) => {
          if (active) {
            setTopicResults(result.data);
            setTopicSearchError('');
          }
        })
        .catch((error: unknown) => {
          if (active) {
            setTopicResults([]);
            setTopicSearchError(error instanceof Error ? error.message : '读取可关联选题失败');
          }
        })
        .finally(() => { if (active) setTopicSearchLoading(false); });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [actorId, canWrite, project, projectId, topicSearch]);

  const manager = Boolean(project && canManageProject(project, actorId));
  const canManage = Boolean(canWrite && manager && project?.status === 'active');
  const canFinalize = Boolean(project && canWrite && project.status === 'active'
    && (manager || projectRoleForMember(project, actorId).includes('writer')));
  const projectPages = Math.max(1, Math.ceil(projectTotal / 50));
  const selectedTopic = useMemo(() => topicResults.find((topic) => String(topic.id) === episodeTopicId), [episodeTopicId, topicResults]);

  const handleCreateProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || creating || projectTitle.trim().length === 0) return;
    setCreating(true);
    setActionError('');
    try {
      const created = await createDramaProject({ title: projectTitle.trim(), description: projectDescription });
      setNotice('剧目已创建，你现在是本项目的制片负责人。');
      setProjectTitle('');
      setProjectDescription('');
      setCreateProjectOpen(false);
      navigate(`/drama/${created.id}`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '创建剧目失败');
    } finally {
      setCreating(false);
    }
  };

  const handleAddMember = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!project || !canManage || !memberId || saving) return;
    setSaving(true);
    setActionError('');
    try {
      await addDramaProjectMember(project.id, { user_id: Number(memberId), project_role: memberRole });
      setNotice('项目分工已保存。');
      setMemberId('');
      await reload();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '添加项目成员失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveMember = async (member: DramaProjectMember) => {
    if (!project || !canManage || saving) return;
    if (!window.confirm(`移除 ${displayMember(member)} 的“${ROLE_LABELS[member.project_role]}”分工？`)) return;
    setSaving(true);
    setActionError('');
    try {
      await removeDramaProjectMember(project.id, member.user_id, member.project_role);
      setNotice('项目分工已移除。');
      await reload();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '移除项目成员失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateEpisode = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!project || !canManage || saving || !episodeTopicId) return;
    const nextNo = Number(episodeNo);
    if (!Number.isSafeInteger(nextNo) || nextNo < 1) {
      setActionError('请输入有效的集号。');
      return;
    }
    setSaving(true);
    setActionError('');
    try {
      await createDramaEpisode(project.id, {
        episode_no: nextNo,
        title: episodeTitle.trim() || `第 ${nextNo} 集`,
        topic_id: Number(episodeTopicId),
        owner_user_id: episodeOwnerId ? Number(episodeOwnerId) : null,
      });
      setNotice(`第 ${nextNo} 集已加入剧目。`);
      setEpisodeTitle('');
      setEpisodeTopicId('');
      setTopicSearch('');
      await reload();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '创建剧集失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!project || !canManage || saving) return;
    setSaving(true);
    setActionError('');
    try {
      await updateDramaProject(project.id, { title: projectSaveTitle, description: projectSaveDescription });
      setNotice('剧目信息已更新。');
      await reload();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '更新剧目信息失败');
    } finally {
      setSaving(false);
    }
  };

  if (projectId === null) {
    return (
      <PageShell>
        <AnimatedPage className="space-y-6">
          <PageHeader
            title="短剧项目"
            description="按剧目组织分集、选题和定稿稿件。每集沿用现有选题与审批流程。"
            actions={canWrite ? <ActionButton variant="primary" onClick={() => setCreateProjectOpen((open) => !open)}><Plus className="h-4 w-4" />新建剧目</ActionButton> : undefined}
          />
          {actionError ? <p role="alert" className="rounded-xl border border-studio-coral/30 bg-studio-coral/10 p-3 text-sm text-studio-coral-contrast">{actionError}</p> : null}
          {notice ? <p role="status" className="rounded-xl border border-studio-success/30 bg-studio-success/10 p-3 text-sm text-studio-success-contrast">{notice}</p> : null}
          {createProjectOpen ? (
            <GlassPanel className="p-5">
              <form className="grid gap-4 md:grid-cols-[1fr_1.4fr_auto] md:items-end" onSubmit={(event) => void handleCreateProject(event)}>
                <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">
                  剧目名称
                  <input className="xmt-field" value={projectTitle} onChange={(event) => setProjectTitle(event.target.value)} maxLength={120} required />
                </label>
                <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">
                  简介
                  <input className="xmt-field" value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} maxLength={2000} />
                </label>
                <ActionButton type="submit" variant="primary" disabled={creating || !projectTitle.trim()}>{creating ? '正在创建…' : '创建剧目'}</ActionButton>
              </form>
            </GlassPanel>
          ) : null}
          {loadError ? <ReadError message={loadError} onRetry={() => void reload(1)} /> : null}
          {loading ? <LoadingPanel label="正在读取剧目…" /> : projects.length === 0 && !loadError ? (
            <EmptyState icon={Film} title="还没有短剧项目" description={canWrite ? '创建一个剧目，再逐集关联选题和定稿稿件。' : '你暂时还没有加入短剧项目。'} actionLabel={canWrite ? '新建剧目' : undefined} onAction={canWrite ? () => setCreateProjectOpen(true) : undefined} />
          ) : (
            <>
              <section aria-label="剧目列表" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {projects.map((item) => (
                  <Link key={item.id} to={`/drama/${item.id}`} className="group rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-primary">
                    <GlassPanel className="studio-sheen h-full p-5 transition-transform duration-200 group-hover:-translate-y-0.5 motion-reduce:transform-none">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="truncate text-lg font-semibold text-studio-text-primary">{item.title}</h2>
                          <p className="mt-2 line-clamp-2 min-h-10 text-sm text-studio-text-secondary">{item.description || '暂无简介'}</p>
                        </div>
                        <StatusPill tone={item.status === 'active' ? 'success' : 'muted'}>{item.status === 'active' ? '进行中' : '已归档'}</StatusPill>
                      </div>
                      <div className="mt-5 flex items-center gap-2 text-sm text-studio-text-muted"><Clapperboard className="h-4 w-4 text-studio-cyan" />{item.episode_count ?? 0} 集</div>
                    </GlassPanel>
                  </Link>
                ))}
              </section>
              <PageStepper page={projectPage} pages={projectPages} onPage={(next) => { projectPageRef.current = next; setProjectPage(next); void reload(next); }} />
            </>
          )}
        </AnimatedPage>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <AnimatedPage className="space-y-6">
        <PageHeader
          title={project?.title || '剧目详情'}
          description={project?.description || '按集管理选题、分工与已审核定稿。'}
          actions={<ActionButton onClick={() => navigate('/drama')}><ArrowLeft className="h-4 w-4" />返回剧目列表</ActionButton>}
        />
        {actionError ? <p role="alert" className="rounded-xl border border-studio-coral/30 bg-studio-coral/10 p-3 text-sm text-studio-coral-contrast">{actionError}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-studio-success/30 bg-studio-success/10 p-3 text-sm text-studio-success-contrast">{notice}</p> : null}
        {loadError ? <ReadError message={loadError} onRetry={() => void reload()} /> : null}
        {loading ? <LoadingPanel label="正在读取剧目详情…" /> : null}
        {project && !loading ? (
          <>
            {canManage ? (
              <GlassPanel className="p-5">
                <h2 className="mb-4 text-base font-semibold text-studio-text-primary">剧目信息</h2>
                <form className="grid gap-4 md:grid-cols-[1fr_1.5fr_auto] md:items-end" onSubmit={(event) => void handleSaveProject(event)}>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">名称<input className="xmt-field" value={projectSaveTitle} onChange={(event) => setProjectSaveTitle(event.target.value)} maxLength={120} required /></label>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">简介<input className="xmt-field" value={projectSaveDescription} onChange={(event) => setProjectSaveDescription(event.target.value)} maxLength={2000} /></label>
                  <ActionButton type="submit" disabled={saving || (projectSaveTitle === project.title && projectSaveDescription === project.description)}>保存剧目信息</ActionButton>
                </form>
              </GlassPanel>
            ) : null}

            <GlassPanel className="p-5">
              <div className="mb-4 flex items-center gap-2"><Users className="h-5 w-5 text-studio-violet" /><h2 className="text-base font-semibold text-studio-text-primary">项目分工</h2></div>
              {project.members.length ? (
                <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {project.members.map((member) => (
                    <li key={`${member.user_id}-${member.project_role}`} className="flex min-w-0 items-center gap-3 rounded-xl border border-studio-border-soft bg-studio-surface-soft p-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-studio-violet-soft text-sm font-semibold text-studio-violet-contrast">{displayMember(member).slice(0, 1)}</span>
                      <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-studio-text-primary">{displayMember(member)}</strong><small className="text-studio-text-muted">{ROLE_LABELS[member.project_role]}</small></span>
                      {canManage ? <ActionButton className="!min-h-9 px-2 text-xs" onClick={() => void handleRemoveMember(member)} disabled={saving}>移除</ActionButton> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-studio-text-muted">暂无项目成员。</p>}
              {canManage ? (
                <form className="mt-4 grid gap-3 border-t border-studio-border-soft pt-4 sm:grid-cols-[1fr_180px_auto]" onSubmit={(event) => void handleAddMember(event)}>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">选择成员
                    <select className="xmt-field" value={memberId} onChange={(event) => setMemberId(event.target.value)} required>
                      <option value="">请选择成员</option>
                      {eligibleMembers.filter((candidate) => !project.members.some((member) => member.user_id === candidate.id && member.project_role === memberRole)).map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>{displayMember(candidate)} · {candidate.role}</option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">项目分工
                    <select className="xmt-field" value={memberRole} onChange={(event) => { setMemberRole(event.target.value as DramaProjectRole); setMemberId(''); }}>
                      {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <ActionButton type="submit" variant="primary" disabled={saving || !memberId}><Plus className="h-4 w-4" />添加分工</ActionButton>
                </form>
              ) : null}
            </GlassPanel>

            {canManage ? (
              <GlassPanel className="p-5">
                <h2 className="mb-4 text-base font-semibold text-studio-text-primary">新增剧集</h2>
                <form className="grid gap-4 lg:grid-cols-[100px_1fr_1.3fr_1fr_auto] lg:items-end" onSubmit={(event) => void handleCreateEpisode(event)}>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">集号<input className="xmt-field" type="number" min="1" max="999" value={episodeNo} onChange={(event) => setEpisodeNo(event.target.value)} required /></label>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">集名<input className="xmt-field" value={episodeTitle} onChange={(event) => setEpisodeTitle(event.target.value)} maxLength={120} placeholder={`第 ${episodeNo || 'N'} 集`} /></label>
                  <div className="grid gap-1.5 text-sm font-medium text-studio-text-secondary"><label htmlFor="drama-topic-search">搜索可关联选题</label><input id="drama-topic-search" className="xmt-field" value={topicSearch} onChange={(event) => { setTopicSearch(event.target.value); setEpisodeTopicId(''); }} placeholder="输入至少 2 个字" /><select aria-label="选择关联选题" className="xmt-field" value={episodeTopicId} onChange={(event) => setEpisodeTopicId(event.target.value)} required><option value="">请选择现有选题</option>{topicResults.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}</select><span aria-live="polite" className="min-h-4 text-xs font-normal text-studio-text-muted">{topicSearchLoading ? '正在搜索…' : topicSearchError || (topicSearch.trim().length >= 2 && topicResults.length === 0 ? '没有可关联的选题。' : selectedTopic ? `已选：${selectedTopic.title}` : '只显示当前账号有权关联的选题。')}</span></div>
                  <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">负责人（可选）<select className="xmt-field" value={episodeOwnerId} onChange={(event) => setEpisodeOwnerId(event.target.value)}><option value="">暂不指定</option>{project.members.map((member) => <option key={member.user_id} value={member.user_id}>{displayMember(member)} · {ROLE_LABELS[member.project_role]}</option>)}</select></label>
                  <ActionButton type="submit" variant="primary" disabled={saving || !episodeTopicId}><Plus className="h-4 w-4" />添加剧集</ActionButton>
                </form>
              </GlassPanel>
            ) : null}

            <section aria-label="分集列表" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold text-studio-text-primary">分集制作</h2><p className="mt-1 text-sm text-studio-text-secondary">每集关联一个现有选题；定稿快照固定当时审核通过的稿件正文。</p></div><ActionButton onClick={() => void reload()}><RotateCw className="h-4 w-4" />刷新</ActionButton></div>
              {project.episodes.length ? project.episodes.map((episode) => (
                <DramaEpisodeCard
                  key={episode.id}
                  episode={episode}
                  members={project.members}
                  canManage={canManage}
                  canFinalize={canFinalize && episode.status === 'active'}
                  onOpenStoryboard={() => navigate(`/drama/${project.id}/episodes/${episode.id}/storyboard`)}
                  onUpdate={async (patch) => {
                    setSaving(true);
                    setActionError('');
                    try { await updateDramaEpisode(episode.id, patch); setNotice(`第 ${episode.episode_no} 集已更新。`); await reload(); }
                    catch (error) { setActionError(error instanceof Error ? error.message : '更新剧集失败'); }
                    finally { setSaving(false); }
                  }}
                  onError={setActionError}
                  onNotice={setNotice}
                />
              )) : <EmptyState icon={BookOpenCheck} title="还没有分集" description={canManage ? '为每集选择一个现有选题，再指定项目内负责人。' : '项目负责人添加分集后，会显示在这里。'} />}
            </section>
          </>
        ) : null}
      </AnimatedPage>
    </PageShell>
  );
}

function DramaEpisodeCard({
  episode,
  members,
  canManage,
  canFinalize,
  onOpenStoryboard,
  onUpdate,
  onError,
  onNotice,
}: {
  episode: DramaEpisode;
  members: DramaProjectMember[];
  canManage: boolean;
  canFinalize: boolean;
  onOpenStoryboard: () => void;
  onUpdate: (patch: Partial<Pick<DramaEpisode, 'owner_user_id' | 'status'>>) => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [snapshots, setSnapshots] = useState<DramaScriptSnapshot[]>([]);
  const [sources, setSources] = useState<Production[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [ownerDraft, setOwnerDraft] = useState(episode.owner_user_id ? String(episode.owner_user_id) : '');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setOwnerDraft(episode.owner_user_id ? String(episode.owner_user_id) : ''); }, [episode.owner_user_id]);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    setLoading(true);
    setError('');
    void Promise.all([
      getDramaEpisodeSnapshots(episode.id),
      canFinalize ? getProduction({ topic_id: episode.topic_id }) : Promise.resolve([]),
    ]).then(([nextSnapshots, nextSources]) => {
      if (!active) return;
      setSnapshots(nextSnapshots);
      setSources(nextSources.filter((source) => source.status === 'approved'));
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : '读取定稿稿件失败');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [canFinalize, episode.id, episode.topic_id, expanded]);

  const captureSnapshot = async () => {
    if (!canFinalize || !selectedSourceId || saving) return;
    setSaving(true);
    setError('');
    try {
      await createDramaEpisodeSnapshot(episode.id, Number(selectedSourceId));
      setSnapshots(await getDramaEpisodeSnapshots(episode.id));
      setSelectedSourceId('');
      onNotice(`第 ${episode.episode_no} 集定稿快照已保存。`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '保存定稿快照失败';
      setError(message);
      onError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <GlassPanel className="studio-sheen overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-semibold text-studio-text-primary">第 {episode.episode_no} 集 · {episode.title}</h3><StatusPill tone={episode.status === 'active' ? 'success' : 'muted'}>{episode.status === 'active' ? '进行中' : '已归档'}</StatusPill></div>
          <p className="mt-2 text-sm text-studio-text-secondary">选题：{episode.topic_title || `#${episode.topic_id}`} <span className="mx-1 text-studio-text-muted">·</span>负责人：{episode.owner_name || '未指定'}</p>
          <p className="mt-1 text-xs text-studio-text-muted">{episode.final_snapshot_count ?? snapshots.length} 份定稿快照</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton onClick={onOpenStoryboard}><BookOpenCheck className="h-4 w-4" />分镜表</ActionButton>
          {canManage && episode.status === 'active' ? (
            <>
              <label className="sr-only" htmlFor={`drama-owner-${episode.id}`}>第 {episode.episode_no} 集负责人</label>
              <select id={`drama-owner-${episode.id}`} className="xmt-field min-w-40" value={ownerDraft} onChange={(event) => setOwnerDraft(event.target.value)}>
                <option value="">未指定负责人</option>
                {members.map((member) => <option key={`${member.user_id}-${member.project_role}`} value={member.user_id}>{displayMember(member)} · {ROLE_LABELS[member.project_role]}</option>)}
              </select>
              <ActionButton onClick={() => void onUpdate({ owner_user_id: ownerDraft ? Number(ownerDraft) : null })} disabled={saving || ownerDraft === (episode.owner_user_id ? String(episode.owner_user_id) : '')}>保存负责人</ActionButton>
              <ActionButton onClick={() => void onUpdate({ status: 'archived' })} disabled={saving}><Archive className="h-4 w-4" />归档</ActionButton>
            </>
          ) : null}
          <ActionButton aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? '收起定稿' : '查看定稿'}</ActionButton>
        </div>
      </div>
      {expanded ? (
        <div className="border-t border-studio-border-soft bg-studio-surface-soft p-5">
          {error ? <p role="alert" className="mb-3 rounded-lg border border-studio-coral/30 bg-studio-coral/10 p-3 text-sm text-studio-coral-contrast">{error}</p> : null}
          {canFinalize ? (
            <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="grid gap-1.5 text-sm font-medium text-studio-text-secondary">选择已通过的创作稿作为定稿来源
                <select className="xmt-field" value={selectedSourceId} onChange={(event) => setSelectedSourceId(event.target.value)}>
                  <option value="">请选择已通过版本</option>
                  {sources.map((source) => <option key={source.id} value={source.id}>{source.topic_title || '关联选题'} · {source.version || 'v1.0'} · #{source.id}</option>)}
                </select>
              </label>
              <ActionButton variant="primary" onClick={() => void captureSnapshot()} disabled={!selectedSourceId || saving || episode.status !== 'active'}><BookOpenCheck className="h-4 w-4" />保存不可变定稿</ActionButton>
            </div>
          ) : null}
          {loading ? <p role="status" className="text-sm text-studio-text-muted">正在读取定稿…</p> : null}
          {!loading && snapshots.length === 0 ? <p className="text-sm text-studio-text-muted">该集还没有定稿快照。</p> : null}
          <ul className="space-y-3">
            {snapshots.map((snapshot) => (
              <li key={snapshot.id} className="rounded-xl border border-studio-border-soft bg-studio-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-studio-text-primary">{snapshot.source_topic_title} · {snapshot.source_version}</strong><span className="text-xs text-studio-text-muted">{formatBeijingTime(snapshot.captured_at)}</span></div>
                <p className="mt-1 text-xs text-studio-text-muted">来源创作 #{snapshot.source_production_id} · SHA-256 {snapshot.content_sha256.slice(0, 12)}…</p>
                <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-studio-surface-soft p-3 text-xs leading-5 text-studio-text-secondary">{snapshot.content_markdown || snapshot.content}</pre>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </GlassPanel>
  );
}

function ReadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <GlassPanel role="alert" className="flex flex-wrap items-center justify-between gap-3 border-studio-coral/30 bg-studio-coral/10 p-4"><span className="text-sm text-studio-coral-contrast">{message}</span><ActionButton onClick={onRetry}><RotateCw className="h-4 w-4" />重新读取</ActionButton></GlassPanel>;
}

function LoadingPanel({ label }: { label: string }) {
  return <GlassPanel role="status" className="flex items-center gap-3 p-5 text-sm text-studio-text-muted"><LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{label}</GlassPanel>;
}

function PageStepper({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return <div className="flex items-center justify-center gap-3"><ActionButton onClick={() => onPage(page - 1)} disabled={page <= 1}>上一页</ActionButton><span className="text-sm text-studio-text-muted">第 {page} / {pages} 页</span><ActionButton onClick={() => onPage(page + 1)} disabled={page >= pages}>下一页</ActionButton></div>;
}
