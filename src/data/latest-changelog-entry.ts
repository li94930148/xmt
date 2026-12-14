import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.273',
  date: '2026-12-14',
  title: '角色操作权限与内容范围分开显示',
  impactScope: ['角色管理', '内容权限范围'],
  changes: [
    { type: 'improvement', description: '角色列表分别显示查看和编辑能访问的内容记录范围，便于区分操作权限与记录范围。' },
    { type: 'improvement', description: '角色管理说明记录范围按账号主角色确定；附加角色权限不会扩大内容范围，实际操作仍由服务端逐条核验。' },
  ],
};
