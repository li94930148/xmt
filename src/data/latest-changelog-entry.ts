import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.275',
  date: '2026-12-25',
  title: '创作历史只读重试改进',
  impactScope: ['创作管理'],
  changes: [
    { type: 'fix', description: '本机草稿待处理时仍可重新读取版本历史，草稿保持不变。' },
  ],
};
