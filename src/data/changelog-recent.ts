import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.270',
    date: '2026-12-08',
    title: '审核负责人名单按选题权限读取',
    impactScope: ['选题审核', '负责人目录', '权限对齐'],
    changes: [
      { type: 'fix', description: '审核弹窗会按当前选题显示负责人名单，通用编辑角色也能正常选择负责人。' },
      { type: 'fix', description: '候选人仅显示启用且非管理员账号，现有审核和编辑范围保持不变。' },
      { type: 'improvement', description: '重新加载负责人名单时会获取最新结果。' },
    ],
  },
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
];
