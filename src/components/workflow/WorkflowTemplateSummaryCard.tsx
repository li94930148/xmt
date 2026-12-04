import { ArrowRight, Edit2, Trash2 } from 'lucide-react';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import XMTCard from '../../design-system/components/XMTCard';
import { ReactBitsMetricSlot } from '../../features/reactbits-appearance/slots/ReactBitsMetricSlot';
import { ReactBitsCardSlot } from '../../features/reactbits-appearance/ReactBitsCardSlot';

type WorkflowTemplateSummary = {
  name: string;
  description: string;
  is_default: boolean;
  node_count: number;
  topic_count: number;
};

type WorkflowTemplateSummaryCardProps = {
  template: WorkflowTemplateSummary;
  canManage: boolean;
  actionsDisabled: boolean;
  disabledReason: string;
  onEdit: () => void;
  onDelete: () => void;
};

export default function WorkflowTemplateSummaryCard({
  template,
  canManage,
  actionsDisabled,
  disabledReason,
  onEdit,
  onDelete,
}: WorkflowTemplateSummaryCardProps) {
  const styles = useThemeStyles();

  return (
    <ReactBitsCardSlot semantic="workflow-summary" className="w-full !p-0 !border-0 !bg-transparent !shadow-none">
      <XMTCard className={`min-w-0 p-4 ${styles.card}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div
              data-testid={template.is_default ? 'workflow-default-icon' : undefined}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                template.is_default
                  ? 'bg-studio-primary-soft text-studio-primary-contrast'
                  : 'bg-theme-tertiary text-theme-text-secondary'
              }`}
            >
              <ArrowRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`font-medium ${styles.textPrimary}`}>{template.name}</span>
                {template.is_default ? (
                  <span data-testid="workflow-default-badge" className="rounded-full bg-studio-primary-soft px-2 py-0.5 text-xs text-studio-primary-contrast">
                    默认
                  </span>
                ) : null}
              </div>
              <p className={`text-sm ${styles.textMuted}`}>{template.description}</p>
            </div>
          </div>
          <div className="flex basis-full flex-wrap items-center justify-end gap-3 sm:basis-auto sm:gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className={styles.textMuted}><ReactBitsMetricSlot value={template.node_count}>{String(template.node_count)}</ReactBitsMetricSlot> 个节点</span>
              <span className={styles.textMuted}><ReactBitsMetricSlot value={template.topic_count}>{String(template.topic_count)}</ReactBitsMetricSlot> 个选题使用</span>
            </div>
            {canManage ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={actionsDisabled}
                  onClick={onEdit}
                  className={`xmt-btn inline-flex h-10 w-10 min-w-10 shrink-0 !p-0 rounded-lg ${styles.hoverBg} ${styles.textMuted}`}
                  title={actionsDisabled ? disabledReason : '编辑'}
                  aria-label={actionsDisabled
                    ? `编辑审批流 ${template.name}，${disabledReason}`
                    : `编辑审批流 ${template.name}`}
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                {!template.is_default ? (
                  <button
                    type="button"
                    disabled={actionsDisabled}
                    onClick={onDelete}
                    className="xmt-btn inline-flex h-10 w-10 min-w-10 shrink-0 !p-0 rounded-lg text-studio-coral-contrast hover:bg-studio-coral/10"
                    title={actionsDisabled ? disabledReason : '删除'}
                    aria-label={actionsDisabled
                      ? `删除审批流 ${template.name}，${disabledReason}`
                      : `删除审批流 ${template.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </XMTCard>
    </ReactBitsCardSlot>
  );
}
