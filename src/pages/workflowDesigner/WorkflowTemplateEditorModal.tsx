import type { ReactNode } from 'react';
import { FormModal } from '../../components/common';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import type { WorkflowTemplateCreatePayload } from '../workflowTemplateCreateRecovery';
import WorkflowTemplateNodeEditor from './WorkflowTemplateNodeEditor';
import type { WorkflowNode, WorkflowShadowLog } from './useWorkflowTemplateData';

type Props = {
  open: boolean;
  loading: boolean;
  locked: boolean;
  isEditing: boolean;
  formData: WorkflowTemplateCreatePayload;
  shadowLogs: WorkflowShadowLog[];
  footer?: ReactNode;
  onCancel: () => void;
  onSubmit: () => void | Promise<void>;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onAddNode: () => void;
  onUpdateNode: (index: number, field: keyof WorkflowNode, value: unknown) => void;
  onRemoveNode: (index: number) => void;
};

export default function WorkflowTemplateEditorModal({
  open,
  loading,
  locked,
  isEditing,
  formData,
  shadowLogs,
  footer,
  onCancel,
  onSubmit,
  onNameChange,
  onDescriptionChange,
  onAddNode,
  onUpdateNode,
  onRemoveNode,
}: Props) {
  const styles = useThemeStyles();

  return (
    <FormModal
      open={open}
      loading={loading}
      locked={locked}
      onCancel={onCancel}
      onSubmit={onSubmit}
      title={isEditing ? '编辑审批流' : '新建审批流'}
      submitText={isEditing ? '保存' : '创建'}
      cancelText="取消"
      size="xl"
      footer={footer}
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="workflow-template-name" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>模板名称</label>
            <input
              id="workflow-template-name"
              type="text"
              value={formData.name}
              onChange={(event) => onNameChange(event.target.value)}
              className={`w-full rounded-xl px-4 py-2 ${styles.input}`}
              placeholder="例如：标准选题流程"
            />
          </div>
          <div>
            <label htmlFor="workflow-template-description" className={`mb-2 block text-sm font-medium ${styles.textSecondary}`}>描述</label>
            <input
              id="workflow-template-description"
              type="text"
              value={formData.description}
              onChange={(event) => onDescriptionChange(event.target.value)}
              className={`w-full rounded-xl px-4 py-2 ${styles.input}`}
              placeholder="流程描述"
            />
          </div>
        </div>

        <WorkflowTemplateNodeEditor
          nodes={formData.nodes}
          shadowLogs={shadowLogs}
          onAddNode={onAddNode}
          onUpdateNode={onUpdateNode}
          onRemoveNode={onRemoveNode}
        />
      </div>
    </FormModal>
  );
}
