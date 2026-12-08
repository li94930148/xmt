import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.270',
  date: '2026-12-08',
  title: '审核负责人名单按选题权限读取',
  impactScope: ['选题审核', '负责人目录', '权限对齐'],
  changes: [
    { type: 'fix', description: '审核弹窗会按当前选题显示负责人名单，通用编辑角色也能正常选择负责人。' },
    { type: 'fix', description: '候选人仅显示启用且非管理员账号，现有审核和编辑范围保持不变。' },
    { type: 'improvement', description: '重新加载负责人名单时会获取最新结果。' },
  ],
};
