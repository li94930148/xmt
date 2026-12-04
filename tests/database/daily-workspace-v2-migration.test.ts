import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Client, InStatement } from '@libsql/client';
import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MigrationExecutor } from '../../api/database/migrations/types.js';
import { dailyWorkspaceV2Migration } from '../../api/database/migrations/006_daily_workspace_v2.js';

describe('daily workspace schema migration', () => {
  let directory: string;
  let client: Client;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-daily-workspace-v2-'));
    client = createClient({ url: `file:${path.join(directory, 'legacy.db')}` });
  });

  afterEach(async () => {
    await client.close();
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });

  it('adds only missing template columns, preserves rows and is repeatable', async () => {
    await createLegacyWorkspaceTables(client);
    await client.execute("INSERT INTO daily_report_templates(id,name,sections_json) VALUES(4,'legacy','[]')");

    await dailyWorkspaceV2Migration.up(client);
    const migratedRow = await client.execute(
      'SELECT id,name,sort_order,user_id FROM daily_report_templates WHERE id=4',
    );
    expect(migratedRow.rows[0]).toMatchObject({ id: 4, name: 'legacy', sort_order: 0, user_id: null });
    const columnsAfterFirstRun = (await client.execute('PRAGMA table_info(daily_report_templates)'))
      .rows.map((column) => String(column.name));

    await dailyWorkspaceV2Migration.up(client);
    const columnsAfterSecondRun = (await client.execute('PRAGMA table_info(daily_report_templates)'))
      .rows.map((column) => String(column.name));
    expect(columnsAfterSecondRun).toEqual(columnsAfterFirstRun);
  });

  it('surfaces ALTER failures instead of treating them as already-applied columns', async () => {
    await createLegacyWorkspaceTables(client);
    const expectedError = new Error('simulated daily template schema failure');
    const failingExecutor: MigrationExecutor = {
      execute(statement: InStatement) {
        const sql = typeof statement === 'string' ? statement : statement.sql;
        if (sql.startsWith('ALTER TABLE daily_report_templates ADD COLUMN')) {
          return Promise.reject(expectedError);
        }
        return client.execute(statement);
      },
    };

    await expect(dailyWorkspaceV2Migration.up(failingExecutor)).rejects.toBe(expectedError);
  });
});

async function createLegacyWorkspaceTables(client: Client) {
  await client.execute(`CREATE TABLE daily_report_templates (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    sections_json TEXT NOT NULL
  )`);
  await client.execute('CREATE TABLE daily_reports (id INTEGER PRIMARY KEY, user_id INTEGER, report_date TEXT, status TEXT)');
}
