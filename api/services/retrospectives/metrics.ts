import type { User } from '../../types/index.js';
import { beijingNow, queryOne, runInTransaction } from '../../database/utils.js';
import { getPublishingMetricFacts, PUBLISHING_METRIC_FIELDS, sumPublishingMetricFacts } from '../publishingMetrics.js';
import type { GenerateSnapshotInput } from '../../types/retrospectives.js';
import { RetrospectiveServiceError, assertAuthenticated, stringifyJson, getRetrospectiveRow, userCanEdit, parseId, recordAudit, type RetrospectiveRow } from './common.js';
import { getRetrospectiveDetail } from './read.js';

export async function countOne(sql: string, params: unknown[]) {
  const row = await queryOne<{ count: number }>(sql, params);
  return Number(row?.count || 0);
}

async function buildMetricSnapshots(retro: RetrospectiveRow) {
  const start = String(retro.period_start);
  const end = String(retro.period_end);
  const sourceBase = { periodStart: start, periodEnd: end, capturedAt: beijingNow() };
  const publishingFacts = await getPublishingMetricFacts({ startDate: start, endDate: end, publishedOnly: true });
  const publishingTotals = sumPublishingMetricFacts(publishingFacts);
  const publishingMetricSourceCounts = Object.fromEntries(PUBLISHING_METRIC_FIELDS.map((field) => [
    field,
    publishingFacts.reduce<Record<string, number>>((counts, fact) => {
      const source = fact[`${field}_source`];
      counts[source] = (counts[source] || 0) + 1;
      return counts;
    }, {}),
  ]));
  const metrics = [
    {
      metricKey: 'topics_count',
      metricName: '选题数量',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM topics WHERE date(created_at) BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'topics', field: 'created_at' },
    },
    {
      metricKey: 'production_count',
      metricName: '创作数量',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM production WHERE date(created_at) BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'production', field: 'created_at' },
    },
    {
      metricKey: 'publishing_count',
      metricName: '发布数量',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM publishing WHERE date(created_at) BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'publishing', field: 'created_at' },
    },
    ...([
      { field: 'views', metricKey: 'published_views', metricName: '发布播放量', value: publishingTotals.total_views },
      { field: 'likes', metricKey: 'published_likes', metricName: '发布点赞量', value: publishingTotals.total_likes },
      { field: 'shares', metricKey: 'published_shares', metricName: '发布分享量', value: publishingTotals.total_shares },
      { field: 'comments', metricKey: 'published_comments', metricName: '发布评论量', value: publishingTotals.total_comments },
    ] as const).map((item) => ({
      metricKey: item.metricKey,
      metricName: item.metricName,
      valueNum: item.value,
      source: {
        ...sourceBase,
        table: 'publishing_metric_facts',
        field: item.field,
        publicationCount: publishingFacts.length,
        metricSources: publishingMetricSourceCounts[item.field],
      },
    })),
    {
      metricKey: 'daily_reports_submitted_count',
      metricName: '日报提交数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM daily_reports WHERE submitted_at IS NOT NULL AND report_date BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'daily_reports', field: 'report_date' },
    },
    {
      metricKey: 'daily_reports_reviewed_count',
      metricName: '日报审核数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM daily_reports WHERE reviewed_at IS NOT NULL AND report_date BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'daily_reports', field: 'report_date' },
    },
    {
      metricKey: 'daily_reports_rejected_count',
      metricName: '日报退回数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM daily_reports WHERE status = 'rejected' AND report_date BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'daily_reports', status: 'rejected' },
    },
    {
      metricKey: 'daily_reports_risk_count',
      metricName: '日报风险数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM daily_reports WHERE risk_level IN ('warning', 'blocked', 'high') AND report_date BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'daily_reports', field: 'risk_level' },
    },
    {
      metricKey: 'daily_report_risk_section_nonempty',
      metricName: '日报风险分段数',
      valueNum: await countOne(
        `SELECT COUNT(*) AS count
         FROM daily_report_items i
         JOIN daily_reports r ON r.id = i.report_id
         WHERE i.section_key = 'risk' AND TRIM(COALESCE(i.content_md, '')) != '' AND r.report_date BETWEEN ? AND ?`,
        [start, end],
      ),
      source: { ...sourceBase, table: 'daily_report_items', sectionKey: 'risk' },
    },
    {
      metricKey: 'daily_report_tomorrow_section_nonempty',
      metricName: '日报明日计划分段数',
      valueNum: await countOne(
        `SELECT COUNT(*) AS count
         FROM daily_report_items i
         JOIN daily_reports r ON r.id = i.report_id
         WHERE i.section_key = 'tomorrow' AND TRIM(COALESCE(i.content_md, '')) != '' AND r.report_date BETWEEN ? AND ?`,
        [start, end],
      ),
      source: { ...sourceBase, table: 'daily_report_items', sectionKey: 'tomorrow' },
    },
    {
      metricKey: 'retro_actions_count',
      metricName: '复盘行动项数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM retro_actions WHERE date(created_at) BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'retro_actions', field: 'created_at' },
    },
    {
      metricKey: 'retro_actions_done_count',
      metricName: '已完成行动项数',
      valueNum: await countOne(`SELECT COUNT(*) AS count FROM retro_actions WHERE status = 'done' AND date(updated_at) BETWEEN ? AND ?`, [start, end]),
      source: { ...sourceBase, table: 'retro_actions', status: 'done' },
    },
  ];

  return metrics;
}

export async function generateRetrospectiveSnapshot(user: User | undefined, retroIdValue: number, input: GenerateSnapshotInput) {
  assertAuthenticated(user);
  const retroId = parseId(retroIdValue);
  const row = await getRetrospectiveRow(retroId);
  if (!row) {
    throw new RetrospectiveServiceError(404, 'RETRO_NOT_FOUND', '复盘不存在或不可访问');
  }
  if (!await userCanEdit(user, row)) {
    throw new RetrospectiveServiceError(403, 'FORBIDDEN', '当前账号不能生成指标快照');
  }
  if (input.mode && input.mode !== 'replace') {
    throw new RetrospectiveServiceError(400, 'INVALID_MODE', '只支持刷新指标快照');
  }

  const capturedAt = beijingNow();
  const snapshots = await buildMetricSnapshots(row);
  await runInTransaction(async (tx) => {
    const current = await tx.queryOne<{ status: string; version: number }>(
      'SELECT status,version FROM retrospectives WHERE id = ?',
      [retroId],
    );
    if (!current
      || String(current.status) !== 'draft'
      || Number(current.version || 1) !== Number(row.version || 1)) {
      throw new RetrospectiveServiceError(409, 'RETRO_CHANGED', '复盘状态已变化，请刷新后重试');
    }

    await tx.execute(`DELETE FROM retro_metric_snapshots WHERE retro_id = ?`, [retroId]);
    for (const metric of snapshots) {
      await tx.execute(
        `INSERT INTO retro_metric_snapshots
           (retro_id, metric_key, metric_name, value_num, value_text, compare_value_num, dimension_json, source_ref_json, captured_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          retroId,
          metric.metricKey,
          metric.metricName,
          metric.valueNum,
          null,
          null,
          stringifyJson({ scopeType: row.scope_type, scopeId: row.scope_id }),
          stringifyJson(metric.source),
          capturedAt,
          beijingNow(),
        ],
      );
    }
    await recordAudit(tx, retroId, user.id, 'snapshot_replace', String(row.status), String(row.status), `metrics=${snapshots.length}`);
  });
  return getRetrospectiveDetail(user, retroId);
}
