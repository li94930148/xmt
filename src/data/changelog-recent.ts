import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.269',
    date: '2026-12-04',
    title: '角色恢复状态不会跨账号混用',
    impactScope: ['角色管理', '安全恢复', '账号隔离'],
    changes: [
      { type: 'improvement', description: '切换账号后，只显示当前账号待核实的角色操作。' },
      { type: 'fix', description: '旧账号迟到的核实结果不会改变新账号的恢复状态。' },
      { type: 'fix', description: '加强页面导航、内容展示与协作交流的安全保护。' },
    ],
  },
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
];
