import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('drama projects keep episode scope and approved script snapshots isolated over real HTTP', async () => withSanitizedTestEnvironment(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-drama-http-'));
  process.env.XMT_DB_PATH = path.join(directory, 'drama.sqlite');
  process.env.JWT_SECRET = 'drama-project-http-test-secret';
  let server: Server | undefined;
  try {
    const database = await import('../../api/database/db.js');
    const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
    const { signToken } = await import('../../api/utils/jwt.js');
    const { default: dramaRoutes } = await import('../../api/modules/drama/drama.routes.js');
    const { default: topicsRoutes } = await import('../../api/routes/topics.js');
    const { default: workflowProductionRoutes } = await import('../../api/routes/workflow/production.js');
    const { v1TopicsRouter } = await import('../../api/modules/topics/index.js');
    await database.initDatabase();

    const director = await queryOne<{ id: number }>("SELECT id FROM users WHERE username='director'");
    assert.ok(director);
    await execute('UPDATE users SET force_change_password=0 WHERE id=?', [director.id]);
    const writerId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
       VALUES(?,?,?,?,?,1,0)`,
      ['drama-writer', 'unused', '', 'editor', '剧目编剧'],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=\'editor\'', [writerId]);
    const viewerId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
       VALUES(?,?,?,?,?,1,0)`,
      ['drama-viewer', 'unused', '', 'member', '仅查看成员'],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=\'member\'', [viewerId]);
    const outsiderId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
       VALUES(?,?,?,?,?,1,0)`,
      ['drama-outsider', 'unused', '', 'editor', '项目外成员'],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=\'editor\'', [outsiderId]);
    const disabledId = await executeInsert(
      `INSERT INTO users(username,password,email,role,name,enabled,force_change_password)
       VALUES(?,?,?,?,?,0,0)`,
      ['drama-disabled', 'unused', '', 'editor', '已停用成员'],
    );
    await execute('INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=\'editor\'', [disabledId]);

    const topicOne = await executeInsert(
      `INSERT INTO topics(title,description,platform,creator_id,assignee_id,status)
       VALUES(?,?,?,?,?,'approved')`, ['短剧第一集来源', '', 'other', director.id, director.id],
    );
    const productionOne = await executeInsert(
      `INSERT INTO production(topic_id,version,content,content_markdown,content_json,status,operator_id)
       VALUES(?,?,?,?,?,'approved',?)`, [topicOne, 'v1.0', '第一集原稿', '# 第一集原稿', '{"type":"doc"}', director.id],
    );

    const app = express();
    app.use(express.json());
    app.use('/api/drama', dramaRoutes);
    app.use('/api/topics', topicsRoutes);
    app.use('/api/v1/topics', v1TopicsRouter);
    app.use('/api/workflow', workflowProductionRoutes);
    const activeServer = app.listen(0, '127.0.0.1');
    server = activeServer;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
    const address = activeServer.address();
    assert(address && typeof address !== 'string');
    const apiBase = `http://127.0.0.1:${address.port}/api`;
    const base = `${apiBase}/drama`;
    const headers = (userId: number) => ({ authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' });
    type ApiPayload = { success: boolean; data?: unknown; error?: string };
    const json = (response: Response) => response.json() as Promise<ApiPayload>;
    const objectData = (payload: ApiPayload) => payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data as Record<string, unknown>
      : {};
    const objectValue = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};

    const newsTopicResponse = await fetch(`${apiBase}/topics`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ title: '普通新闻继续使用现有流程', description: '短剧升级不要求普通选题加入剧目', platform: 'other' }),
    });
    assert.equal(newsTopicResponse.status, 200, 'ordinary topics remain creatable without a drama project');
    const newsTopicId = Number(objectData(await json(newsTopicResponse)).topicId);
    assert.ok(Number.isSafeInteger(newsTopicId) && newsTopicId > 0);
    const newsProductionResponse = await fetch(`${apiBase}/workflow/production`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ topic_id: newsTopicId, version: 'v1.0', content: '普通新闻创作正文', status: 'draft' }),
    });
    assert.equal(newsProductionResponse.status, 200, 'ordinary creative records continue through the existing workflow endpoint');
    const newsProductionId = Number(objectData(await json(newsProductionResponse)).productionId);
    const newsProductionRead = await fetch(`${apiBase}/workflow/production/${newsProductionId}`, { headers: headers(director.id) });
    assert.equal(newsProductionRead.status, 200);
    assert.equal(objectData(await json(newsProductionRead)).content, '普通新闻创作正文');

    const createProjectResponse = await fetch(`${base}/projects`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ title: '试点短剧', description: '隔离项目' }),
    });
    assert.equal(createProjectResponse.status, 201);
    const projectPayload = await json(createProjectResponse);
    const projectId = Number(objectData(projectPayload).id);
    assert.ok(Number.isSafeInteger(projectId) && projectId > 0);

    const newEpisodeTopicResponse = await fetch(`${apiBase}/topics`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ title: '短剧第二集新选题', description: '剧目创建后通过普通选题流程新增', platform: 'other' }),
    });
    assert.equal(newEpisodeTopicResponse.status, 200, 'a new topic can still be created through the existing workflow after project setup');
    const topicTwo = Number(objectData(await json(newEpisodeTopicResponse)).topicId);
    assert.ok(Number.isSafeInteger(topicTwo) && topicTwo > 0);
    await execute("UPDATE topics SET status='approved' WHERE id=?", [topicTwo]);
    const productionTwo = await executeInsert(
      `INSERT INTO production(topic_id,version,content,content_markdown,content_json,status,operator_id)
       VALUES(?,?,?,?,?,'approved',?)`, [topicTwo, 'v1.0', '第二集原稿', '# 第二集原稿', '{"type":"doc"}', director.id],
    );

    const memberResponse = await fetch(`${base}/projects/${projectId}/members`, {
      method: 'PUT', headers: headers(director.id), body: JSON.stringify({ user_id: writerId, project_role: 'writer' }),
    });
    assert.equal(memberResponse.status, 200);
    const memberReplay = await fetch(`${base}/projects/${projectId}/members`, {
      method: 'PUT', headers: headers(director.id), body: JSON.stringify({ user_id: writerId, project_role: 'writer' }),
    });
    assert.equal(memberReplay.status, 200, 'repeating the same project assignment remains idempotent');
    const addReadOnlyMember = await fetch(`${base}/projects/${projectId}/members`, {
      method: 'PUT', headers: headers(director.id), body: JSON.stringify({ user_id: viewerId, project_role: 'writer' }),
    });
    assert.equal(addReadOnlyMember.status, 200);

    const eligibleMembersResponse = await fetch(`${base}/projects/${projectId}/eligible-members`, { headers: headers(director.id) });
    assert.equal(eligibleMembersResponse.status, 200);
    const eligiblePayload = await json(eligibleMembersResponse);
    const eligibleMembers = Array.isArray(eligiblePayload.data) ? eligiblePayload.data as Array<Record<string, unknown>> : [];
    assert.ok(eligibleMembers.some((member) => Number(member.id) === writerId));
    assert.ok(!eligibleMembers.some((member) => Number(member.id) === disabledId), 'disabled users cannot be selected for a project');
    assert.ok(eligibleMembers.every((member) => Object.keys(member).sort().join(',') === 'id,name,role,username'),
      'eligible-user results expose only ID, display name, username, and system role');
    const writerEligibleMembers = await fetch(`${base}/projects/${projectId}/eligible-members`, { headers: headers(writerId) });
    assert.equal(writerEligibleMembers.status, 403, 'a project member without manager scope cannot read the user directory');
    const viewerEligibleMembers = await fetch(`${base}/projects/${projectId}/eligible-members`, { headers: headers(viewerId) });
    assert.equal(viewerEligibleMembers.status, 403, 'the endpoint requires production:update even for project members');
    assert.equal((await json(viewerEligibleMembers)).error, '权限不足');

    const createEpisode = async (episodeNo: number, title: string, topicId: number, ownerUserId: number) => fetch(`${base}/projects/${projectId}/episodes`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ episode_no: episodeNo, title, topic_id: topicId, owner_user_id: ownerUserId }),
    });
    const firstEpisodeResponse = await createEpisode(1, '第一集', topicOne, writerId);
    assert.equal(firstEpisodeResponse.status, 201);
    const firstEpisode = Number(objectData(await json(firstEpisodeResponse)).id);
    assert.ok(Number.isSafeInteger(firstEpisode) && firstEpisode > 0);
    const secondEpisodeResponse = await createEpisode(2, '第二集', topicTwo, director.id);
    assert.equal(secondEpisodeResponse.status, 201);
    const secondEpisode = Number(objectData(await json(secondEpisodeResponse)).id);
    assert.notEqual(firstEpisode, secondEpisode);

    const allEpisodesResponse = await fetch(`${base}/projects/${projectId}/episodes?page=1&limit=20`, { headers: headers(director.id) });
    assert.equal(allEpisodesResponse.status, 200);
    const allEpisodesPayload = await json(allEpisodesResponse);
    const allEpisodes = Array.isArray(allEpisodesPayload.data) ? allEpisodesPayload.data as Array<Record<string, unknown>> : [];
    assert.equal(allEpisodes.length, 2);
    const firstEpisodeRow = allEpisodes.find((episode) => Number(episode.id) === firstEpisode);
    const secondEpisodeRow = allEpisodes.find((episode) => Number(episode.id) === secondEpisode);
    assert.ok(firstEpisodeRow && secondEpisodeRow);
    assert.equal(Number(firstEpisodeRow.topic_id), topicOne);
    assert.equal(Number(firstEpisodeRow.owner_user_id), writerId, 'episode one reads back its own assigned writer');
    assert.equal(Number(secondEpisodeRow.topic_id), topicTwo);
    assert.equal(Number(secondEpisodeRow.owner_user_id), Number(director.id), 'episode two reads back its distinct director owner');

    const firstEpisodeAudit = '第一集独立审核历史';
    const secondEpisodeAudit = '第二集独立审核历史';
    await execute('INSERT INTO topic_history(topic_id,action,comment,operator_id) VALUES(?,?,?,?)', [topicOne, 'approved', firstEpisodeAudit, director.id]);
    await execute('INSERT INTO topic_history(topic_id,action,comment,operator_id) VALUES(?,?,?,?)', [topicTwo, 'approved', secondEpisodeAudit, director.id]);
    const firstTopicRead = await fetch(`${apiBase}/topics/${topicOne}`, { headers: headers(director.id) });
    const secondTopicRead = await fetch(`${apiBase}/topics/${topicTwo}`, { headers: headers(director.id) });
    assert.equal(firstTopicRead.status, 200);
    assert.equal(secondTopicRead.status, 200);
    const firstTopicHistory = objectData(await json(firstTopicRead)).history;
    const secondTopicHistory = objectData(await json(secondTopicRead)).history;
    assert.ok(Array.isArray(firstTopicHistory) && firstTopicHistory.some((entry) => objectValue(entry).comment === firstEpisodeAudit));
    assert.ok(Array.isArray(firstTopicHistory) && !firstTopicHistory.some((entry) => objectValue(entry).comment === secondEpisodeAudit),
      'episode one history does not include episode two review records');
    assert.ok(Array.isArray(secondTopicHistory) && secondTopicHistory.some((entry) => objectValue(entry).comment === secondEpisodeAudit));
    assert.ok(Array.isArray(secondTopicHistory) && !secondTopicHistory.some((entry) => objectValue(entry).comment === firstEpisodeAudit),
      'episode two history does not include episode one review records');

    const duplicateNumber = await createEpisode(1, '重复集号', topicTwo, director.id);
    assert.equal(duplicateNumber.status, 409, 'episode number is unique inside a project');
    const duplicateTopic = await createEpisode(3, '重复选题', topicOne, director.id);
    assert.equal(duplicateTopic.status, 409, 'one topic cannot be attached to two episodes in the same project');

    const scopedList = await fetch(`${base}/projects/${projectId}/episodes?page=1&limit=1`, { headers: headers(director.id) });
    assert.equal(scopedList.status, 200);
    const scopedListPayload = await json(scopedList);
    const scopedEpisodes = Array.isArray(scopedListPayload.data) ? scopedListPayload.data as Array<Record<string, unknown>> : [];
    assert.equal(scopedEpisodes.length, 1);
    assert.equal(scopedEpisodes[0]?.topic_id, topicOne);

    const outsiderRead = await fetch(`${base}/projects/${projectId}`, { headers: headers(outsiderId) });
    assert.equal(outsiderRead.status, 404, 'module permission alone does not bypass project membership scope');
    const outsiderEligibleMembers = await fetch(`${base}/projects/${projectId}/eligible-members`, { headers: headers(outsiderId) });
    assert.equal(outsiderEligibleMembers.status, 404, 'eligible-user reads do not disclose project existence or its available user list');
    assert.equal((await json(outsiderEligibleMembers)).data, undefined);
    const outsiderMutation = await fetch(`${base}/projects/${projectId}/episodes`, {
      method: 'POST', headers: headers(outsiderId), body: JSON.stringify({ episode_no: 3, title: '越权', topic_id: topicOne }),
    });
    assert.equal(outsiderMutation.status, 404);

    const outsiderProjectResponse = await fetch(`${base}/projects`, {
      method: 'POST', headers: headers(outsiderId), body: JSON.stringify({ title: '隔离项目', description: '' }),
    });
    assert.equal(outsiderProjectResponse.status, 201);
    const outsiderProjectId = Number(objectData(await json(outsiderProjectResponse)).id);
    const outsiderEpisodeResponse = await fetch(`${base}/projects/${outsiderProjectId}/episodes`, {
      method: 'POST', headers: headers(outsiderId),
      body: JSON.stringify({ episode_no: 1, title: '另一项目第一集', topic_id: topicTwo }),
    });
    assert.equal(outsiderEpisodeResponse.status, 201);
    const outsiderEpisodeId = Number(objectData(await json(outsiderEpisodeResponse)).id);
    const crossProjectEpisodeRead = await fetch(`${base}/episodes/${outsiderEpisodeId}/final-snapshots`, { headers: headers(director.id) });
    assert.equal(crossProjectEpisodeRead.status, 404, 'project membership does not leak another project episode, even to a global content role');

    const snapshotResponse = await fetch(`${base}/episodes/${firstEpisode}/final-snapshots`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ production_id: productionOne }),
    });
    assert.equal(snapshotResponse.status, 200);
    const snapshot = objectData(await json(snapshotResponse));
    const snapshotId = Number(snapshot.id);
    assert.equal(snapshot.content, '第一集原稿');
    assert.equal(snapshot.content_markdown, '# 第一集原稿');
    assert.equal(snapshot.content_json, '{"type":"doc"}');
    assert.equal(snapshot.content_sha256, createHash('sha256').update(JSON.stringify([
      '第一集原稿', '# 第一集原稿', '{"type":"doc"}',
    ])).digest('hex'), 'snapshot hash covers the exact persisted body fields');

    const replaySnapshot = await fetch(`${base}/episodes/${firstEpisode}/final-snapshots`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ production_id: productionOne }),
    });
    assert.equal(Number(objectData(await json(replaySnapshot)).id), snapshotId, 'repeating the same finalization returns the immutable existing snapshot');

    const secondSnapshotResponse = await fetch(`${base}/episodes/${secondEpisode}/final-snapshots`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ production_id: productionTwo }),
    });
    assert.equal(secondSnapshotResponse.status, 200);
    const secondSnapshot = objectData(await json(secondSnapshotResponse));
    assert.equal(secondSnapshot.content, '第二集原稿');
    assert.notEqual(Number(secondSnapshot.id), snapshotId, 'each episode owns a separate approved-source snapshot');

    const writerRead = await fetch(`${base}/final-snapshots/${snapshotId}`, { headers: headers(writerId) });
    assert.equal(writerRead.status, 200, 'explicit project member can read the linked approved snapshot');
    const outsiderSnapshot = await fetch(`${base}/final-snapshots/${snapshotId}`, { headers: headers(outsiderId) });
    assert.equal(outsiderSnapshot.status, 404, 'snapshot reads retain project scope');

    await execute('UPDATE production SET content=?,content_markdown=?,content_json=? WHERE id=?', [
      '后续编辑稿', '# 后续编辑稿', '{"type":"doc","rev":2}', productionOne,
    ]);
    await execute('DELETE FROM production_history WHERE production_id=?', [productionOne]);
    const restoredSnapshot = await fetch(`${base}/final-snapshots/${snapshotId}`, { headers: headers(writerId) });
    assert.deepEqual(objectData(await json(restoredSnapshot)), snapshot, 'frozen final text survives edits and source-history cleanup');

    const updatedSourceFinal = await fetch(`${base}/episodes/${firstEpisode}/final-snapshots`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ production_id: productionOne }),
    });
    assert.equal(updatedSourceFinal.status, 200, 'the later approved body can be captured as a separate final snapshot');
    assert.notEqual(Number(objectData(await json(updatedSourceFinal)).id), snapshotId);

    const sceneResponse = await fetch(`${base}/episodes/${firstEpisode}/scenes`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ scene_no: 1, title: '老宅·夜·内', location: '老宅', time_of_day: 'night' }),
    });
    assert.equal(sceneResponse.status, 201);
    const scene = objectData(await json(sceneResponse));
    const sceneId = Number(scene.id);
    assert.ok(sceneId > 0);
    let layoutRevision = Number(scene.layout_revision);
    const shots: Array<Record<string, unknown>> = [];
    for (let index = 1; index <= 60; index += 1) {
      const shotResponse = await fetch(`${base}/scenes/${sceneId}/shots`, {
        method: 'POST', headers: headers(director.id),
        body: JSON.stringify({
          expected_layout_revision: layoutRevision,
          action: `第 ${index} 镜`, shot_size: index % 2 ? '中景' : '近景',
          camera_move: '固定', dialogue_sound: `台词 ${index}`, target_seconds: 5, owner_user_id: writerId,
        }),
      });
      assert.equal(shotResponse.status, 201, `shot ${index} should be created at the current layout revision`);
      const created = objectData(await json(shotResponse));
      shots.push(objectValue(created.shot));
      layoutRevision = Number(created.layout_revision);
    }
    assert.equal(shots.length, 60);
    const originalTwelfthShot = shots[11]!;
    const originalTwelfthShotId = Number(originalTwelfthShot.id);
    const originalTwelfthShotOwner = Number(originalTwelfthShot.owner_user_id);
    const commentResponse = await fetch(`${base}/shots/${originalTwelfthShotId}/comments`, {
      method: 'POST', headers: headers(director.id), body: JSON.stringify({ body: '保留原第 12 镜的批注' }),
    });
    assert.equal(commentResponse.status, 201);
    const staleLayoutInsert = await fetch(`${base}/scenes/${sceneId}/shots`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ expected_layout_revision: layoutRevision - 1, action: '冲突插入' }),
    });
    assert.equal(staleLayoutInsert.status, 409, 'concurrent layout edits must surface a stale-revision conflict');

    const insertResponse = await fetch(`${base}/scenes/${sceneId}/shots`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({
        expected_layout_revision: layoutRevision, before_shot_id: originalTwelfthShotId,
        action: '补充反应镜头', target_seconds: 5,
      }),
    });
    assert.equal(insertResponse.status, 201);
    const insertedShot = objectValue(objectData(await json(insertResponse)).shot);
    const insertedShotId = Number(insertedShot.id);
    const storyboardResponse = await fetch(`${base}/episodes/${firstEpisode}/storyboard`, { headers: headers(writerId) });
    assert.equal(storyboardResponse.status, 200);
    const storyboard = objectData(await json(storyboardResponse));
    const scenes = Array.isArray(storyboard.scenes) ? storyboard.scenes as Array<Record<string, unknown>> : [];
    const orderedShots = Array.isArray(scenes[0]?.shots) ? scenes[0]!.shots as Array<Record<string, unknown>> : [];
    assert.equal(storyboard.total_shots, 61);
    assert.equal(Number(orderedShots[11]?.id), insertedShotId, 'the new stable shot ID is inserted before the original twelfth shot');
    assert.equal(Number(orderedShots[11]?.sort_order), 12);
    const movedOriginalTwelfth = orderedShots.find((shot) => Number(shot.id) === originalTwelfthShotId);
    assert.ok(movedOriginalTwelfth);
    assert.equal(Number(movedOriginalTwelfth.sort_order), 13);
    assert.equal(Number(movedOriginalTwelfth.owner_user_id), originalTwelfthShotOwner, 'reordering keeps the existing assignee on the same stable ID');
    assert.equal(Number(movedOriginalTwelfth.comment_count), 1, 'comments continue to reference the original stable shot ID');

    const updateFirstShot = await fetch(`${base}/shots/${Number(shots[0]?.id)}`, {
      method: 'PATCH', headers: headers(writerId),
      body: JSON.stringify({ expected_revision: 1, action: '=1+1', status: 'in_progress' }),
    });
    assert.equal(updateFirstShot.status, 200, 'assigned project members can update their own shot');
    const updatedFirst = objectData(await json(updateFirstShot));
    const staleShotEdit = await fetch(`${base}/shots/${Number(shots[0]?.id)}`, {
      method: 'PATCH', headers: headers(writerId),
      body: JSON.stringify({ expected_revision: 1, status: 'completed' }),
    });
    assert.equal(staleShotEdit.status, 409, 'concurrent shot edits must surface a stale-revision conflict');

    const filteredStoryboardResponse = await fetch(`${base}/episodes/${firstEpisode}/storyboard?mine=true&status=in_progress`, {
      headers: headers(writerId),
    });
    assert.equal(filteredStoryboardResponse.status, 200);
    const filteredStoryboard = objectData(await json(filteredStoryboardResponse));
    assert.equal(filteredStoryboard.total_shots, 1, 'mine and status filters return the writer’s assigned in-progress shot');

    const currentLayoutRevision = Number(updatedFirst.layout_revision);
    const batchAssign = await fetch(`${base}/scenes/${sceneId}/shots/batch-assign`, {
      method: 'POST', headers: headers(director.id),
      body: JSON.stringify({ expected_layout_revision: currentLayoutRevision, shot_ids: [insertedShotId, Number(shots[12]?.id)], owner_user_id: writerId }),
    });
    assert.equal(batchAssign.status, 200, 'director can batch-assign selected shots in the scene');
    assert.deepEqual(objectData(await json(batchAssign)).shot_ids, [insertedShotId, Number(shots[12]?.id)]);

    const reorder = (userId: number, revision: number, shotId: number, direction: string) => fetch(
      `${base}/scenes/${sceneId}/shots/reorder`, {
        method: 'POST', headers: headers(userId),
        body: JSON.stringify({ expected_layout_revision: revision, shot_id: shotId, direction }),
      },
    );
    const reorderRevision = currentLayoutRevision + 1;
    assert.equal((await reorder(writerId, reorderRevision, insertedShotId, 'down')).status, 403,
      'assigned members cannot reorder the scene');
    assert.equal((await reorder(outsiderId, reorderRevision, insertedShotId, 'down')).status, 404);
    assert.equal((await reorder(director.id, reorderRevision - 1, insertedShotId, 'down')).status, 409);
    const moved = await reorder(director.id, reorderRevision, insertedShotId, 'down');
    assert.equal(moved.status, 200);
    assert.equal(Number(objectData(await json(moved)).layout_revision), reorderRevision + 1);
    const reorderedResponse = await fetch(`${base}/episodes/${firstEpisode}/storyboard`, { headers: headers(writerId) });
    const reorderedScenes = objectData(await json(reorderedResponse)).scenes as Array<{ shots: Array<Record<string, unknown>> }>;
    assert.equal(Number(reorderedScenes[0]?.shots[11]?.id), originalTwelfthShotId);
    assert.equal(Number(reorderedScenes[0]?.shots[11]?.comment_count), 1, 'moving keeps comments on the stable shot');
    assert.equal(Number(reorderedScenes[0]?.shots[12]?.id), insertedShotId);
    assert.equal((await reorder(director.id, reorderRevision + 1, insertedShotId, 'up')).status, 200);
    const restoredRevision = reorderRevision + 2;
    assert.equal((await reorder(director.id, restoredRevision, Number(shots[0]?.id), 'up')).status, 409,
      'the first shot cannot move beyond the scene boundary');
    assert.equal((await reorder(director.id, restoredRevision, insertedShotId, 'sideways')).status, 400);
    const concurrentMoves = await Promise.all([
      reorder(director.id, restoredRevision, insertedShotId, 'down'),
      reorder(director.id, restoredRevision, insertedShotId, 'down'),
    ]);
    assert.deepEqual(concurrentMoves.map((response) => response.status).sort(), [200, 409],
      'only one reorder may use a scene layout revision');
    assert.equal((await reorder(director.id, restoredRevision + 1, insertedShotId, 'up')).status, 200);

    const racingShotId = Number(shots[1]?.id);
    assert.notEqual(writerId, director.id, 'the concurrent editors must be different people');
    const racingUpdates = await Promise.all([
      fetch(`${base}/shots/${racingShotId}`, {
        method: 'PATCH', headers: headers(writerId),
        body: JSON.stringify({ expected_revision: 1, action: '并发编辑甲' }),
      }),
      fetch(`${base}/shots/${racingShotId}`, {
        method: 'PATCH', headers: headers(director.id),
        body: JSON.stringify({ expected_revision: 1, action: '并发编辑乙' }),
      }),
    ]);
    assert.deepEqual(racingUpdates.map((response) => response.status).sort(), [200, 409],
      'two different project members using the same revision allow exactly one writer');
    const raceWinnerResponse = racingUpdates.find((response) => response.status === 200);
    assert.ok(raceWinnerResponse);
    const raceWinner = objectData(await json(raceWinnerResponse));
    const raceReadback = await fetch(`${base}/episodes/${firstEpisode}/storyboard`, { headers: headers(writerId) });
    assert.equal(raceReadback.status, 200);
    const raceStoryboard = objectData(await json(raceReadback));
    const raceScenes = Array.isArray(raceStoryboard.scenes) ? raceStoryboard.scenes as Array<Record<string, unknown>> : [];
    const raceShots = Array.isArray(raceScenes[0]?.shots) ? raceScenes[0]!.shots as Array<Record<string, unknown>> : [];
    const persistedRaceShot = raceShots.find((shot) => Number(shot.id) === racingShotId);
    assert.ok(persistedRaceShot);
    assert.equal(persistedRaceShot.action, raceWinner.action, 'the only successful concurrent edit is the persisted result');
    assert.equal(Number(persistedRaceShot.revision), 2);

    const outsiderStoryboard = await fetch(`${base}/episodes/${firstEpisode}/storyboard`, { headers: headers(outsiderId) });
    assert.equal(outsiderStoryboard.status, 404, 'global content access does not bypass explicit drama project membership');
    const csvResponse = await fetch(`${base}/episodes/${firstEpisode}/storyboard.csv`, { headers: headers(writerId) });
    assert.equal(csvResponse.status, 200);
    const csvBytes = new Uint8Array(await csvResponse.arrayBuffer());
    assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf], 'CSV is UTF-8 with BOM');
    const csv = new TextDecoder().decode(csvBytes.slice(3));
    assert.ok(csv.includes('\r\n') && !csv.replaceAll('\r\n', '').includes('\n'), 'CSV uses CRLF rows');
    assert.ok(csv.includes("'=1+1"), 'CSV neutralizes spreadsheet formulas');
    const csvRows = csv.trimEnd().split('\r\n');
    assert.equal(csvRows.length, 63, 'CSV includes 61 ordered shots and a total-duration row');
    assert.ok(csvRows[12]?.startsWith('"1","1","12"'), 'CSV export order reflects the inserted display number');
    assert.equal(csvRows[12]?.split(',').at(-1), `"${insertedShotId}"`, 'CSV identifies the inserted shot by its stable ID');
    assert.ok(csvRows.at(-1)?.startsWith('"总时长"') && csvRows.at(-1)?.includes(',"305"'),
      'CSV total duration equals 61 shots at five seconds each');

    // S3 uses the existing resource center and keeps delivery-time references immutable.
    const resourceId = await executeInsert(
      `INSERT INTO resources(name,title,library_type,visibility,status,owner_id,created_by,uploader_id)
       VALUES(?,?,'media','team','published',?,?,?)`, ['女主角色', '女主角色', director.id, director.id, director.id]);
    const assetInput = (version: string, kind = 'costume') => ({ resource_id: resourceId, kind: 'character',
      version_label: version, references: [{ kind, url: 'https://example.com/reference/' + version, caption: '服装参考' }] });
    const post = (url: string, user: number, body: unknown) => fetch(url, {
      method: 'POST', headers: headers(user), body: JSON.stringify(body),
    });
    const assetUrl = `${base}/projects/${projectId}/assets`;
    assert.equal((await post(assetUrl, director.id, assetInput('冬装 v1', 'angle'))).status, 400);
    const firstAsset = await post(assetUrl, director.id, assetInput('冬装 v1'));
    assert.equal(firstAsset.status, 200);
    const assetOne = Number(objectData(await json(firstAsset)).id);
    assert.equal((await post(assetUrl, director.id, assetInput('冬装 v1'))).status, 409, 'duplicate labels cannot overwrite history');
    const secondAsset = await post(assetUrl, director.id, assetInput('冬装 v2'));
    assert.equal(secondAsset.status, 200);
    const assetTwo = Number(objectData(await json(secondAsset)).id);
    const shotId = Number(shots[0]!.id);
    const deliveryUrl = `${base}/shots/${shotId}/deliveries`;
    const readDelivery = () => fetch(deliveryUrl, { headers: headers(director.id) });
    const setAssets = (id: number, revision: number, ids: number[]) => fetch(`${base}/shots/${id}/assets`, {
      method: 'PUT', headers: headers(director.id), body: JSON.stringify({ expected_revision: revision, asset_version_ids: ids }),
    });
    const initial = objectData(await json(await readDelivery()));
    const revision = Number(initial.revision);
    assert.equal((await setAssets(shotId, revision, [assetOne])).status, 200);
    assert.equal((await setAssets(shotId, revision, [assetTwo])).status, 409, 'stale edits cannot replace newer references');
    assert.equal((await post(deliveryUrl, director.id, { version_label: 'v1', external_url: 'javascript:alert(1)' })).status, 400);
    const firstDelivery = await post(deliveryUrl, director.id, { version_label: 'v1', external_url: 'https://example.com/cut/1', notes: '初稿' });
    assert.equal(firstDelivery.status, 200);
    const deliveryOne = Number(objectData(await json(firstDelivery)).id);
    assert.equal((await setAssets(shotId, revision + 1, [assetTwo])).status, 200);
    const secondDelivery = await post(deliveryUrl, director.id, { version_label: 'v2', external_url: 'https://example.com/cut/2', notes: '=1+1' });
    assert.equal(secondDelivery.status, 200);
    const deliveryTwo = Number(objectData(await json(secondDelivery)).id);
    assert.equal((await post(`${base}/deliveries/${deliveryOne}/review`, director.id, { decision: 'rejected', notes: '调整服装' })).status, 200);
    assert.equal((await post(`${base}/deliveries/${deliveryTwo}/review`, director.id, { decision: 'accepted' })).status, 200);
    assert.equal((await post(`${base}/deliveries/${deliveryTwo}/review`, director.id, { decision: 'rejected' })).status, 409);
    const deliveryData = objectData(await json(await readDelivery()));
    const deliveryRows = deliveryData.deliveries as Array<Record<string, unknown>>;
    assert.equal(deliveryRows.length, 2);
    assert.equal(Number(objectValue((deliveryRows.find((d) => d.id === deliveryOne)?.asset_versions as unknown[])[0]).id), assetOne,
      'historical delivery retains its original costume after the shot changes');
    assert.equal(Number(objectValue((deliveryRows.find((d) => d.id === deliveryTwo)?.asset_versions as unknown[])[0]).id), assetTwo);
    assert.equal(deliveryRows.find((d) => d.id === deliveryTwo)?.is_adopted, 1);
    assert.equal((await fetch(deliveryUrl, { headers: headers(outsiderId) })).status, 404);
    assert.equal((await post(`${base}/deliveries/${deliveryOne}/review`, viewerId, { decision: 'accepted' })).status, 403);
    await assert.rejects(() => execute('UPDATE drama_asset_versions SET version_label=? WHERE id=?', ['changed', assetOne]), /DRAMA_HISTORY_IMMUTABLE/);
    await assert.rejects(() => execute('DELETE FROM drama_shot_deliveries WHERE id=?', [deliveryOne]), /DRAMA_HISTORY_IMMUTABLE/);
    const adoptedCsv = await fetch(`${base}/episodes/${firstEpisode}/deliveries.csv`, { headers: headers(director.id) });
    assert.equal(adoptedCsv.status, 200);
    const adoptedText = await adoptedCsv.text();
    assert.ok(adoptedText.includes('https://example.com/cut/2') && !adoptedText.includes('https://example.com/cut/1'));
    assert.ok(adoptedText.includes("'=1+1"), 'adopted export neutralizes formulas');

    const sceneTwo = await post(`${base}/episodes/${secondEpisode}/scenes`, director.id, { scene_no: 1, title: '第二集场景' });
    assert.equal(sceneTwo.status, 201);
    const sceneTwoData = objectData(await json(sceneTwo));
    const shotTwo = await post(`${base}/scenes/${Number(sceneTwoData.id)}/shots`, director.id, {
      expected_layout_revision: Number(sceneTwoData.layout_revision), action: '第二集镜头', target_seconds: 5,
    });
    assert.equal(shotTwo.status, 201);
    const secondShot = objectValue(objectData(await json(shotTwo)).shot);
    assert.equal((await setAssets(Number(secondShot.id), Number(secondShot.revision), [assetOne])).status, 200,
      'a specific character version can be reused across episodes');

    const removeAssignedWriter = await fetch(`${base}/projects/${projectId}/members/${writerId}/writer`, {
      method: 'DELETE', headers: headers(director.id),
    });
    assert.equal(removeAssignedWriter.status, 409, 'a current episode owner cannot be removed from the project');
    await assert.rejects(
      () => execute("UPDATE drama_project_members SET user_id=? WHERE project_id=? AND user_id=? AND project_role='writer'", [outsiderId, projectId, writerId]),
      /DRAMA_MEMBER_HAS_ASSIGNED_EPISODES/,
      'direct member reassignment is also guarded by the episode owner constraint',
    );
    await execute('UPDATE drama_episodes SET owner_user_id=NULL WHERE id=?', [firstEpisode]);
    const removeAssignedShotWriter = await fetch(`${base}/projects/${projectId}/members/${writerId}/writer`, {
      method: 'DELETE', headers: headers(director.id),
    });
    assert.equal(removeAssignedShotWriter.status, 409, 'a member assigned to shots cannot be removed from the project');
    await assert.rejects(
      () => execute("DELETE FROM drama_project_members WHERE project_id=? AND user_id=? AND project_role='writer'", [projectId, writerId]),
      /DRAMA_MEMBER_HAS_ASSIGNED_SHOTS/,
      'the database also protects direct removal of an assigned shot owner',
    );

    const legacyDelete = await fetch(`${base.replace('/api/drama', '/api/topics')}/${topicOne}`, {
      method: 'DELETE', headers: headers(director.id),
    });
    assert.equal(legacyDelete.status, 409);
    assert.equal((await json(legacyDelete)).error, '该选题已被短剧剧集或定稿引用，暂不能删除。');
    const v1Delete = await fetch(`${base.replace('/api/drama', '/api/v1/topics')}/${topicOne}`, {
      method: 'DELETE', headers: headers(director.id),
    });
    assert.equal(v1Delete.status, 409);
    const v1DeletePayload = await v1Delete.json() as { error?: { code?: string; message?: string } };
    assert.equal(v1DeletePayload.error?.code, 'CONFLICT');
    assert.equal(v1DeletePayload.error?.message, '该选题已被短剧剧集或定稿引用，暂不能删除。');
    await assert.rejects(() => execute('DELETE FROM topics WHERE id=?', [topicOne]), /DRAMA_TOPIC_IS_REFERENCED/,
      'the database trigger remains a race-safe fallback below the service check');
    assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM topics WHERE id=?', [topicOne]))?.count), 1,
      'episode topic deletion is blocked and the linked old workflow remains intact');
    assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM production WHERE id=?', [productionOne]))?.count), 1,
      'drama isolation does not delete the source production record');
    assert.equal(Number((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM drama_episodes WHERE project_id=?', [projectId]))?.count), 2);

    console.log('Drama projects and storyboard HTTP scope, stable-shot, conflict, filter, and export tests passed.');
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    await (await import('../../api/database/db.js')).closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}), 60_000);
