import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.277',
  date: '2026-12-25',
  title: '短剧分镜调序与草稿保留',
  impactScope: ['短剧分镜'],
  changes: [
    { type: 'improvement', description: '导演可调整场次内已有镜头的顺序，镜头链接和批注保持关联。' },
    { type: 'fix', description: '筛选或刷新分镜表时保留未保存修改，遇到版本冲突可选择处理方式。' },
  ],
};
