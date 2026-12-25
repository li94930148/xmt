import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.275',
    date: '2026-12-25',
    title: '创作历史只读重试改进',
    impactScope: ['创作管理'],
    changes: [{ type: 'fix', description: '本机草稿待处理时仍可重新读取版本历史，草稿保持不变。' }],
  },
  {
    version: '10.1.274',
    date: '2026-12-25',
    title: '创作入口与版本历史读取修复',
    impactScope: ['创作管理', '选题', '看板'],
    changes: [
      { type: 'fix', description: '看板和选题入口按关联创作记录打开详情，缺少关联记录时保留选题入口。' },
      { type: 'fix', description: '版本历史暂时无法读取时仍可查看当前正文，并可重新读取历史。' },
      { type: 'fix', description: '无效的创作链接提示返回创作管理，避免反复请求。' },
      { type: 'fix', description: '加强富文本内容的安全保护。' },
    ],
  },

];
