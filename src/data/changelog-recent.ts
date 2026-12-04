import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.268',
    date: '2026-12-04',
    title: '审批流恢复状态隔离更清楚',
    impactScope: ['审批流设计', '账号切换', '恢复状态'],
    changes: [
      { type: 'improvement', description: '待处理恢复记录与账号切换后的编辑器状态由独立流程管理。' },
      { type: 'fix', description: '保留账号隔离、存储受限时的安全拦截和拒绝标记回退。' },
    ],
  },
  {
    version: '10.1.267',
    date: '2026-12-04',
    title: '审批流操作状态判断更集中',
    impactScope: ['审批流设计', '操作权限', '恢复状态'],
    changes: [
      { type: 'improvement', description: '审批流模板的创建、更新和删除共用清晰的操作门禁规则。' },
      { type: 'fix', description: '保留现有权限、恢复状态检查和重试边界，操作表现不变。' },
    ],
  },
];
