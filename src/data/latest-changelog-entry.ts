import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.280',
  date: '2026-12-26',
  title: '网页端维护范围调整',
  impactScope: ['网页端', '项目维护'],
  changes: [
    { type: 'improvement', description: '停止维护桌面采集客户端和安卓应用，继续支持桌面及手机浏览器办公。' },
    { type: 'improvement', description: '抖音驾驶舱移除客户端绑定入口，已有作品、趋势和报表继续可用。' },
  ],
};
