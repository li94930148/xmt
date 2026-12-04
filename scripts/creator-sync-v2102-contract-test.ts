import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { test } from 'vitest';
import { parseStoredBjt } from '../shared/time/index.js';
import { withSanitizedTestEnvironment } from '../tests/helpers/sanitized-test-environment.js';

test('Creator sync v2.10.2 preserves signed-envelope, snapshot, and provenance contracts', async () =>
  withSanitizedTestEnvironment(async () => {
const tempRoot = mkdtempSync(path.join(tmpdir(), 'xmt-sync-v2102-'));
let closeDatabase = () => {};
try {
process.env.XMT_DB_PATH = path.join(tempRoot, 'contract.db');
process.env.NODE_ENV = 'test';

const { db, initDatabase } = await import('../api/database/db.js');
closeDatabase = () => db.close();
const { execute, queryAll, queryOne } = await import('../api/database/utils.js');
const { acceptCreatorDataSync } = await import('../api/services/creatorSyncV291.js');

await initDatabase();
const token = 'v2.10.2-contract-test-token';
const tokenHash = await bcrypt.hash(token, 4);
await execute(`INSERT INTO creator_agents(id,user_id,platform,account_id,device_id,token_hash,encryption_key_hash)
  VALUES(101,1,'douyin','contract-account','contract-test',?,?)`, [tokenHash, crypto.createHash('sha256').update(token).digest('hex')]);

const account = { platform_uid: 'contract-account', nickname: '契约测试账号', fans_count: 1234 };
const collectedAt = '2026-07-24T08:00:00.000Z';
let taskSequence = 0;

function envelope(payload: Record<string, unknown>) {
  const key = crypto.createHash('sha256').update(token).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const body: Record<string, unknown> = {
    protocol_version: 1,
    agent_id: 101,
    platform: 'douyin',
    account_id: 'contract-account',
    timestamp: new Date().toISOString(),
    nonce: crypto.randomUUID(),
    collected_at: collectedAt,
    data: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') },
  };
  const canonical = [body.protocol_version, body.agent_id, body.platform, body.account_id, body.timestamp, body.nonce, body.collected_at, JSON.stringify(body.data)].join('\n');
  body.signature = crypto.createHmac('sha256', token).update(canonical).digest('hex');
  return body;
}

async function sync(payload: Record<string, unknown>) {
  taskSequence += 1;
  const syncTask = payload.sync_task && typeof payload.sync_task === 'object' ? payload.sync_task as Record<string, unknown> : {};
  return acceptCreatorDataSync(envelope({ ...payload, sync_task: { task_id: `contract-task-${taskSequence}`, ...syncTask } }), `Bearer ${token}`);
}

const legacy = await sync({
  platform: 'douyin',
  account,
  contents: [{ platform_item_id: 'legacy-aweme', aweme_id: 'legacy-aweme', title: '旧契约作品', statistics: { play_count: 10, digg_count: 1 } }],
  metrics: [{ platform_item_id: 'legacy-aweme', play_count: 10, like_count: 1 }],
});
assert.equal(legacy.success, true, 'v2.10.1 payload should remain compatible');

const managedCover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const works = Array.from({ length: 12 }, (_, index) => ({
  aweme_id: `73900000000000000${String(index).padStart(2, '0')}`,
  title: `标准作品 ${index + 1}`,
  cover_url: `https://example.invalid/${index}.jpg`,
  publish_time: `2026-07-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
  video_url: '',
  metrics: { play_count: 1000 + index, like_count: 100 + index, comment_count: 10, share_count: 5, collect_count: 2, completion_rate: 50 },
  ...(index === 0 ? { cover_asset: { mime_type: 'image/png', sha256: crypto.createHash('sha256').update(managedCover).digest('hex'), size_bytes: managedCover.byteLength, data_base64: managedCover.toString('base64') } } : {}),
}));
const currentPayload = {
  contract_version: '2.10.2',
  snapshot_id: 'snapshot-12-works',
  collection_mode: 'full_snapshot',
  platform: 'douyin',
  account,
  contents: works,
  sync_task: { collection_stats: { raw_response_count: 3, aweme_candidate_count: 12, normalized_success_count: 12, rejected_count: 0, rejected_reasons: {} } },
};
for (let attempt = 0; attempt < 10; attempt += 1) {
  const result = await sync(currentPayload);
  assert.equal(result.works, 12);
  assert.equal(result.duplicate, attempt > 0);
}
const completedTaskTime = await queryOne<{ end_time: string; last_active_at: string }>(`SELECT task.end_time, agent.last_active_at
  FROM creator_sync_tasks task JOIN creator_agents agent ON agent.id=task.agent_id
  WHERE task.agent_id=? ORDER BY task.id DESC LIMIT 1`, [101]);
assert(completedTaskTime);
assert.equal(completedTaskTime.end_time, completedTaskTime.last_active_at, 'agent activity and completed sync task share one Beijing operation time');
const parsedTaskTime = parseStoredBjt(completedTaskTime.end_time);
assert(parsedTaskTime && Math.abs(Date.now() - parsedTaskTime.getTime()) < 5 * 60_000, 'completed sync time is stored in Beijing civil time');

const douyinAccount = await queryOne<{ id: number }>('SELECT id FROM douyin_accounts WHERE douyin_uid=?', ['contract-account']);
assert(douyinAccount);
const currentCount = await queryOne<{ count: number }>('SELECT COUNT(*) count FROM douyin_works WHERE account_id=? AND aweme_id LIKE ?', [douyinAccount.id, '739%']);
assert.equal(Number(currentCount?.count), 12, '12 works must remain 12 after ten identical snapshots');
const snapshotLogCount = await queryOne<{ count: number }>('SELECT COUNT(*) count FROM douyin_sync_logs WHERE account_id=? AND snapshot_id=?', [douyinAccount.id, 'snapshot-12-works']);
assert.equal(Number(snapshotLogCount?.count), 1, 'snapshot_id must be idempotent');
assert.deepEqual(
  await queryOne<{source_type:string;has_play_count:number;has_like_count:number;has_comment_count:number;has_share_count:number}>(
    `SELECT source_type,has_play_count,has_like_count,has_comment_count,has_share_count
     FROM douyin_work_snapshots WHERE work_id=(SELECT id FROM douyin_works WHERE aweme_id=?) ORDER BY id DESC LIMIT 1`,
    [works[0].aweme_id],
  ),
  { source_type:'douyin_creator_collection',has_play_count:1,has_like_count:1,has_comment_count:1,has_share_count:1 },
  'creator-center collection records per-field observed provenance',
);
await sync({ ...currentPayload, snapshot_id:'snapshot-missing-field-provenance', contents:[{ ...works[0], aweme_id:'83900000000000000999', metrics:{ play_count:0 } }] });
assert.deepEqual(
  await queryOne<{play_count:number;source_type:string;has_play_count:number;has_like_count:number;has_comment_count:number;has_share_count:number}>(
    `SELECT snapshot.play_count,snapshot.source_type,snapshot.has_play_count,snapshot.has_like_count,snapshot.has_comment_count,snapshot.has_share_count
     FROM douyin_work_snapshots snapshot JOIN douyin_works work ON work.id=snapshot.work_id
     WHERE work.aweme_id='83900000000000000999' ORDER BY snapshot.id DESC LIMIT 1`,
  ),
  { play_count:0,source_type:'douyin_creator_collection',has_play_count:1,has_like_count:0,has_comment_count:0,has_share_count:0 },
  'collection presence flags distinguish an observed zero from metrics omitted by the source',
);
const storedCover = await queryOne<{ size_bytes: number; bytes: Uint8Array }>(`SELECT size_bytes,bytes FROM creator_cover_assets WHERE platform_item_id=?`, [works[0].aweme_id]);
assert.equal(Number(storedCover?.size_bytes), managedCover.byteLength);
assert.deepEqual(Buffer.from(storedCover?.bytes || []), managedCover, 'validated cover bytes must persist idempotently');

await sync({ ...currentPayload, snapshot_id: 'snapshot-invalid-number', contents: [{ ...works[0], aweme_id: Number('739000000000000001') }] });
const invalidLog = await queryOne<{ summary_json: string }>('SELECT summary_json FROM douyin_sync_logs WHERE account_id=? AND snapshot_id=?', [douyinAccount.id, 'snapshot-invalid-number']);
assert.equal(JSON.parse(String(invalidLog?.summary_json)).rejected_reasons.invalid_id_type, 1);

await sync({
  ...currentPayload,
  snapshot_id: 'snapshot-mixed-nonworks',
  contents: [works[0], { music_id: 'music-1', title: 'music', metrics: {} }, { module: 'manifest', title: 'module', metrics: {} }],
  raw_records: [{ response_json: { aweme_list: [{ ...works[1], aweme_id: 'raw-recursive-work' }] } }],
});
const mixedLog = await queryOne<{ summary_json: string }>('SELECT summary_json FROM douyin_sync_logs WHERE account_id=? AND snapshot_id=?', [douyinAccount.id, 'snapshot-mixed-nonworks']);
const mixedSummary = JSON.parse(String(mixedLog?.summary_json));
assert.equal(mixedSummary.normalized_success_count, 1);
assert.equal(mixedSummary.rejected_reasons.missing_aweme_id, 2);

const creatorIds = await queryAll<{ platform_item_id: string }>(`SELECT platform_item_id FROM creator_content_items WHERE account_id=(SELECT creator_account_id FROM douyin_accounts WHERE id=?) ORDER BY platform_item_id`, [douyinAccount.id]);
const douyinIds = await queryAll<{ aweme_id: string; content_id: number | null }>('SELECT aweme_id,content_id FROM douyin_works WHERE account_id=? ORDER BY aweme_id', [douyinAccount.id]);
assert.deepEqual(creatorIds.map(row => String(row.platform_item_id)), douyinIds.map(row => String(row.aweme_id)), 'creator_content_items and douyin_works ID sets must match');
assert(douyinIds.filter(row => String(row.aweme_id).startsWith('739')).every(row => Number(row.content_id) > 0), 'v2.10.2 works must link content_id');
assert(!douyinIds.some(row => ['music-1', 'manifest'].includes(String(row.aweme_id))));
assert(!douyinIds.some(row => String(row.aweme_id) === 'raw-recursive-work'), 'v2.10.2 must not recurse raw_records');

await execute(`UPDATE douyin_accounts SET nickname=?,avatar=?,fans_count=?,following_count=?,works_count=?,total_likes=? WHERE douyin_uid=?`, ['旧昵称', 'https://example.invalid/old.jpg', 100, 50, 40, 1000, 'contract-account']);
await sync({ ...currentPayload, snapshot_id: 'snapshot-account-unavailable', account: { platform_uid: 'contract-account', nickname: '', avatar: '', metadata_observed: { nickname: false, avatar: false, fans_count: false, following_count: false, works_count: false, total_likes: false } } });
const preserved = await queryOne<{ nickname: string; avatar: string; fans_count: number; following_count: number; works_count: number; total_likes: number }>('SELECT nickname,avatar,fans_count,following_count,works_count,total_likes FROM douyin_accounts WHERE douyin_uid=?', ['contract-account']);
assert.deepEqual(preserved, { nickname: '旧昵称', avatar: 'https://example.invalid/old.jpg', fans_count: 100, following_count: 50, works_count: 40, total_likes: 1000 }, 'unavailable metadata must preserve existing values');
await sync({ ...currentPayload, snapshot_id: 'snapshot-account-observed-zero', account: { platform_uid: 'contract-account', nickname: '新昵称', avatar: 'https://example.invalid/new.jpg', fans_count: 0, metadata_observed: { nickname: true, avatar: true, fans_count: true, following_count: false, works_count: false, total_likes: false } } });
const updated = await queryOne<{ nickname: string; avatar: string; fans_count: number; following_count: number; works_count: number; total_likes: number }>('SELECT nickname,avatar,fans_count,following_count,works_count,total_likes FROM douyin_accounts WHERE douyin_uid=?', ['contract-account']);
assert.deepEqual(updated, { nickname: '新昵称', avatar: 'https://example.invalid/new.jpg', fans_count: 0, following_count: 50, works_count: 40, total_likes: 1000 }, 'observed metadata, including zero, must update without clearing unavailable values');
await execute(`UPDATE douyin_accounts SET creator_account_id=0 WHERE douyin_uid=?`, ['contract-account']);
await sync({ ...currentPayload, snapshot_id: 'snapshot-repair-creator-link' });
const repairedLink = await queryOne<{ creator_account_id: number }>('SELECT creator_account_id FROM douyin_accounts WHERE douyin_uid=?', ['contract-account']);
assert.equal(Number(repairedLink?.creator_account_id), 1, 'internal creator_account_id must always be repaired independently from metadata availability');

console.log('v2.10.2 server contract tests passed: V1 signed envelope; 12/12 normalized; managed cover persisted; snapshot idempotent x10; numeric IDs and non-work objects rejected; dual-table IDs consistent; unavailable account metadata preserved.');
} finally {
  try { closeDatabase(); } finally { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
}
  }),
  60_000,
);
