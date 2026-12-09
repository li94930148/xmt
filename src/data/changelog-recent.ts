import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.271',
    date: '2026-12-09',
    title: '用户资料编辑保留状态与附加角色',
    impactScope: ['用户管理', '角色保留', '会话安全', '异常重试'],
    changes: [
      { type: 'fix', description: '列表与详情统一启用状态类型；编辑只提交实际变更，避免资料更新误改账号状态。' },
      { type: 'fix', description: '修改主角色时保留其他角色；只有真实身份变化才撤销会话。' },
      { type: 'improvement', description: '保存结果不明时沿用原请求编号安全重试。' },
    ],
  },
  {
    version: '10.1.270',
    date: '2026-12-08',
    title: '审核负责人名单按选题权限读取',
    impactScope: ['选题审核', '负责人目录', '权限对齐'],
    changes: [
      { type: 'fix', description: '审核弹窗会按当前选题显示负责人名单，通用编辑角色也能正常选择负责人。' },
      { type: 'fix', description: '候选人仅显示启用且非管理员账号，现有审核和编辑范围保持不变。' },
      { type: 'improvement', description: '重新加载负责人名单时会获取最新结果。' },
    ],
  },
];
