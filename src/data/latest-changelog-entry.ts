import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.269',
  date: '2026-12-04',
  title: '角色恢复状态不会跨账号混用',
  impactScope: ['角色管理', '安全恢复', '账号隔离'],
  changes: [
    { type: 'improvement', description: '切换账号后，只显示当前账号待核实的角色操作。' },
    { type: 'fix', description: '旧账号迟到的核实结果不会改变新账号的恢复状态。' },
    { type: 'fix', description: '加强页面导航、内容展示与协作交流的安全保护。' },
  ],
};
