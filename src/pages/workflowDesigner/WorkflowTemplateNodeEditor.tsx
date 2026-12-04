import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import ActionButton from '../../components/studio/ActionButton';
import XMTCard from '../../design-system/components/XMTCard';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import {
  evaluateWorkflowNode,
  getWorkflowNodeCardClass,
  getWorkflowNodeRiskBadgeClass,
  getWorkflowNodeStatusLabel,
  WORKFLOW_NODE_APPROVER_TYPES,
  WORKFLOW_NODE_STATUS_OPTIONS,
} from './nodePresentation';
import type { WorkflowNode, WorkflowShadowLog } from './useWorkflowTemplateData';

type Props = {
  nodes: WorkflowNode[];
  shadowLogs: WorkflowShadowLog[];
  onAddNode: () => void;
  onUpdateNode: (index: number, field: keyof WorkflowNode, value: unknown) => void;
  onRemoveNode: (index: number) => void;
};

export default function WorkflowTemplateNodeEditor({ nodes, shadowLogs, onAddNode, onUpdateNode, onRemoveNode }: Props) {
  const styles = useThemeStyles();
  const nodeViews = nodes.map((node, index) => {
    const evaluation = evaluateWorkflowNode(node, shadowLogs);
    return {
      node,
      index,
      evaluation,
      cardClass: getWorkflowNodeCardClass(evaluation, styles),
      riskBadgeClass: getWorkflowNodeRiskBadgeClass(evaluation.uiState.risk),
    };
  });

  return (
    <>
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className={`text-sm font-medium ${styles.textSecondary}`}>审批节点</h3>
          <ActionButton type="button" variant="secondary" onClick={onAddNode} className="rounded-lg px-3">
            <Plus className="w-4 h-4" />
            添加节点
          </ActionButton>
        </div>

        <div className="space-y-3">
          {nodeViews.map(({ node, index, evaluation, cardClass, riskBadgeClass }) => (
            <XMTCard
              key={index}
              className={`rounded-xl border p-4 ${cardClass}`}
              data-policy-reason={evaluation.policyResult?.reason}
              title={evaluation.shadowSummary}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-sm font-medium ${styles.textPrimary}`}>节点 {index + 1}</span>
                  {evaluation.uiState.status === 'normal' && evaluation.policyResult.allowed ? null : (
                    <>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] ${riskBadgeClass}`}>
                        {evaluation.riskLabel}
                      </span>
                      {evaluation.uiState.status === 'warning' ? (
                        <span className={`text-[11px] ${evaluation.uiState.risk === 'high' ? 'text-studio-coral-contrast' : 'text-studio-amber-contrast'}`}>建议复核</span>
                      ) : null}
                      {!evaluation.policyResult.allowed || evaluation.uiState.status === 'blocked' ? (
                        <span className="text-[11px] text-studio-coral-contrast">需处理：{evaluation.blockedReasonLabel}</span>
                      ) : null}
                      {evaluation.runtimeContext.suggestedTransition ? (
                        <ActionButton
                          type="button"
                          variant="ghost"
                          onClick={() => onUpdateNode(index, 'status_to', evaluation.runtimeContext.suggestedTransition!)}
                          className={`rounded-full border px-2 py-1 text-xs ${styles.border} ${styles.hoverBg} text-studio-primary-contrast`}
                          title={evaluation.explainUI.tooltip}
                        >
                          应用建议：{getWorkflowNodeStatusLabel(evaluation.runtimeContext.suggestedTransition)}
                        </ActionButton>
                      ) : null}
                    </>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`删除节点 ${index + 1}`}
                  onClick={() => onRemoveNode(index)}
                  className="xmt-btn inline-flex h-10 w-10 min-w-10 shrink-0 !p-0 rounded-lg text-studio-coral-contrast hover:bg-studio-coral/10"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`workflow-node-${index}-name`} className={`mb-1 block text-xs ${styles.textMuted}`}>节点名称</label>
                  <input
                    id={`workflow-node-${index}-name`}
                    type="text"
                    value={node.name}
                    onChange={(event) => onUpdateNode(index, 'name', event.target.value)}
                    className={`w-full rounded-lg px-3 py-1.5 text-sm ${styles.input}`}
                    placeholder="例如：内容审核"
                  />
                </div>
                <div>
                  <label htmlFor={`workflow-node-${index}-approver-type`} className={`mb-1 block text-xs ${styles.textMuted}`}>审批类型</label>
                  <select
                    id={`workflow-node-${index}-approver-type`}
                    value={node.approver_type}
                    onChange={(event) => onUpdateNode(index, 'approver_type', event.target.value)}
                    className={`w-full rounded-lg px-3 py-1.5 text-sm ${styles.input}`}
                  >
                    {WORKFLOW_NODE_APPROVER_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`workflow-node-${index}-status-from`} className={`mb-1 block text-xs ${styles.textMuted}`}>从状态</label>
                  <select
                    id={`workflow-node-${index}-status-from`}
                    value={node.status_from}
                    onChange={(event) => onUpdateNode(index, 'status_from', event.target.value)}
                    className={`w-full rounded-lg px-3 py-1.5 text-sm ${styles.input}`}
                  >
                    {WORKFLOW_NODE_STATUS_OPTIONS.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`workflow-node-${index}-status-to`} className={`mb-1 block text-xs ${styles.textMuted}`}>到状态</label>
                  <select
                    id={`workflow-node-${index}-status-to`}
                    value={node.status_to}
                    onChange={(event) => onUpdateNode(index, 'status_to', event.target.value)}
                    className={`w-full rounded-lg px-3 py-1.5 text-sm ${styles.input}`}
                  >
                    {WORKFLOW_NODE_STATUS_OPTIONS.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`workflow-node-${index}-approver-value`} className={`mb-1 block text-xs ${styles.textMuted}`}>审批人值</label>
                  <input
                    id={`workflow-node-${index}-approver-value`}
                    type="text"
                    value={node.approver_value}
                    onChange={(event) => onUpdateNode(index, 'approver_value', event.target.value)}
                    className={`w-full rounded-lg px-3 py-1.5 text-sm ${styles.input}`}
                    placeholder="角色码或用户 ID"
                  />
                </div>
                <div className="flex items-center">
                  <label className={`flex items-center gap-2 text-sm ${styles.textPrimary}`}>
                    <input
                      type="checkbox"
                      checked={node.is_required}
                      onChange={(event) => onUpdateNode(index, 'is_required', event.target.checked)}
                      className="rounded border-studio-border-soft"
                    />
                    必须审批
                  </label>
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2 text-xs">
                <span className={`rounded px-2 py-1 ${styles.bgSecondary} ${styles.textPrimary}`}>
                  {getWorkflowNodeStatusLabel(node.status_from)}
                </span>
                <ArrowRight className="w-4 h-4 text-theme-text-muted" />
                <span className={`rounded px-2 py-1 ${styles.bgSecondary} ${styles.textPrimary}`}>
                  {getWorkflowNodeStatusLabel(node.status_to)}
                </span>
              </div>
            </XMTCard>
          ))}

          {nodes.length === 0 ? (
            <div className={`py-8 text-center ${styles.textMuted}`}>暂无审批节点，点击“添加节点”开始设计流程。</div>
          ) : null}
        </div>
      </div>

      {nodes.length > 0 ? (
        <div>
          <h3 className={`mb-3 block text-sm font-medium ${styles.textSecondary}`}>流程预览</h3>
          <div className="flex flex-wrap items-center gap-2">
            {nodes.map((node, index) => (
              <div key={index} className="flex items-center gap-2">
                <XMTCard className={`px-3 py-2 ${styles.bgTertiary} ${styles.border}`}>
                  <p className={`text-xs font-medium ${styles.textPrimary}`}>{node.name || `节点${index + 1}`}</p>
                  <p className={`text-xs ${styles.textMuted}`}>
                    {getWorkflowNodeStatusLabel(node.status_from)} → {getWorkflowNodeStatusLabel(node.status_to)}
                  </p>
                </XMTCard>
                {index < nodes.length - 1 ? <ArrowRight className="w-4 h-4 flex-shrink-0 text-theme-text-muted" /> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
