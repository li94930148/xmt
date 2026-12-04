import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';

import { CreatorDatabase } from '../agent/core/database/creatorDatabase.ts';
import { canonicalJson, canonicalJsonHash } from '../agent/core/database/sqliteValues.ts';
import { QUEUE_POLICY, UploadQueueScheduler, retryAt } from '../agent/core/uploader/queueScheduler.ts';

test('official export queue deduplication, lease recovery, retry and receipt contracts', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'xmt-queue-'));
    try {
      const db = new CreatorDatabase(path.join(root, 'agent.db'));
      let scheduler: { stop: () => void } | undefined;
      try {
        const payloadJson = canonicalJson('canonical_payload_json', {
          schema_version: 2,
          datasets: { content_metrics: [] },
          quality: { warnings: [] },
        });
        const base = {
          batch_id: '11111111-1111-4111-8111-111111111111',
          platform: 'douyin',
          platform_account_id: 'account',
          source_file_sha256: 'a'.repeat(64),
          parser_version: 'v1',
          payload_json: payloadJson,
          payload_sha256: canonicalJsonHash(payloadJson),
        };

        const one = db.enqueueUpload(base);
        assert(one.created);
        assert.deepEqual(db.parseUploadPayload(db.uploadJob(one.job_id)!), JSON.parse(payloadJson));
        assert(!db.enqueueUpload(base).created);
        assert.equal(db.claimNextUpload()?.job_id, one.job_id);
        assert.equal(db.recoverUploading(0), 1);

        const retry = db.claimNextUpload();
        assert(retry);
        db.failUpload(retry.job_id, 'retryable_failed', 'HTTP_429', 'x\nsecret=redacted', retryAt(1, 0, () => 1));
        assert.equal(db.claimNextUpload(new Date(1).toISOString()), undefined);
        assert(retryAt(99, 0, () => 1) <= new Date(QUEUE_POLICY.maxDelayMs * 1.2).toISOString());

        let sent = 0;
        scheduler = new UploadQueueScheduler(db, async () => {
          sent += 1;
          return { ok: true };
        });
        db.failUpload(retry.job_id, 'retryable_failed', 'NETWORK_ERROR', 'offline', new Date(0).toISOString());
        await scheduler.flush();
        assert.equal(sent, 1);
        assert.equal(db.claimNextUpload(), undefined);
      } finally {
        scheduler?.stop();
        db.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
}, 60_000);
