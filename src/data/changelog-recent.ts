import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.271',
    date: '2026-12-09',
    title: '成员编辑只提交实际变化内容',
    impactScope: ['人员管理', '多角色成员', '权限管理', '安全重试'],
    changes: [
      { type: 'fix', description: '旧版本保存的成员启用状态 0/1 会正常显示；保存时仍需明确选择启用或停用。' },
      { type: 'fix', description: '普通资料修改保留成员已有的附加角色和登录会话，显式角色变更仍沿用原有替换规则。' },
      { type: 'fix', description: '管理员调整的角色权限和名称会在服务重启后保留；新安装仍按默认权限初始化。' },
      { type: 'improvement', description: '若保存结果暂时无法确认，稍后重试会继续处理同一项修改；密码不会保存在浏览器。' },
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
