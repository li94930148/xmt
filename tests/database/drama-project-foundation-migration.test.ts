import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { test } from 'node:test';
import { dramaProjectFoundationMigration } from '../../api/database/migrations/071_drama_project_foundation.js';
import { migrationPolicies } from '../../api/database/migrations/policy.js';
import { assessMigrationReadiness } from '../../api/modules/ops/migration-readiness-decision.js';

test('drama project migration is additive, retryable, and protects final script snapshots', async () => {
  const client = createClient({ url: 'file::memory:' });
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    await client.execute('CREATE TABLE users(id INTEGER PRIMARY KEY)');
    await client.execute('CREATE TABLE topics(id INTEGER PRIMARY KEY,title TEXT NOT NULL)');
    await client.execute(`CREATE TABLE production(
      id INTEGER PRIMARY KEY,topic_id INTEGER,version TEXT,content TEXT,content_markdown TEXT,content_json TEXT,status TEXT,operator_id INTEGER
    )`);
    await client.execute("INSERT INTO topics(id,title) VALUES(1,'旧选题')");
    await client.execute("INSERT INTO production(id,topic_id,version,content,status) VALUES(1,1,'v1.0','旧稿','approved')");

    await dramaProjectFoundationMigration.up(client);
    await dramaProjectFoundationMigration.up(client);
    assert.equal(migrationPolicies['071'], 'SAFE_EXPAND');
    assert.equal(assessMigrationReadiness([dramaProjectFoundationMigration], migrationPolicies, []).decision, 'GO');

    const migrations = await client.execute("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name LIKE 'drama_%'");
    assert.equal(Number(migrations.rows[0]?.count), 4, 'retry creates one stable project/episode/membership/snapshot schema');
    assert.deepEqual((await client.execute('SELECT id,title FROM topics')).rows, [{ id: 1, title: '旧选题' }], 'existing topic rows are unchanged');
    assert.deepEqual((await client.execute('SELECT id,topic_id,version,content,status FROM production')).rows, [
      { id: 1, topic_id: 1, version: 'v1.0', content: '旧稿', status: 'approved' },
    ], 'ordinary production rows remain unchanged');

    await client.execute("INSERT INTO drama_projects(id,title,created_by) VALUES(1,'短剧',NULL)");
    await client.execute("INSERT INTO drama_projects(id,title,created_by) VALUES(2,'其他剧目',NULL)");
    await client.execute("INSERT INTO drama_episodes(id,project_id,episode_no,title,topic_id) VALUES(1,1,1,'第一集',1)");
    const snapshotInsert = (id: number, version: string, content: string) => client.execute(`INSERT INTO drama_script_snapshots(
      id,episode_id,source_production_id,source_topic_id,source_topic_title,source_version,content,
      content_sha256,captured_at
    ) VALUES(?,1,1,1,'旧选题',?,?,?,'2026-12-14 12:00:00')`, [id, version, content, 'a'.repeat(64)]);
    await assert.rejects(() => snapshotInsert(5, 'v1.0', '不匹配的正文'), /DRAMA_FINAL_SCRIPT_SOURCE_NOT_APPROVED/,
      'snapshot insert must use the approved source body, not a guessed replacement');
    await assert.rejects(() => snapshotInsert(6, 'v2.0', '旧稿'), /DRAMA_FINAL_SCRIPT_SOURCE_NOT_APPROVED/,
      'snapshot insert must use the approved source version');
    await client.execute("UPDATE production SET status='draft' WHERE id=1");
    await assert.rejects(() => snapshotInsert(7, 'v1.0', '旧稿'), /DRAMA_FINAL_SCRIPT_SOURCE_NOT_APPROVED/,
      'a non-approved workflow row cannot be captured as final');
    await client.execute("UPDATE production SET status='approved' WHERE id=1");
    await client.execute(`INSERT INTO drama_script_snapshots(
      id,episode_id,source_production_id,source_topic_id,source_topic_title,source_version,content,
      content_sha256,captured_at
    ) VALUES(1,1,1,1,'旧选题','v1.0','旧稿','${'a'.repeat(64)}','2026-12-14 12:00:00')`);
    await assert.rejects(
      () => client.execute("UPDATE drama_script_snapshots SET content='篡改' WHERE id=1"),
      /DRAMA_SCRIPT_SNAPSHOT_IMMUTABLE/,
    );
    await assert.rejects(
      () => client.execute('DELETE FROM drama_script_snapshots WHERE id=1'),
      /DRAMA_SCRIPT_SNAPSHOT_IMMUTABLE/,
    );
    await assert.rejects(
      () => client.execute('DELETE FROM topics WHERE id=1'),
      /DRAMA_TOPIC_IS_REFERENCED/,
    );
    assert.equal(Number((await client.execute('SELECT COUNT(*) AS count FROM topics WHERE id=1')).rows[0]?.count), 1,
      'a referenced source topic remains after a blocked deletion');

    await client.execute('INSERT INTO users(id) VALUES(10)');
    await client.execute("INSERT INTO drama_project_members(project_id,user_id,project_role) VALUES(1,10,'writer')");
    await client.execute('UPDATE drama_episodes SET owner_user_id=10 WHERE id=1');
    await assert.rejects(
      () => client.execute("DELETE FROM drama_project_members WHERE project_id=1 AND user_id=10 AND project_role='writer'"),
      /DRAMA_MEMBER_HAS_ASSIGNED_EPISODES/,
    );
    await assert.rejects(
      () => client.execute("UPDATE drama_project_members SET user_id=11 WHERE project_id=1 AND user_id=10 AND project_role='writer'"),
      /DRAMA_MEMBER_HAS_ASSIGNED_EPISODES/,
    );
    await assert.rejects(
      () => client.execute("UPDATE drama_project_members SET project_id=2 WHERE project_id=1 AND user_id=10 AND project_role='writer'"),
      /DRAMA_MEMBER_HAS_ASSIGNED_EPISODES/,
    );
    console.log('Drama project foundation migration test passed.');
  } finally {
    client.close();
  }
}, 60_000);
