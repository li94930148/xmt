import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.278',
    date: '2026-12-25',
    title: '短剧分镜与操作提醒优化',
    impactScope: ['短剧分镜', '登录', '操作提醒'],
    changes: [
      { type: 'fix', description: '筛选后仍可切换本集其他场次，新增场次默认编号按整集计算。' },
      { type: 'improvement', description: '登录失败在表单内提示，操作提醒区分类型，错误保留至关闭。' },
    ],
  },
  {
    version: '10.1.277',
    date: '2026-12-25',
    title: '短剧分镜调序与草稿保留',
    impactScope: ['短剧分镜'],
    changes: [
      { type: 'improvement', description: '导演可调整场次内已有镜头的顺序，镜头链接和批注保持关联。' },
      { type: 'fix', description: '筛选或刷新分镜表时保留未保存修改，遇到版本冲突可选择处理方式。' },
    ],
  },
];
