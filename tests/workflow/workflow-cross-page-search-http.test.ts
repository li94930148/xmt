import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import express from 'express';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('workflow list search covers all pages within the current account scope', async () => {
  await withSanitizedTestEnvironment(async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xmt-workflow-list-search-'));
    process.env.XMT_DB_PATH = path.join(directory, 'search.db');
    process.env.JWT_SECRET = 'isolated-workflow-list-search-test';
    let closeDatabase: (() => Promise<void>) | undefined;
    let server: Server | undefined;
    try {
      const database = await import('../../api/database/db.js');
      closeDatabase = database.closeDatabase;
      const { execute, executeInsert } = await import('../../api/database/utils.js');
      const { signToken } = await import('../../api/utils/jwt.js');
      const { default: router } = await import('../../api/routes/workflow.js');
      await database.initDatabase();
      const user = async (name: string) => executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        [name, 'unused', 'guest', name],
      );
      const owner = await user('search-owner');
      const other = await user('search-other');
      const viewRole = await executeInsert('INSERT INTO roles(code,name,is_system) VALUES(?,?,0)', ['search-production-view', '创作搜索查看']);
      await execute("INSERT INTO role_permissions(role_id,permission_id) SELECT ?,id FROM permissions WHERE code='production:view'", [viewRole]);
      await execute('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)', [owner, viewRole]);
      const topic = async (title: string, creator: number) => executeInsert(
        'INSERT INTO topics(title,creator_id,assignee_id,status) VALUES(?,?,?,?)',
        [title, creator, creator, 'production'],
      );
      const own = await topic('旧集 100%_标记', owner);
      const normal = await topic('普通选题', owner);
      const privateTopic = await topic('私密目标', other);
      const production = async (topicId: number, operator: number, version: string, created: string) => executeInsert(
        'INSERT INTO production(topic_id,operator_id,version,content,status,created_at) VALUES(?,?,?,?,?,?)',
        [topicId, operator, version, '全局正文命中', 'draft', created],
      );
      const publishing = async (topicId: number, operator: number, platform: string, created: string) => executeInsert(
        'INSERT INTO publishing(topic_id,operator_id,platform,status,publish_time,created_at) VALUES(?,?,?,?,?,?)',
        [topicId, operator, platform, 'published', '2026-12-01', created],
      );
      const oldProduction = await production(own, owner, 'v旧版', '2025-01-01');
      const oldPublishing = await publishing(own, owner, '小红书', '2025-01-01');
      for (let i = 0; i < 24; i += 1) {
        await production(normal, owner, `v${i}`, '2026-01-01');
        await publishing(normal, owner, '视频号', '2026-01-01');
      }
      const operatorProduction = await production(privateTopic, owner, 'v参与', '2026-02-01');
      const operatorPublishing = await publishing(privateTopic, owner, '参与平台', '2026-02-01');
      await production(privateTopic, other, 'v私密', '2026-03-01');
      await publishing(privateTopic, other, '私密平台', '2026-03-01');
      const app = express();
      app.use('/api/workflow', router);
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve, reject) => { server!.once('listening', resolve); server!.once('error', reject); });
      const address = server.address();
      assert(address && typeof address !== 'string');
      const base = `http://127.0.0.1:${address.port}/api/workflow`;
      const headers = { authorization: `Bearer ${signToken({ userId: owner })}` };
      const read = async (route: string, params: Record<string, string> = {}) => {
        const response = await fetch(`${base}/${route}?${new URLSearchParams({ page: '1', limit: '10', ...params })}`, { headers });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        return await response.json() as { data: Array<{ id: number }>; pagination: { total: number; page: number }; summary?: { published: number } };
      };
      for (const [route, oldId, participantId] of [
        ['production', oldProduction, operatorProduction], ['publishing', oldPublishing, operatorPublishing],
      ] as const) {
        const first = await read(route, { page: '1', limit: '10' });
        assert(!first.data.some(row => row.id === oldId), 'old record is outside the first page');
        const second = await read(route, { page: '2', limit: '10' });
        assert.equal(first.pagination.total, second.pagination.total, 'pagination does not change total');
        const found = await read(route, { page: '1', limit: '10', list_query: '100%_标记' });
        assert.equal(found.pagination.total, 1, 'SQL wildcard characters are literal');
        assert.deepEqual(found.data.map(row => row.id), [oldId]);
        const participant = await read(route, { list_query: route === 'production' ? 'v参与' : '参与平台' });
        assert.deepEqual(participant.data.map(row => row.id), [participantId]);
        const hidden = await read(route, { list_query: route === 'production' ? 'v私密' : '私密平台' });
        assert.equal(hidden.pagination.total, 0, 'another account’s records do not leak');
        const invalid = await fetch(`${base}/${route}?list_query=${'x'.repeat(201)}`, { headers });
        assert.equal(invalid.status, 400);
        if (route === 'publishing') assert.equal(found.summary?.published, first.summary?.published, 'dashboard totals do not change with search');
      }
      const byVersion = await read('production', { list_query: 'v旧版' });
      assert.deepEqual(byVersion.data.map(row => row.id), [oldProduction]);
      const global = await read('production', { search: '全局正文命中' });
      assert.equal(global.data.length, 8, 'global body search retains its eight-result limit');
      const short = await fetch(`${base}/production?search=x`, { headers });
      assert.equal(short.status, 400);
    } finally {
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      if (closeDatabase) await closeDatabase();
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
}, 60000);
