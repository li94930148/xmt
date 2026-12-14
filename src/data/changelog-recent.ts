import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.273',
    date: '2026-12-14',
    title: '人员权限与内容制作流程整合更新',
    impactScope: ['人员管理', '权限管理', '创作与制作', '短剧分镜'],
    changes: [
      { type: 'fix', description: '成员资料修改只提交真实变化字段，保留附加角色；权限调整在旧库重启后保持。' },
      { type: 'fix', description: '关联选题读取异常不再阻断创作正文和历史；成片详情区分不存在、无权和临时故障。' },
      { type: 'improvement', description: '权限刷新和导航按当前授权同步；制作台跨页搜索与统计按可见范围汇总。' },
      { type: 'improvement', description: '短剧项目和分集支持单集分镜、镜头分派/批注/冲突保护及 CSV 导出。' },
      { type: 'improvement', description: '角色列表分别显示按主角色确定的查看和编辑范围；操作权限与记录范围仍由服务端分别裁决。' },
    ],
  },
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
];
