import { lazy, Suspense } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { BarChart3, Heart, MessageCircle, Play, Share2, RefreshCw } from 'lucide-react';
import LoadingState from '../../components/common/LoadingState';
import ActionButton from '../../components/studio/ActionButton';
import type { Publishing as PublishingType, Topic } from '../../types';
import type { PublishingFormData } from './presentation';

const FormModal = lazy(() => import('../../components/common/FormModal'));

type PublishingFormDialogProps = {
  open: boolean;
  onCancel: () => void;
  onSubmit: () => Promise<void>;
  loading: boolean;
  locked: boolean;
  editingPublishing: PublishingType | null;
  updateVerificationNotice: string | null;
  publishingEditConflict: boolean;
  reloadingConflictedPublishing: boolean;
  onDiscardDraft: () => void;
  onReloadConflictedPublishing: () => void;
  topics: Topic[];
  formData: PublishingFormData;
  setFormData: Dispatch<SetStateAction<PublishingFormData>>;
  savingPublishing: boolean;
  publishingWritesLocked: boolean;
};

export default function PublishingFormDialog({
  open,
  onCancel,
  onSubmit,
  loading,
  locked,
  editingPublishing,
  updateVerificationNotice,
  publishingEditConflict,
  reloadingConflictedPublishing,
  onDiscardDraft,
  onReloadConflictedPublishing,
  topics,
  formData,
  setFormData,
  savingPublishing,
  publishingWritesLocked,
}: PublishingFormDialogProps) {
  const editingUsesDouyinData = editingPublishing?.data_source === 'douyin';

  return (
    <Suspense fallback={<LoadingState type="inline" text="正在打开发布记录窗口…" />}>
      <FormModal
        open={open}
        onCancel={onCancel}
        onSubmit={onSubmit}
        loading={loading}
        locked={locked}
        footer={publishingEditConflict ? (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <ActionButton type="button" variant="ghost" disabled={reloadingConflictedPublishing} onClick={onDiscardDraft}>
              放弃草稿并关闭
            </ActionButton>
            <ActionButton type="button" disabled={reloadingConflictedPublishing} onClick={onReloadConflictedPublishing}>
              <RefreshCw className={`h-4 w-4 ${reloadingConflictedPublishing ? 'animate-spin' : ''}`} />
              {reloadingConflictedPublishing ? '正在载入最新记录…' : '放弃草稿并载入最新记录'}
            </ActionButton>
          </div>
        ) : undefined}
        title={editingPublishing ? '编辑发布记录' : '添加发布记录'}
        submitText={publishingEditConflict ? '保存已暂停' : editingPublishing ? '更新' : '保存'}
        cancelText="取消"
        size="xl"
      >
        <div className="space-y-4">
          {editingPublishing && updateVerificationNotice ? (
            <div role="status" className="rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast">
              {updateVerificationNotice}
              {publishingEditConflict ? ' 选择下方“放弃草稿并载入最新记录”会清除这些未保存内容，再显示服务器最新值。' : ''}
            </div>
          ) : null}
          {editingUsesDouyinData ? (
            <div className="rounded-button border border-studio-cyan/30 bg-studio-cyan/10 px-4 py-3 text-sm text-studio-cyan-contrast">
              已关联抖音作品。平台、发布时间和状态由作品关联记录决定；下方数值填写这条作品截至当前的累计表现，官方导出中已有指标仍优先展示。
            </div>
          ) : null}
          <div>
            <label htmlFor="publishing-topic-id" className="mb-2 block text-sm font-medium text-studio-text-secondary">关联选题 *</label>
            <select
              id="publishing-topic-id"
              name="topic_id"
              value={formData.topic_id}
              onChange={(event) => setFormData({ ...formData, topic_id: event.target.value })}
              className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
              disabled={Boolean(editingPublishing) || savingPublishing || publishingWritesLocked}
            >
              <option value="">请选择选题</option>
              {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="publishing-platform" className="mb-2 block text-sm font-medium text-studio-text-secondary">发布平台</label>
              <input
                id="publishing-platform"
                name="platform"
                type="text"
                value={formData.platform}
                onChange={(event) => setFormData({ ...formData, platform: event.target.value })}
                className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
                placeholder="如：抖音、小红书、视频号"
                disabled={editingUsesDouyinData || savingPublishing || publishingWritesLocked}
              />
            </div>
            <div>
              <label htmlFor="publishing-url" className="mb-2 block text-sm font-medium text-studio-text-secondary">发布链接</label>
              <input
                id="publishing-url"
                name="url"
                type="text"
                value={formData.url}
                onChange={(event) => setFormData({ ...formData, url: event.target.value })}
                className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
                placeholder="请输入发布链接"
                disabled={savingPublishing || publishingWritesLocked}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="publishing-publish-time" className="mb-2 block text-sm font-medium text-studio-text-secondary">发布时间</label>
              <input
                id="publishing-publish-time"
                name="publish_time"
                type="date"
                value={formData.publish_time}
                onChange={(event) => setFormData({ ...formData, publish_time: event.target.value })}
                className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={editingUsesDouyinData || formData.status !== 'pending' || savingPublishing || publishingWritesLocked}
              />
            </div>
            <div>
              <label htmlFor="publishing-status" className="mb-2 block text-sm font-medium text-studio-text-secondary">状态</label>
              <select
                id="publishing-status"
                name="status"
                value={formData.status}
                onChange={(event) => setFormData({ ...formData, status: event.target.value })}
                className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
                disabled={editingUsesDouyinData || savingPublishing || publishingWritesLocked}
              >
                <option value="pending">待发布</option>
                <option value="published">已发布</option>
                <option value="failed">发布异常</option>
                <option value="scheduled">已定时</option>
              </select>
            </div>
          </div>

          <div className="mt-4 border-t border-studio-border-soft pt-4">
            <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-studio-text-primary">
              <BarChart3 className="h-5 w-5 text-studio-cyan" />
              数据统计
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {[
                { key: 'views', label: '播放量', icon: Play },
                { key: 'likes', label: '点赞量', icon: Heart },
                { key: 'shares', label: '分享量', icon: Share2 },
                { key: 'comments', label: '评论量', icon: MessageCircle },
              ].map((field) => {
                const Icon = field.icon;
                return (
                  <div key={field.key}>
                    <label htmlFor={`publishing-metric-${field.key}`} className="mb-2 flex items-center gap-1 text-sm font-medium text-studio-text-secondary">
                      <Icon className="h-4 w-4 text-studio-cyan" />
                      手工补充{field.label}
                    </label>
                    <input
                      id={`publishing-metric-${field.key}`}
                      name={field.key}
                      type="number"
                      value={formData[field.key as keyof PublishingFormData]}
                      onChange={(event) => setFormData({ ...formData, [field.key]: event.target.value })}
                      className="w-full rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-2 text-studio-text-primary outline-none focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
                      min="0"
                      step="1"
                      placeholder="留空表示未补充"
                      disabled={savingPublishing || publishingWritesLocked}
                    />
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-studio-text-muted">请填写单条作品截至当前的累计值，不是某一天的新增量。手工值按发布记录分别保存；留空表示未补充，不会写入 0，也不会覆盖抖音官方已提供的指标。</p>
          </div>
        </div>
      </FormModal>
    </Suspense>
  );
}
