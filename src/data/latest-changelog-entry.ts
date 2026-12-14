import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.274',
  date: '2026-12-14',
  title: '短剧流程回归检查完善',
  impactScope: ['短剧项目', '分镜', '持续验证'],
  changes: [
    { type: 'improvement', description: '短剧项目和分镜操作增加自动检查，覆盖分集信息、项目成员范围、镜头编号、并发修改和清单导出。' },
  ],
};
