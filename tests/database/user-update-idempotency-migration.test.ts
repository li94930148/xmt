import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createClient } from '@libsql/client';
import { userUpdateIdempotencyMigration } from '../../api/database/migrations/039_user_update_idempotency.js';
import { userUpdateIdentityOutcomeMigration } from '../../api/database/migrations/073_user_update_identity_outcome.js';

import { test } from 'vitest';

test("user update idempotency migration contract", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-user-update-migration-'));
  const client = createClient({ url: `file:${path.join(directory, 'legacy.db')}` });

  try {
    await client.execute(`CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member'
    )`);
    await client.execute({ sql: 'INSERT INTO users(username,role) VALUES(?,?)', args: ['existing-user', 'member'] });

    await userUpdateIdempotencyMigration.up(client);
    await userUpdateIdempotencyMigration.up(client);
    const legacy = await client.execute('SELECT id,username,role FROM users WHERE id=1');
    assert.deepEqual(legacy.rows[0], { id: 1, username: 'existing-user', role: 'member' }, 'the additive migration preserves existing accounts');

    const requestId = 'b01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a50';
    await client.execute({
      sql: `INSERT INTO user_update_request_keys(client_request_id,actor_id,target_user_id,request_fingerprint)
        VALUES(?,?,?,?)`,
      args: [requestId, 7, 1, 'opaque-fingerprint'],
    });
    await assert.rejects(client.execute({
      sql: `INSERT INTO user_update_request_keys(client_request_id,actor_id,target_user_id,request_fingerprint)
        VALUES(?,?,?,?)`,
      args: [requestId, 7, 1, 'different-payload'],
    }), /UNIQUE constraint failed/i, 'request keys cannot be rebound to a different payload');
    await userUpdateIdentityOutcomeMigration.up(client);
    await userUpdateIdentityOutcomeMigration.up(client);
    const legacyOutcome = await client.execute(
      'SELECT identity_changed FROM user_update_request_keys WHERE client_request_id=?',
      [requestId],
    );
    assert.equal(legacyOutcome.rows[0]?.identity_changed, null, 'the additive migration preserves older replay records with unknown outcomes');
    await assert.rejects(client.execute({
      sql: `INSERT INTO user_update_request_keys(client_request_id,actor_id,target_user_id,request_fingerprint,identity_changed)
        VALUES(?,?,?,?,?)`,
      args: ['c01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a50', 7, 1, 'bad-outcome', 2],
    }), /CHECK constraint failed/i, 'identity outcome is constrained to a boolean value');
    await client.execute({
      sql: `INSERT INTO user_update_request_keys(client_request_id,actor_id,target_user_id,request_fingerprint,identity_changed)
        VALUES(?,?,?,?,?)`,
      args: ['d01a2c3d-4e5f-4678-8a9b-0c1d2e3f4a50', 7, 1, 'identity-change', 1],
    });
    await client.execute('DELETE FROM users WHERE id=1');
    const tombstone = await client.execute(
      'SELECT actor_id,target_user_id,request_fingerprint FROM user_update_request_keys WHERE client_request_id=?',
      [requestId],
    );
    assert.deepEqual(tombstone.rows[0], { actor_id: 7, target_user_id: 1, request_fingerprint: 'opaque-fingerprint' }, 'request replay history survives target deletion');
    console.log('user update idempotency migration test passed');
  } finally {
    client.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}, 60_000);
