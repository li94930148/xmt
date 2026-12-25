import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

async function withResponse(body: unknown, run: () => Promise<void>, status = 200) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('collaboration dashboard enforces document visibility', async () => withSanitizedTestEnvironment(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-collaboration-dashboard-'));
  process.env.XMT_DB_PATH = path.join(directory, 'dashboard.db');
  process.env.JWT_SECRET = 'collaboration-dashboard-test-secret';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;

  try {
    const database = await import('../../api/database/db.js');
    closeDatabase = database.closeDatabase;
    const { execute, executeInsert } = await import('../../api/database/utils.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { default: dashboardRouter } = await import('../../api/routes/collaboration-dashboard.js');
    const { default: collaborationUxRouter } = await import('../../api/routes/collaboration-ux.js');
    const { default: contentIntelligenceRouter } = await import('../../api/routes/content-intelligence.js');
    const { default: contentGenerationRouter } = await import('../../api/routes/content-generation.js');
    const { default: contentOrchestratorRouter } = await import('../../api/routes/content-orchestrator.js');

    await database.initDatabase();
    const ownerId = await executeInsert(`INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?,?)`, ['dashboard-owner', 'unused', '', 'member', 'Owner', 1, 0]);
    const outsiderId = await executeInsert(`INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,?,?)`, ['dashboard-outsider', 'unused', '', 'guest', 'Outsider', 1, 0]);
    for (const id of [ownerId, outsiderId]) await execute(`INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='member'`, [id]);
    for (const id of [ownerId, outsiderId]) await execute(`INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='editor'`, [id]);
    await execute(`INSERT OR IGNORE INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='member' AND p.code='analytics:view'`);
    const topicId = await executeInsert(`INSERT INTO topics(title,description,platform,creator_id,status) VALUES(?,?,?,?,?)`, ['协作看板权限', '', 'douyin', ownerId, 'production']);
    const productionId = await executeInsert(`INSERT INTO production(topic_id,version,content,status,operator_id) VALUES(?,?,?,?,?)`, [topicId, 'v1.0', '', 'draft', ownerId]);

    const app = express();
    app.use('/api/collaboration', dashboardRouter);
    app.use('/api/collaboration/ux', collaborationUxRouter);
    app.use('/api/content/intelligence', contentIntelligenceRouter);
    app.use('/api/content/generation', contentGenerationRouter);
    app.use('/api/content/os', contentOrchestratorRouter);
    const activeServer = app.listen(0, '127.0.0.1');
    server = activeServer;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
    const address = activeServer.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const docId = `production:${productionId}`;
    const request = (userId: number, route: string) => fetch(`${base}${route}`, { headers: { authorization: `Bearer ${signToken({ userId })}` } });

    const ownerTimeline = await request(ownerId, `/api/collaboration/timeline/${encodeURIComponent(docId)}`);
    assert.equal(ownerTimeline.status, 200);
    assert.equal(ownerTimeline.headers.get('cache-control'), 'no-store');
    const ownerTimelineBody = await ownerTimeline.json() as { success?: boolean; data?: { docId?: string; events?: unknown[]; snapshots?: unknown[] } };
    assert.equal(ownerTimelineBody.success, true);
    assert.equal(ownerTimelineBody.data?.docId, docId);
    assert.ok(Array.isArray(ownerTimelineBody.data?.events));
    assert.ok(Array.isArray(ownerTimelineBody.data?.snapshots));

    const unauthenticatedTimeline = await fetch(`${base}/api/collaboration/timeline/${encodeURIComponent(docId)}`);
    assert.equal(unauthenticatedTimeline.status, 401);
    assert.equal(unauthenticatedTimeline.headers.get('cache-control'), 'no-store');

    const outsiderTimeline = await request(outsiderId, `/api/collaboration/timeline/${encodeURIComponent(docId)}`);
    assert.equal(outsiderTimeline.status, 403);
    assert.equal(outsiderTimeline.headers.get('cache-control'), 'no-store');
    const outsiderTimelineBody = await outsiderTimeline.json() as { success?: boolean; code?: string; error?: string };
    assert.equal(outsiderTimelineBody.success, false);
    assert.equal(outsiderTimelineBody.code, 'PERMISSION_DENIED');
    assert.equal(outsiderTimelineBody.error, '无权限查看该协作文档');

    for (const [endpoint, payloadField] of [['stats', 'stats'], ['replay', 'replay']] as const) {
      const response = await request(ownerId, `/api/collaboration/${endpoint}/${encodeURIComponent(docId)}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json() as { success?: boolean; data?: Record<string, unknown> };
      assert.equal(body.success, true);
      assert.ok(body.data && payloadField in body.data);
    }

    for (const [endpoint, payloadField] of [['evolution', 'evolution'], ['impact', 'users'], ['quality', 'quality']] as const) {
      const response = await request(ownerId, `/api/content/intelligence/${endpoint}/${encodeURIComponent(docId)}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json() as { success?: boolean; data?: Record<string, unknown> };
      assert.equal(body.success, true);
      assert.equal(body.data?.docId, docId);
      assert.ok(body.data && payloadField in body.data);
    }

    for (const [endpoint, payloadField] of [['explain', 'explanation'], ['narrative', 'narrative']] as const) {
      const response = await request(ownerId, `/api/collaboration/ux/${endpoint}/${encodeURIComponent(docId)}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json() as { success?: boolean; data?: Record<string, unknown> };
      assert.equal(body.success, true);
      assert.equal(body.data?.docId, docId);
      assert.ok(body.data && payloadField in body.data);
    }

    const contentAnalysisEndpoints = [
      ['/api/content/generation/summary', 'summary'],
      ['/api/content/generation/title', 'title'],
      ['/api/content/generation/structure', 'structure'],
      ['/api/content/generation/suggestions', 'suggestions'],
      ['/api/content/os/context', 'timeline'],
      ['/api/content/os/insight', 'headline'],
      ['/api/content/os/state', 'state'],
    ] as const;
    for (const [path, payloadField] of contentAnalysisEndpoints) {
      const response = await request(ownerId, `${path}/${encodeURIComponent(docId)}`);
      assert.equal(response.status, 200, `${path} should return an analysis result`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json() as { success?: boolean; data?: Record<string, unknown> };
      assert.equal(body.success, true);
      assert.equal(body.data?.docId, docId);
      assert.ok(body.data && payloadField in body.data);
    }
  } finally {
    try {
      if (server?.listening) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    } finally {
      try {
        await closeDatabase?.();
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}), 60_000);

test('analysis clients unwrap standard responses and keep legacy payload compatibility', async () => {
  const { getContentEvolution } = await import('../../src/api/contentIntelligence.js');
  const { getCollaborationTimeline, getCollaborationExplanation, getCollaborationNarrative } = await import('../../src/api/collaborationDashboard.js');
  const { getGeneratedSummary } = await import('../../src/api/contentGeneration.js');
  const { getContentOSState } = await import('../../src/api/contentOrchestrator.js');
  const evolution = {
    docId: 'production:51',
    evolution: { phases: [], evolutionSummary: '暂无可分析的内容时间轴。' },
    stability: { stable: false, highFrequencyEditing: false, converging: false, reason: '暂无活动。' },
  };
  const timeline = { docId: 'production:51', events: [], snapshots: [] };
  const explanation = { docId: 'production:51', explanation: { summary: '总结', narrative: [], highlights: { mostActiveUser: '', mostEditedSection: '', conflictHotspots: [] } } };
  const narrative = { docId: 'production:51', narrative: [] };
  const generatedSummary = { docId: 'production:51', summary: { summary: '摘要', keyPoints: [], evolutionBasedSummary: '初稿阶段' } };
  const contentState = { docId: 'production:51', state: 'draft' as const };

  await withResponse({ success: true, data: evolution }, async () => {
    assert.deepEqual(await getContentEvolution('production:51'), evolution);
  });
  await withResponse({ success: true, data: timeline }, async () => {
    assert.deepEqual(await getCollaborationTimeline('production:51'), timeline);
  });
  await withResponse(explanation, async () => {
    assert.deepEqual(await getCollaborationExplanation('production:51'), explanation);
  });
  await withResponse({ success: true, data: narrative }, async () => {
    assert.deepEqual(await getCollaborationNarrative('production:51'), narrative);
  });
  await withResponse({ success: true, data: generatedSummary }, async () => {
    assert.deepEqual(await getGeneratedSummary('production:51'), generatedSummary);
  });
  await withResponse(contentState, async () => {
    assert.deepEqual(await getContentOSState('production:51'), contentState);
  });
  await withResponse({ success: false, code: 'INTERNAL_ERROR', message: '协作控制台暂不可用' }, async () => {
    await assert.rejects(getCollaborationTimeline('production:51'), /协作控制台暂不可用/);
  }, 500);
});
