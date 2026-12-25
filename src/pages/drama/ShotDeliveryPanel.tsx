import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Save } from 'lucide-react';
import {
  DramaApiError, getDramaAssets, getDramaShotDeliveries, reviewDramaDelivery, setDramaShotAssets, submitDramaDelivery,
  type DramaAssetVersion, type DramaShotDeliveries,
} from '@/api/drama';
import ActionButton from '@/components/studio/ActionButton';

export default function ShotDeliveryPanel({ shotId, canLink, canSubmit, canReview, onChanged }: {
  shotId: number; canLink: boolean; canSubmit: boolean; canReview: boolean; onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return <div className="mt-3">
    <ActionButton onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '收起资料与交付' : '资料与交付'}</ActionButton>
    {open ? <DeliveryContent shotId={shotId} canLink={canLink} canSubmit={canSubmit} canReview={canReview} onChanged={onChanged} /> : null}
  </div>;
}

function DeliveryContent({ shotId, canLink, canSubmit, canReview, onChanged }: {
  shotId: number; canLink: boolean; canSubmit: boolean; canReview: boolean; onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<DramaShotDeliveries | null>(null);
  const [available, setAvailable] = useState<DramaAssetVersion[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<number,string>>({});
  const savedIds = data?.assets.map((a) => a.id) ?? [];
  const dirty = selected.length !== savedIds.length || selected.some((id) => !savedIds.includes(id));
  const load = useCallback(async () => {
    const result = await getDramaShotDeliveries(shotId);
    const assets = canLink ? await getDramaAssets(result.project_id) : [];
    setData(result); setAvailable(assets); setSelected(result.assets.map((a) => a.id));
  }, [shotId, canLink]);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const result = await getDramaShotDeliveries(shotId);
        const assets = canLink ? await getDramaAssets(result.project_id) : [];
        if (current) { setData(result); setAvailable(assets); setSelected(result.assets.map((a) => a.id)); }
      } catch (reason) { if (current) setError(reason instanceof Error ? reason.message : '读取失败'); }
    })();
    return () => { current = false; };
  }, [shotId, canLink]);
  const run = async (operation: () => Promise<void>, message: string) => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await operation(); setNotice(message);
      try { await load(); await onChanged(); }
      catch { setError('操作已确认，刷新失败。请重新读取核实，勿重复提交。'); }
    } catch (reason) {
      setError(reason instanceof DramaApiError ? reason.message : '操作结果尚未确认，请重新读取核实，勿重复提交。');
    }
    finally { setBusy(false); }
  };
  const refresh = async () => {
    setBusy(true); setError('');
    try { await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : '读取失败'); }
    finally { setBusy(false); }
  };
  return <section className="mt-3 space-y-4 rounded-xl border border-studio-border-soft p-4" aria-label="镜头资料与交付">
    {error ? <p role="alert" className="text-sm text-studio-coral-contrast">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-studio-text-secondary">{notice}</p> : null}
    <ActionButton disabled={busy || dirty} onClick={() => void refresh()}>重新读取资料与交付</ActionButton>
    {!data ? <p className="text-sm text-studio-text-muted">正在读取或等待重试。</p> : <>
      <div className="space-y-2"><h4 className="font-semibold text-studio-text-primary">引用的资料版本</h4>
        {data.assets.length ? data.assets.map((a) => <div key={a.id} className="text-sm text-studio-text-secondary">{a.resource_title} · {a.version_label}
          {a.references.map((r,i) => <a key={i} href={r.url} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-studio-primary underline">{r.caption || '参考'} <ExternalLink className="h-3 w-3" /></a>)}
        </div>) : <p className="text-sm text-studio-text-muted">尚未引用资料。</p>}
        {canLink ? <div className="grid gap-2">
          {available.map((a) => <label key={a.id} className="flex items-center gap-2 text-sm text-studio-text-secondary">
            <input type="checkbox" checked={selected.includes(a.id)} onChange={(e) => setSelected((old) => e.target.checked ? [...old,a.id] : old.filter((id) => id !== a.id))} />
            {a.resource_title} · {a.version_label}
          </label>)}
          <ActionButton disabled={busy} onClick={() => void run(async () => { await setDramaShotAssets(shotId, data.revision, selected); }, '资料引用已保存。')}><Save className="h-4 w-4" />保存引用</ActionButton>
          {dirty ? <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-studio-text-muted">请先保存或撤销资料引用修改。</span><ActionButton disabled={busy} onClick={() => setSelected(savedIds)}>撤销引用修改</ActionButton></div> : null}
        </div> : null}
      </div>
      <div className="space-y-2"><h4 className="font-semibold text-studio-text-primary">交付版本</h4>
        {data.deliveries.length ? data.deliveries.map((d) => <article key={d.id} className="space-y-2 rounded-lg border border-studio-border-soft p-3 text-sm text-studio-text-secondary">
          <p><a className="text-studio-primary underline" href={d.external_url} target="_blank" rel="noopener noreferrer">{d.version_label}</a> · {d.submitter_name || '提交人'} · {d.submitted_at}</p>
          <p>{d.notes}</p><p>{d.is_adopted ? '当前采用' : d.decision === 'accepted' ? '已通过，已有更新采用版' : d.decision === 'rejected' ? '已退回' : '待审核'} {d.reviewer_name ? `· ${d.reviewer_name}` : ''} {d.review_notes}</p>
          <p>提交时引用的资料 {d.asset_versions?.length ? d.asset_versions.map((a) => `${a.resource_title} · ${a.version_label}`).join('、') : '无'}</p>
          {canReview && !d.decision ? <div className="flex flex-wrap gap-2">
            <input className="xmt-field flex-1" aria-label={`${d.version_label} 审核备注`} placeholder="审核备注" maxLength={4000} value={reviewNotes[d.id] || ''} onChange={(e) => setReviewNotes((old) => ({ ...old,[d.id]: e.target.value }))} />
            <ActionButton disabled={busy || dirty} onClick={() => void run(async () => { await reviewDramaDelivery(d.id,'rejected',reviewNotes[d.id] || ''); }, '已退回该版本。')}>退回</ActionButton>
            <ActionButton disabled={busy || dirty} onClick={() => void run(async () => { await reviewDramaDelivery(d.id,'accepted',reviewNotes[d.id] || ''); }, '已采用该版本。')}>通过并采用</ActionButton>
          </div> : null}
        </article>) : <p className="text-sm text-studio-text-muted">暂无交付版本。</p>}
        {canSubmit ? <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => {
          await submitDramaDelivery(shotId, { version_label: version, external_url: url, notes });
          setVersion(''); setUrl(''); setNotes('');
        }, '交付版本已提交。'); }}>
          <label className="grid gap-1 text-sm text-studio-text-secondary">版本名称<input required maxLength={80} className="xmt-field" value={version} onChange={(e) => setVersion(e.target.value)} /></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">交付链接<input required type="url" className="xmt-field" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="grid gap-1 text-sm text-studio-text-secondary">提交备注<textarea maxLength={4000} className="xmt-field" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <ActionButton type="submit" disabled={busy || dirty || !version.trim() || !url.trim()}>提交交付</ActionButton>
        </form> : null}
      </div>
    </>}
  </section>;
}
