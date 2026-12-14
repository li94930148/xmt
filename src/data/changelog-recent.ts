import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.272',
    date: '2026-12-14',
    title: '创作读取和身份恢复更可靠',
    impactScope: ['创作详情', '选题审核', '短剧分镜', '人员管理', '权限同步'],
    changes: [
      { type: 'fix', description: '默认角色授权不会在重启时恢复管理员撤权；升级保留既有授权与角色元数据。' },
      { type: 'fix', description: '关联选题编号缺失或读取失败时，仍能查看创作正文和版本历史。' },
      { type: 'improvement', description: '移动选题审核可选指派负责人；不指派时保留现任负责人，审核面板同步显示当前负责人。' },
      { type: 'improvement', description: '短剧单集分镜支持镜头插入、稳定编号、筛选、分派、批注、状态更新和 CSV 导出。' },
      { type: 'fix', description: '更新请求响应丢失后重试，会补做实际身份权限变更对应的会话清理；资料更新不会误断会话。' },
      { type: 'fix', description: '权限读取失败会显示错误和重试入口，不会误判为账号没有权限。' },
      { type: 'improvement', description: '同一会话共享权限状态，并在角色更新、网络恢复和页面重新聚焦后同步刷新。' },
      { type: 'fix', description: '导航入口按有效权限显示，人员查看权限不再被管理员专属分组隐藏。' },
      { type: 'fix', description: '撤销编辑权限后，已打开的选题页会保留草稿并禁止编辑和保存，同时提示如何保存草稿副本或取消；服务端仍会检查权限。' },
      { type: 'improvement', description: '这项草稿保护已通过管理员和成员双会话的实际页面核验；角色适用范围、重新登录和重启后的核验以及剧组试点仍待完成。' },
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
