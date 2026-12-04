import type { User } from '../../types/index.js';
import type { RetroActionStatus, RetrospectiveStatus, RetroTemplateCategory } from '../../types/retrospectives.js';
import { RETRO_STATUS_LABELS, ACTION_STATUS_LABELS, RETRO_CATEGORY_LABELS, METRIC_LABELS } from './common.js';
import { getRetrospectiveDetail } from './read.js';
import type { RetrospectiveDetail } from './read.js';

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function markdownValue(value: unknown) {
  const text = String(value ?? '').trim();
  return text || '-';
}

function buildRetrospectiveMarkdown(detail: RetrospectiveDetail) {
  const { retrospective, template, snapshots, actions } = detail;
  const lines: string[] = [
    `# ${retrospective.title}`,
    '',
    `- 类型：${RETRO_CATEGORY_LABELS[retrospective.templateCategory as RetroTemplateCategory] || '自定义'}`,
    `- 模板：${template?.name || retrospective.templateName || '-'}`,
    `- 周期：${retrospective.periodStart} 至 ${retrospective.periodEnd}`,
    `- 状态：${RETRO_STATUS_LABELS[retrospective.status as RetrospectiveStatus] || '未知状态'}`,
    `- 负责人：${retrospective.ownerName || '-'}`,
    `- 创建人：${retrospective.creatorName || '-'}`,
    `- 发布时间：${retrospective.publishedAt || '-'}`,
    `- 归档时间：${retrospective.archivedAt || '-'}`,
    '',
    '## 复盘结论',
    '',
    markdownValue(retrospective.summaryMd),
    '',
    '## 指标快照',
    '',
  ];

  if (snapshots.length === 0) {
    lines.push('- 暂无指标快照');
  } else {
    for (const snapshot of snapshots) {
      lines.push(`- ${METRIC_LABELS[snapshot.metricKey] || snapshot.metricName || '指标'}：${snapshot.valueNum ?? snapshot.valueText ?? '-'}`);
    }
  }

  lines.push('', '## 行动项', '');
  if (actions.length === 0) {
    lines.push('- 暂无行动项');
  } else {
    for (const action of actions) {
      lines.push(
        `### ${action.title}`,
        '',
        `- 负责人：${action.ownerName || '-'}`,
        `- 截止日期：${action.dueDate || '-'}`,
        `- 状态：${ACTION_STATUS_LABELS[action.status as RetroActionStatus] || '未知状态'}`,
        `- 关闭时间：${action.closedAt || '-'}`,
        '',
        markdownValue(action.descriptionMd),
        '',
        `结果：${markdownValue(action.resultMd)}`,
        '',
      );
    }
  }

  return lines.join('\n');
}

function buildRetrospectiveHtml(detail: RetrospectiveDetail) {
  const markdown = buildRetrospectiveMarkdown(detail);
  const blocks = markdown
    .split('\n')
    .map((line) => {
      if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`;
      if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`;
      if (line.startsWith('### ')) return `<h3>${escapeHtml(line.slice(4))}</h3>`;
      if (line.startsWith('- ')) return `<p class="list">${escapeHtml(line)}</p>`;
      if (!line.trim()) return '';
      return `<p>${escapeHtml(line)}</p>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(detail.retrospective.title)} - 复盘导出</title>
  <style>
    body { margin: 40px; color: #111827; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.7; }
    h1 { font-size: 28px; margin-bottom: 16px; }
    h2 { margin-top: 32px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
    h3 { margin-top: 24px; }
    p { white-space: pre-wrap; }
    .list { margin: 4px 0; color: #374151; }
    @media print { body { margin: 18mm; } }
  </style>
</head>
<body>
${blocks}
</body>
</html>`;
}

export async function exportRetrospective(user: User | undefined, retroIdValue: number, typeValue?: string) {
  const type = typeValue === 'html' ? 'html' : 'markdown';
  const detail = await getRetrospectiveDetail(user, retroIdValue);
  const safeTitle = detail.retrospective.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '复盘';
  const content = type === 'html' ? buildRetrospectiveHtml(detail) : buildRetrospectiveMarkdown(detail);

  return {
    filename: `${safeTitle}.${type === 'html' ? 'html' : 'md'}`,
    contentType: type === 'html' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8',
    content,
  };
}
