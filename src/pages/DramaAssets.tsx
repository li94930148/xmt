import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Plus } from 'lucide-react';
import { createDramaAsset, getDramaAssets, getDramaProject, type DramaAssetKind, type DramaAssetReference, type DramaAssetVersion, type DramaProjectDetail } from '@/api/drama';
import { getResourceCenterResources, type ResourceListItem } from '@/api/resourceCenter';
import ActionButton from '@/components/studio/ActionButton';
import GlassPanel from '@/components/studio/GlassPanel';
import PageHeader from '@/components/studio/PageHeader';
import PageShell from '@/components/studio/PageShell';
import { usePermission } from '@/hooks/usePermission';
import { useAuthStore } from '@/store';

const kinds: Record<DramaAssetKind, string> = { character: '人物', scene: '场景', prop: '道具' };
const referenceKinds: Record<DramaAssetKind, Record<string, string>> = {
  character: { portrait: '定妆照', three_view: '三视图', costume: '服装版本' },
  scene: { angle: '场景方向参考' },
  prop: { reference: '道具参考', three_view: '三视图' },
};
function emptyReference(kind: DramaAssetKind): DramaAssetReference {
  return { kind: Object.keys(referenceKinds[kind])[0]!, url: '', caption: '' };
}
export default function DramaAssets() {
  const { projectId } = useParams();
  const actor = useAuthStore((state) => state.user?.id);
  return <AssetsContent key={`${actor}:${projectId}`} />;
}
function AssetsContent() {
  const projectId = Number(useParams().projectId);
  const actor = useAuthStore((state) => state.user?.id);
  const { hasPermission } = usePermission();
  const [project, setProject] = useState<DramaProjectDetail | null>(null);
  const [assets, setAssets] = useState<DramaAssetVersion[]>([]);
  const [resources, setResources] = useState<ResourceListItem[]>([]);
  const [search, setSearch] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [kind, setKind] = useState<DramaAssetKind>('character');
  const [version, setVersion] = useState('');
  const [refs, setRefs] = useState<DramaAssetReference[]>([emptyReference('character')]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [resourcePage, setResourcePage] = useState(0);
  const [resourcePages, setResourcePages] = useState(0);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    if (!Number.isSafeInteger(projectId) || projectId < 1) { setError('剧目编号无效'); return; }
    try {
      const [p, a] = await Promise.all([getDramaProject(projectId), getDramaAssets(projectId)]);
      if (seq === sequence.current) { setProject(p); setAssets(a); }
    } catch (reason) {
      if (seq === sequence.current) { setProject(null); setAssets([]); setError(reason instanceof Error ? reason.message : '读取资料失败'); }
    }
  }, [projectId]);
  useEffect(() => {
    const generation = sequence;
    void load();
    return () => { generation.current++; };
  }, [load]);
  const canAdd = Boolean(project?.status === 'active' && actor && hasPermission('production:update') && hasPermission('resource:view')
    && (project.created_by === actor || project.members.some((m) => m.user_id === actor && ['producer','director','art'].includes(m.project_role))));
  const searchResources = async (page: number) => {
    if (searching) return;
    setSearching(true); setError('');
    try {
      const result = await getResourceCenterResources({ keyword: search.trim() || undefined, status: 'published', page, page_size: 30 });
      setResources(result.data); setResourcePage(page); setResourcePages(result.pagination.total_pages);
      setResourceId('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '搜索资料失败'); }
    finally { setSearching(false); }
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canAdd || busy || !resourceId || !version.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await createDramaAsset(projectId, { resource_id: Number(resourceId), kind, version_label: version, references: refs });
      setVersion(''); setRefs([emptyReference(kind)]); setNotice('资料版本已保存，已有镜头引用保持不变。'); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败，请刷新核实后重试。'); }
    finally { setBusy(false); }
  };
  return <PageShell><PageHeader title="剧目资料版本" description={project?.title || '人物、场景与道具参考'} actions={<Link className="xmt-btn xmt-btn-secondary" to={`/drama/${projectId}`}><ArrowLeft className="h-4 w-4" />返回剧目</Link>} />
    {error ? <p role="alert" className="text-studio-coral-contrast">{error}</p> : null}
    {notice ? <p role="status" className="text-studio-text-secondary">{notice}</p> : null}
    {canAdd ? <GlassPanel className="space-y-4 p-5">
      <h2 className="text-lg font-semibold text-studio-text-primary">新增资料版本</h2>
      <p className="text-sm text-studio-text-secondary">从资料中心选择资料，保存后参考链接和版本固定。私人或项目资料仅可由其所有者或资料管理员分享至剧目。</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void searchResources(1); }}>
        <label className="grid flex-1 gap-1 text-sm text-studio-text-secondary">搜索资料<input className="xmt-field" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="输入资料标题关键词" /></label>
        <ActionButton type="submit" disabled={searching}>搜索资料</ActionButton>
      </form>
      {resourcePage ? <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-studio-text-muted">第 {resourcePage} / {Math.max(1,resourcePages)} 页</span>
        <ActionButton disabled={searching || resourcePage <= 1} onClick={() => void searchResources(resourcePage - 1)}>上一页</ActionButton>
        <ActionButton disabled={searching || resourcePage >= resourcePages} onClick={() => void searchResources(resourcePage + 1)}>下一页</ActionButton>
      </div> : null}
      <form className="grid gap-3" onSubmit={(event) => void save(event)}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm text-studio-text-secondary">资料<select aria-label="选择资料" required className="xmt-field" value={resourceId} onChange={(e) => setResourceId(e.target.value)}><option value="">请先搜索并选择</option>{resources.map((r) => <option key={r.id} value={r.id}>{r.title} · #{r.id}</option>)}</select></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">资料类型<select className="xmt-field" value={kind} onChange={(e) => { const next = e.target.value as DramaAssetKind; setKind(next); setRefs([emptyReference(next)]); }}>{Object.entries(kinds).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">版本名称<input required maxLength={80} className="xmt-field" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="例如 冬装 v1" /></label>
        </div>
        {refs.map((ref, index) => <div key={index} className="grid gap-2 rounded-xl border border-studio-border-soft p-3 sm:grid-cols-[1fr_2fr_1fr_auto]">
          <label className="grid gap-1 text-sm text-studio-text-secondary">参考类型<select className="xmt-field" value={ref.kind} onChange={(e) => setRefs((old) => old.map((r,i) => i === index ? { ...r, kind: e.target.value } : r))}>{Object.entries(referenceKinds[kind]).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">外部链接<input required type="url" className="xmt-field" value={ref.url} onChange={(e) => setRefs((old) => old.map((r,i) => i === index ? { ...r, url: e.target.value } : r))} /></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">说明<input maxLength={240} className="xmt-field" value={ref.caption} onChange={(e) => setRefs((old) => old.map((r,i) => i === index ? { ...r, caption: e.target.value } : r))} /></label>
          <ActionButton className="self-end" disabled={refs.length === 1} onClick={() => setRefs((old) => old.filter((_,i) => i !== index))}>移除</ActionButton>
        </div>)}
        <div className="flex flex-wrap gap-2"><ActionButton disabled={refs.length >= 20} onClick={() => setRefs((old) => [...old,emptyReference(kind)])}><Plus className="h-4 w-4" />添加参考链接</ActionButton>
          <ActionButton type="submit" variant="primary" disabled={busy || !resourceId || !version.trim()}>保存资料版本</ActionButton></div>
      </form>
    </GlassPanel> : null}
    <GlassPanel className="space-y-3 p-5"><h2 className="text-lg font-semibold text-studio-text-primary">已共享的资料版本</h2>
      {assets.length ? assets.map((asset) => <article key={asset.id} className="rounded-xl border border-studio-border-soft p-3">
        <h3 className="font-medium text-studio-text-primary">{kinds[asset.kind]} · {asset.resource_title} · {asset.version_label}</h3>
        <ul className="mt-2 space-y-1">{asset.references.map((ref,i) => <li key={i}><a className="inline-flex items-center gap-1 text-sm text-studio-primary underline" href={ref.url} target="_blank" rel="noopener noreferrer">{referenceKinds[asset.kind][ref.kind] || ref.kind} · {ref.caption || '查看参考'} <ExternalLink className="h-3 w-3" /></a></li>)}</ul>
      </article>) : <p className="text-sm text-studio-text-muted">暂无资料版本。</p>}
    </GlassPanel>
  </PageShell>;
}
