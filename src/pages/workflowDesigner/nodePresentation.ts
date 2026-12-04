import { buildWorkflowRuntimeContext, getExplainability, runTransitionCheck } from '@shared/workflow/workflow_runtime';
import {
  getWorkflowRiskLabel,
  getWorkflowRuleLabel,
  localizeWorkflowMessage,
  mapDecisionToUI,
  mapExplainToUI,
} from '../../components/workflow/WorkflowUIBridge';
import type { WorkflowNode, WorkflowShadowLog } from './useWorkflowTemplateData';

export const WORKFLOW_NODE_STATUS_OPTIONS = [
  { value: 'pending', label: '待审核' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: 'production', label: '创作中' },
  { value: 'shooting', label: '拍摄中' },
  { value: 'publishing', label: '发布中' },
  { value: 'completed', label: '已完成' },
];

export const WORKFLOW_NODE_APPROVER_TYPES = [
  { value: 'role', label: '角色' },
  { value: 'user', label: '指定用户' },
  { value: 'creator', label: '创建者' },
];

export function getWorkflowNodeStatusLabel(value: string) {
  return WORKFLOW_NODE_STATUS_OPTIONS.find((status) => status.value === value)?.label || value;
}

export function evaluateWorkflowNode(node: WorkflowNode, logs: WorkflowShadowLog[]) {
  const runtimeContext = buildWorkflowRuntimeContext({
    from: node.status_from,
    to: node.status_to,
    node,
    logs,
    source: 'designer',
  });
  const policyResult = runTransitionCheck({
    from: node.status_from,
    to: node.status_to,
    node,
    logs,
    source: 'designer',
  });
  const explainability = getExplainability({
    from: node.status_from,
    to: node.status_to,
    node,
    logs,
    source: 'designer',
  });
  const explainUI = mapExplainToUI(explainability.explain);
  const uiState = mapDecisionToUI(policyResult);

  return {
    runtimeContext,
    policyResult,
    explainability,
    explainUI,
    uiState,
    runtimeUIState: mapDecisionToUI(runtimeContext),
    riskLabel: getWorkflowRiskLabel(uiState.risk),
    blockedReasonLabel: localizeWorkflowMessage(explainability.blockExplain.blockedReason),
    shadowSummary: [
      explainUI.tooltip,
      `历史参考记录：${runtimeContext.shadowCount || 0} 条`,
      `风险提示：${getWorkflowRiskLabel(policyResult.risk)}`,
      `需处理原因：${localizeWorkflowMessage(explainability.blockExplain.blockedReason)}`,
      `规则类别：${getWorkflowRuleLabel(explainability.blockExplain.failedRule)}`,
      `处理建议：${localizeWorkflowMessage(explainability.blockExplain.suggestion)}`,
      '历史提示仅供参考；流程变更由你确认并保存。',
    ].join('\n'),
  };
}

export type WorkflowNodeEvaluation = ReturnType<typeof evaluateWorkflowNode>;

export function findFirstInvalidWorkflowNode(nodes: WorkflowNode[], logs: WorkflowShadowLog[]) {
  for (let index = 0; index < nodes.length; index += 1) {
    const evaluation = evaluateWorkflowNode(nodes[index], logs);
    if (evaluation.policyResult && !evaluation.policyResult.allowed) {
      return {
        index,
        reason: `节点 ${index + 1}：${localizeWorkflowMessage(evaluation.explainability.blockExplain.blockedReason)}`,
      };
    }
  }

  return null;
}

export function getWorkflowNodeCardClass(
  evaluation: WorkflowNodeEvaluation,
  styles: { bgTertiary: string; border: string },
) {
  if (!evaluation.policyResult.allowed || evaluation.runtimeUIState.status === 'blocked') {
    return 'border-studio-coral/60 bg-studio-coral/5';
  }
  if (evaluation.runtimeUIState.status === 'warning') {
    return 'border-studio-amber/60 bg-studio-amber/5';
  }
  return `${styles.bgTertiary} ${styles.border}`;
}

export function getWorkflowNodeRiskBadgeClass(level: string) {
  if (level === 'high') return 'bg-studio-coral/15 text-studio-coral-contrast border-studio-coral/30';
  if (level === 'medium') return 'bg-studio-amber/15 text-studio-amber-contrast border-studio-amber/30';
  return 'bg-studio-success/15 text-studio-success-contrast border-studio-success/30';
}
