import type { DatabaseMigration } from './types';

export const dailyLightweightRefactorMigration: DatabaseMigration = {
  version: '007',
  name: 'daily_lightweight_refactor',
  checksum: '007-daily-lightweight-refactor-v1',
  async up(executor) {
    const columnAdditions = [
      { table: 'monthly_summaries', column: 'work_summary_md', statement: `ALTER TABLE monthly_summaries ADD COLUMN work_summary_md TEXT NOT NULL DEFAULT ''` },
      { table: 'monthly_summaries', column: 'key_projects_md', statement: `ALTER TABLE monthly_summaries ADD COLUMN key_projects_md TEXT NOT NULL DEFAULT ''` },
      { table: 'monthly_summaries', column: 'issues_plan_md', statement: `ALTER TABLE monthly_summaries ADD COLUMN issues_plan_md TEXT NOT NULL DEFAULT ''` },
      { table: 'yearly_summaries', column: 'annual_summary_md', statement: `ALTER TABLE yearly_summaries ADD COLUMN annual_summary_md TEXT NOT NULL DEFAULT ''` },
      { table: 'yearly_summaries', column: 'achievements_md', statement: `ALTER TABLE yearly_summaries ADD COLUMN achievements_md TEXT NOT NULL DEFAULT ''` },
      { table: 'yearly_summaries', column: 'shortcomings_md', statement: `ALTER TABLE yearly_summaries ADD COLUMN shortcomings_md TEXT NOT NULL DEFAULT ''` },
      { table: 'yearly_summaries', column: 'next_year_plan_md', statement: `ALTER TABLE yearly_summaries ADD COLUMN next_year_plan_md TEXT NOT NULL DEFAULT ''` },
    ] as const;

    for (const addition of columnAdditions) {
      const columns = await executor.execute(`PRAGMA table_info(${addition.table})`);
      const exists = columns.rows.some((row) => String(row.name).toLowerCase() === addition.column);
      if (exists) continue;
      await executor.execute(addition.statement);
    }

    const permissions = [
      ['report:daily:view_team', '查看团队日报'],
      ['report:daily:archive', '查看日报归档'],
    ] as const;
    for (const [code, name] of permissions) {
      await executor.execute({
        sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, 'report')`,
        args: [code, name],
      });
    }

    await executor.execute(`
      INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id
      FROM roles r CROSS JOIN permissions p
      WHERE r.code IN ('member', 'editor') AND p.code = 'report:daily:view_team'
    `);
  },
};
