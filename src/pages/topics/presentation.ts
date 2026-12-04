import type { Topic } from '../../types';

export type SortField = 'title' | 'deadline' | 'status' | 'submitted_at';

export type SortDir = 'asc' | 'desc';

export type StudioTone = 'primary' | 'cyan' | 'violet' | 'coral' | 'amber' | 'success' | 'muted';

export const sortFieldLabels: Record<SortField, string> = {
  title: '选题',
  deadline: '截止时间',
  status: '状态',
  submitted_at: '提交时间',
};

export const topicStatusTone: Record<string, StudioTone> = {
  pending: 'amber',
  approved: 'success',
  rejected: 'coral',
  production: 'primary',
  shooting: 'violet',
  publishing: 'cyan',
  completed: 'muted',
};

export const workflowSteps = [
  { status: 'pending', label: '审核' },
  { status: 'approved', label: '通过' },
  { status: 'production', label: '创作' },
  { status: 'shooting', label: '成片' },
  { status: 'publishing', label: '发布' },
  { status: 'completed', label: '完成' },
];

export const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'pending', label: '待审核' },
  { value: 'creation', label: '创作阶段（已通过 + 创作中）' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: 'production', label: '创作中' },
  { value: 'shooting', label: '成片制作' },
  { value: 'publishing', label: '发布中' },
  { value: 'completed', label: '已完成' },
];

export function getWorkflowStages(status: string) {
  const currentIndex = workflowSteps.findIndex((step) => step.status === status);
  const blocked = status === 'rejected';

  return workflowSteps.map((step, index) => ({
    label: step.label,
    state: blocked
      ? index === 0
        ? ('blocked' as const)
        : ('pending' as const)
      : index < currentIndex
        ? ('done' as const)
        : index === currentIndex
          ? ('active' as const)
          : ('pending' as const),
  }));
}

export function getNextAction(topic: Topic) {
  switch (topic.status) {
    case 'pending':
      return { label: '去审核', path: `/topics/${topic.id}`, tone: 'amber' as StudioTone };
    case 'approved':
    case 'production':
      return { label: '进入创作', path: '/production', tone: 'primary' as StudioTone };
    case 'shooting':
      return { label: '成片制作', path: '/shooting', tone: 'violet' as StudioTone };
    case 'publishing':
      return { label: '发布管理', path: '/publishing', tone: 'cyan' as StudioTone };
    case 'completed':
      return { label: '查看详情', path: `/topics/${topic.id}`, tone: 'muted' as StudioTone };
    case 'rejected':
      return { label: '查看原因', path: `/topics/${topic.id}`, tone: 'coral' as StudioTone };
    default:
      return { label: '查看详情', path: `/topics/${topic.id}`, tone: 'muted' as StudioTone };
  }
}
