import { lazy, Suspense } from 'react';
import { Unlink } from 'lucide-react';
import LoadingState from '../../components/common/LoadingState';
import ActionButton from '../../components/studio/ActionButton';
import SearchBar from '../../components/studio/SearchBar';
import { formatBeijingDate } from '../../lib/utils';
import type { PublishingDouyinCandidate } from '../../api';
import type { Publishing as PublishingType } from '../../types';

const BaseModal = lazy(() => import('../../components/common/BaseModal'));

type PublishingDouyinLinkDialogProps = {
  target: PublishingType;
  query: string;
  candidates: PublishingDouyinCandidate[];
  loading: boolean;
  saving: boolean;
  onClose: () => void;
  onQueryChange: (query: string) => void;
  onSearch: () => void;
  onLink: (workId: number | null) => void;
};

export default function PublishingDouyinLinkDialog({
  target,
  query,
  candidates,
  loading,
  saving,
  onClose,
  onQueryChange,
  onSearch,
  onLink,
}: PublishingDouyinLinkDialogProps) {
  return (
    <Suspense fallback={<LoadingState type="inline" text="正在打开抖音关联窗口…" />}>
      <BaseModal
        open
        onClose={onClose}
        closeOnOverlayClick={!saving}
        closeOnEscape={!saving}
        showCloseButton={!saving}
        size="lg"
        title="关联抖音作品"
        description={`发布稿件：${target.topic_title || '未命名发布内容'}`}
        footer={(
          <div className="flex items-center justify-between gap-3">
            <div>
              {target.douyin_work_id ? (
                <ActionButton type="button" onClick={() => onLink(null)} disabled={loading || saving}>
                  <Unlink className="h-4 w-4" />
                  解除当前关联
                </ActionButton>
              ) : null}
            </div>
            <ActionButton type="button" onClick={onClose} disabled={saving}>关闭</ActionButton>
          </div>
        )}
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchBar
              id="douyin-candidate-search"
              name="douyin-candidate-search"
              aria-label="搜索抖音作品标题关键词"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="输入抖音作品标题关键词"
              className="flex-1"
            />
            <ActionButton type="button" disabled={loading || saving} onClick={onSearch}>
              搜索候选
            </ActionButton>
          </div>
          <p className="text-xs leading-5 text-studio-text-muted">
            系统只自动绑定唯一的高置信结果；同名、近似或已被其他稿件占用的作品需要人工确认。
          </p>
          {loading ? (
            <LoadingState type="section" text="正在读取抖音作品..." />
          ) : candidates.length === 0 ? (
            <div className="rounded-button border border-studio-border-soft px-4 py-8 text-center text-sm text-studio-text-muted">
              暂无候选作品
            </div>
          ) : (
            <div className="space-y-2">
              {candidates.map((candidate) => {
                const linkedHere = candidate.linked_publishing_id === target.id;
                const linkedElsewhere = Boolean(candidate.linked_publishing_id && !linkedHere);
                return (
                  <div key={candidate.id} className="rounded-button border border-studio-border-soft bg-studio-surface-soft p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-medium text-studio-text-primary">{candidate.title}</p>
                        <p className="mt-1 text-xs text-studio-text-muted">
                          {formatBeijingDate(candidate.publish_time)} · 播放 {(candidate.play_count || 0).toLocaleString()} · 点赞 {(candidate.like_count || 0).toLocaleString()}
                        </p>
                        <p className="mt-1 text-xs text-studio-cyan-contrast">
                          标题匹配 {Math.round(candidate.match_score * 100)}% · {candidate.match_method === 'exact' ? '标题一致' : candidate.match_method === 'containment' ? '标题包含' : '近似标题'}
                        </p>
                      </div>
                      <ActionButton
                        type="button"
                        variant={linkedHere ? 'primary' : 'secondary'}
                        disabled={loading || saving || linkedHere || linkedElsewhere}
                        onClick={() => onLink(candidate.id)}
                      >
                        {linkedHere ? '当前关联' : linkedElsewhere ? '已关联其他稿件' : '关联此作品'}
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </BaseModal>
    </Suspense>
  );
}
