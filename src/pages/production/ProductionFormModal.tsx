import type { Ref } from 'react';
import type { Topic } from '../../types';
import BaseModal from '../../components/common/BaseModal';
import { useThemeStyles } from '../../hooks/useThemeStyles';

export type ProductionFormData = { topic_id: string; version: string; content: string; status: string };

type Props = {
  mode: 'create' | 'edit';
  open: boolean;
  formData: ProductionFormData;
  topics: Topic[];
  saving: boolean;
  locked: boolean;
  textareaRef: Ref<HTMLTextAreaElement>;
  onClose: () => void;
  onSubmit: () => void;
  onFieldChange: (field: keyof ProductionFormData, value: string) => void;
};

export default function ProductionFormModal({
  mode,
  open,
  formData,
  topics,
  saving,
  locked,
  textareaRef,
  onClose,
  onSubmit,
  onFieldChange,
}: Props) {
  const styles = useThemeStyles();
  const isCreate = mode === 'create';
  const closeDisabled = saving || locked;
  const idPrefix = isCreate ? 'production-create' : 'production-edit';

  return (
    <BaseModal
      open={open}
      onClose={onClose}
      title={isCreate ? '添加创作记录' : '编辑创作记录'}
      size="md"
      closeOnOverlayClick={!closeDisabled}
      closeOnEscape={!closeDisabled}
      showCloseButton={!closeDisabled}
      footer={(
        <div className="flex gap-3">
          <button
            type="button"
            disabled={closeDisabled}
            onClick={onClose}
            className={`flex-1 rounded-button px-4 py-2 ${styles.buttonSecondary} transition-colors disabled:cursor-not-allowed disabled:opacity-50`}
          >
            取消
          </button>
          <button
            type="button"
            disabled={closeDisabled}
            onClick={onSubmit}
            className={`flex-1 rounded-button px-4 py-2 ${styles.buttonPrimary} transition-colors disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {saving ? '保存中...' : isCreate ? '保存' : '更新'}
          </button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={`${idPrefix}-topic`} className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>
            关联选题 <span aria-hidden="true">*</span>
          </label>
          <select
            id={`${idPrefix}-topic`}
            name="topic_id"
            required
            value={formData.topic_id}
            onChange={(event) => onFieldChange('topic_id', event.target.value)}
            className={`w-full rounded-lg border px-4 py-2 ${styles.bgInput} ${styles.borderInput} ${styles.textPrimary} ${styles.focusRing}`}
          >
            <option value="">请选择选题</option>
            {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
          </select>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-version`} className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>版本</label>
          <input
            id={`${idPrefix}-version`}
            name="version"
            type="text"
            value={formData.version}
            onChange={(event) => onFieldChange('version', event.target.value)}
            className={`w-full rounded-lg border px-4 py-2 ${styles.bgInput} ${styles.borderInput} ${styles.textPrimary} ${styles.focusRing}`}
            placeholder="如：v1.0"
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-content`} className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>内容描述</label>
          <textarea
            id={`${idPrefix}-content`}
            name="content"
            ref={textareaRef}
            value={formData.content}
            onChange={(event) => onFieldChange('content', event.target.value)}
            rows={isCreate ? 1 : 3}
            className={`w-full rounded-lg border px-4 py-2 ${styles.bgInput} ${styles.borderInput} ${styles.textPrimary} ${styles.focusRing} transition-all duration-200 ${isCreate ? 'overflow-hidden' : 'resize-none'}`}
            placeholder="请输入创作内容描述"
            style={{
              minHeight: '100px',
              maxHeight: '300px',
              fontSize: isCreate ? '18px' : '16px',
              lineHeight: '1.6',
            }}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-status`} className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>状态</label>
          <select
            id={`${idPrefix}-status`}
            name="status"
            value={formData.status}
            onChange={(event) => onFieldChange('status', event.target.value)}
            className={`w-full rounded-lg border px-4 py-2 ${styles.bgInput} ${styles.borderInput} ${styles.textPrimary} ${styles.focusRing}`}
          >
            <option value="draft">草稿</option>
            <option value="review">审核中</option>
            <option value="approved">已通过</option>
            <option value="rejected">已驳回</option>
          </select>
        </div>
      </div>
    </BaseModal>
  );
}
