import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.274',
  date: '2026-12-25',
  title: '短剧流程回归与内容安全检查完善',
  impactScope: ['短剧项目', '分镜', '持续验证', '内容安全'],
  changes: [
    { type: 'improvement', description: '短剧项目和分镜操作增加自动检查，覆盖分集信息、项目成员范围、镜头编号、并发修改和清单导出。' },
    { type: 'fix', description: '更新内容清洗及相关依赖，修复生产依赖审计报告的安全问题。' },
  ],
};
