import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.278',
  date: '2026-12-25',
  title: '短剧分镜与操作提醒优化',
  impactScope: ['短剧分镜', '登录', '操作提醒'],
  changes: [
    { type: 'fix', description: '筛选后仍可切换本集其他场次，新增场次默认编号按整集计算。' },
    { type: 'improvement', description: '登录失败在表单内提示，操作提醒区分类型，错误保留至关闭。' },
  ],
};
