import assert from 'node:assert/strict';
import express from 'express';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('workflow template and approval record reads use standard envelopes without changing access scope', async () =>
  withSanitizedTestEnvironment(async () => {
    const directory = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const temporaryDirectory = await directory.mkdtemp(path.join(os.tmpdir(), 'xmt-workflow-template-read-'));
    process.env.XMT_DB_PATH = path.join(temporaryDirectory, 'workflow-template-read.db');
    process.env.JWT_SECRET = 'workflow-template-read-test-secret';

    let closeDatabase: (() => void | Promise<void>) | undefined;
    let server: ReturnType<typeof express.application.listen> | undefined;
    try {
      const database = await import('../../api/database/db.js');
      closeDatabase = database.closeDatabase;
      const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
      const { signToken } = await import('../../api/utils/jwt.js');
      const { default: workflowTemplatesRouter } = await import('../../api/routes/workflow-templates.js');
      await database.initDatabase();

      const director = await queryOne<{ id: number; name: string }>("SELECT id,name FROM users WHERE username='director'");
      assert(director, 'the isolated database should include the director test fixture');
      await execute('UPDATE users SET force_change_password=0 WHERE id=?', [director.id]);
      const templateId = await executeInsert(
        'INSERT INTO workflow_templates(name,description,creator_id) VALUES(?,?,?)',
        ['统一读取合同审批流', '列表与详情读取不改变模板数据', director.id],
      );
      await execute(
        `INSERT INTO workflow_nodes(template_id,name,node_order,status_from,status_to,approver_type,approver_value,is_required)
         VALUES(?,?,?,?,?,?,?,?)`,
        [templateId, '负责人审核', 1, 'pending', 'approved', 'role', 'director', 1],
      );
      const node = await queryOne<{ id: number }>('SELECT id FROM workflow_nodes WHERE template_id=?', [templateId]);
      assert(node);
      const topicId = await executeInsert(
        'INSERT INTO topics(title,description,platform,creator_id,assignee_id,status) VALUES(?,?,?,?,?,?)',
        ['统一读取合同选题', '', 'douyin', director.id, director.id, 'pending'],
      );
      const approvalRecordId = await executeInsert(
        'INSERT INTO approval_records(topic_id,node_id,approver_id,status,comment) VALUES(?,?,?,?,?)',
        [topicId, node.id, director.id, 'approved', '合同记录'],
      );
      const outsiderId = await executeInsert(
        'INSERT INTO users(username,password,role,name,enabled,force_change_password) VALUES(?,?,?,?,1,0)',
        ['workflow-template-read-outsider', 'unused', 'observer', '审批记录范围外用户'],
      );

      const app = express();
      app.use('/api/workflow-templates', workflowTemplatesRouter);
      const activeServer = app.listen(0, '127.0.0.1');
      server = activeServer;
      await new Promise<void>((resolve, reject) => {
        activeServer.once('listening', resolve);
        activeServer.once('error', reject);
      });
      const address = activeServer.address();
      assert(address && typeof address !== 'string');
      const baseUrl = `http://127.0.0.1:${address.port}/api/workflow-templates`;
      const headers = { authorization: `Bearer ${signToken({ userId: director.id })}` };
      const outsiderHeaders = { authorization: `Bearer ${signToken({ userId: outsiderId })}` };

      const unauthenticated = await fetch(baseUrl);
      assert.equal(unauthenticated.status, 401);
      assert.equal(unauthenticated.headers.get('cache-control'), 'no-store');

      const listResponse = await fetch(baseUrl, { headers });
      assert.equal(listResponse.status, 200);
      const listEnvelope = await listResponse.json() as { success: boolean; data: Array<{ id: number; name: string }> };
      assert.equal(listEnvelope.success, true);
      assert.ok(listEnvelope.data.some((template) => template.id === templateId && template.name === '统一读取合同审批流'));

      const detailResponse = await fetch(`${baseUrl}/${templateId}`, { headers });
      assert.equal(detailResponse.status, 200);
      assert.equal(detailResponse.headers.get('cache-control'), 'no-store');
      const detailEnvelope = await detailResponse.json() as {
        success: boolean;
        data: { id: number; name: string; nodes: Array<{ name: string; is_required: number }>; base_fingerprint: string };
      };
      assert.equal(detailEnvelope.success, true);
      assert.equal(detailEnvelope.data.id, templateId);
      assert.equal(detailEnvelope.data.name, '统一读取合同审批流');
      assert.deepEqual(detailEnvelope.data.nodes.map((node) => ({ name: node.name, is_required: node.is_required })), [
        { name: '负责人审核', is_required: 1 },
      ]);
      assert.match(detailEnvelope.data.base_fingerprint, /^[0-9a-f]{64}$/i);

      const missingDetail = await fetch(`${baseUrl}/999999`, { headers });
      assert.equal(missingDetail.status, 404);
      assert.equal(missingDetail.headers.get('cache-control'), 'no-store');
      const missingEnvelope = await missingDetail.json() as { success: boolean; error: string; message: string; code: string };
      assert.equal(missingEnvelope.success, false);
      assert.equal(missingEnvelope.error, '审批流模板不存在');
      assert.equal(missingEnvelope.message, '审批流模板不存在');
      assert.equal(missingEnvelope.code, 'RESOURCE_NOT_FOUND');

      const recordsResponse = await fetch(`${baseUrl}/topic/${topicId}/records`, { headers });
      assert.equal(recordsResponse.status, 200);
      assert.equal(recordsResponse.headers.get('cache-control'), 'no-store');
      const recordsEnvelope = await recordsResponse.json() as {
        success: boolean;
        data: Array<{ id: number; topic_id: number; node_name: string; approver_name: string }>;
      };
      assert.equal(recordsEnvelope.success, true);
      assert.deepEqual(recordsEnvelope.data.map((record) => ({ id: record.id, topic_id: record.topic_id, node_name: record.node_name, approver_name: record.approver_name })), [
        { id: approvalRecordId, topic_id: topicId, node_name: '负责人审核', approver_name: director.name },
      ]);

      const forbiddenRecords = await fetch(`${baseUrl}/topic/${topicId}/records`, { headers: outsiderHeaders });
      assert.equal(forbiddenRecords.status, 403);
      assert.equal(forbiddenRecords.headers.get('cache-control'), 'no-store');
      const forbiddenEnvelope = await forbiddenRecords.json() as { success: boolean; code: string; message: string };
      assert.equal(forbiddenEnvelope.success, false);
      assert.equal(forbiddenEnvelope.code, 'PERMISSION_DENIED');
      assert.equal(forbiddenEnvelope.message, '无权限查看该审批记录');

      const missingTopicRecords = await fetch(`${baseUrl}/topic/999999/records`, { headers });
      assert.equal(missingTopicRecords.status, 404);
      assert.equal(missingTopicRecords.headers.get('cache-control'), 'no-store');
      const missingTopicEnvelope = await missingTopicRecords.json() as { success: boolean; code: string; message: string };
      assert.equal(missingTopicEnvelope.success, false);
      assert.equal(missingTopicEnvelope.code, 'RESOURCE_NOT_FOUND');
      assert.equal(missingTopicEnvelope.message, '选题不存在');
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await closeDatabase?.();
      await directory.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }));
