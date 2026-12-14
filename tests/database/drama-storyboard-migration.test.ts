import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { test } from 'node:test';
import { dramaStoryboardMigration } from '../../api/database/migrations/072_drama_storyboard.js';
import { migrationPolicies } from '../../api/database/migrations/policy.js';
import { assessMigrationReadiness } from '../../api/modules/ops/migration-readiness-decision.js';

test('storyboard migration is additive, retryable, and protects assigned stable shots and append-only comments', async () => {
  const client = createClient({ url: 'file::memory:' });
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    await client.execute('CREATE TABLE users(id INTEGER PRIMARY KEY)');
    await client.execute('CREATE TABLE drama_projects(id INTEGER PRIMARY KEY)');
    await client.execute(`CREATE TABLE drama_project_members(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      project_role TEXT NOT NULL
    )`);
    await client.execute(`CREATE TABLE drama_episodes(
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES drama_projects(id),
      episode_no INTEGER NOT NULL,
      title TEXT NOT NULL
    )`);
    await client.execute('INSERT INTO users(id) VALUES(10),(11)');
    await client.execute('INSERT INTO drama_projects(id) VALUES(1)');
    await client.execute("INSERT INTO drama_project_members(project_id,user_id,project_role) VALUES(1,10,'writer'),(1,11,'writer')");
    await client.execute("INSERT INTO drama_episodes(id,project_id,episode_no,title) VALUES(1,1,1,'第一集')");

    await dramaStoryboardMigration.up(client);
    await dramaStoryboardMigration.up(client);
    assert.equal(migrationPolicies['072'], 'SAFE_EXPAND');
    assert.equal(assessMigrationReadiness([dramaStoryboardMigration], migrationPolicies, []).decision, 'GO');
    const tableCount = await client.execute("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name IN ('drama_scenes','drama_shots','drama_shot_comments')");
    assert.equal(Number(tableCount.rows[0]?.count), 3, 'retry creates each storyboard table exactly once');

    await client.execute("INSERT INTO drama_scenes(id,episode_id,scene_no,title) VALUES(1,1,1,'老宅·夜·内')");
    await client.execute("INSERT INTO drama_shots(id,scene_id,sort_order,action,owner_user_id) VALUES(1,1,1,'原第 12 镜',10)");
    await assert.rejects(
      () => client.execute("INSERT INTO drama_shots(scene_id,sort_order,owner_user_id) VALUES(1,2,12)"),
      /DRAMA_SHOT_OWNER_NOT_PROJECT_MEMBER/,
      'shot owners must belong to the episode project',
    );
    await assert.rejects(
      () => client.execute("INSERT INTO drama_shots(scene_id,sort_order,status) VALUES(1,2,'unknown')"),
      /CHECK constraint failed/,
      'shot status remains constrained to the supported workflow states',
    );
    await client.execute("INSERT INTO drama_shot_comments(id,shot_id,body,created_by) VALUES(1,1,'保持在原镜头',10)");
    await client.execute("INSERT INTO drama_shots(id,scene_id,sort_order,action) VALUES(2,1,2,'新插入镜头')");
    assert.equal(Number((await client.execute('SELECT shot_id FROM drama_shot_comments WHERE id=1')).rows[0]?.shot_id), 1,
      'inserting a neighboring shot does not rewrite the comment foreign key');
    await assert.rejects(
      () => client.execute("UPDATE drama_shot_comments SET body='覆盖' WHERE id=1"),
      /DRAMA_SHOT_COMMENT_APPEND_ONLY/,
    );
    await assert.rejects(
      () => client.execute('DELETE FROM drama_shot_comments WHERE id=1'),
      /DRAMA_SHOT_COMMENT_APPEND_ONLY/,
    );
    await assert.rejects(
      () => client.execute('DELETE FROM drama_project_members WHERE project_id=1 AND user_id=10'),
      /DRAMA_MEMBER_HAS_ASSIGNED_SHOTS/,
      'the database prevents removal of the project membership while a shot is assigned',
    );
    console.log('Drama storyboard migration test passed.');
  } finally {
    client.close();
  }
}, 60_000);
