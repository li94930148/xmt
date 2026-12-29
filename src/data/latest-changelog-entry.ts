import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.283',
  date: '2026-12-29',
  title: '日历排期与账号隔离修复',
  impactScope: ['排期日历', '关联选题'],
  changes: [
    { type: 'fix', description: '选题截止事项只显示一次，排期统计仅涵盖选中月份。' },
    { type: 'fix', description: '日期按北京时间筛选与显示，跨月和跨日保持一致。' },
    { type: 'improvement', description: '关联选题读取失败时仍可查看日历，并可单独重试名单。' },
    { type: 'fix', description: '切换账号后清空旧账号的排期表单，迟到结果不影响当前填写。' },
    { type: 'fix', description: '回到原账号时核实原创建结果，避免重复创建事件。' },
  ],
};
