import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import * as Y from 'yjs';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('collaboration document access policy contract', async () => {
  await withSanitizedTestEnvironment(async () => {
const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-collaboration-access-'));
let closeDatabase: (() => void) | undefined;

try {
process.env.XMT_DB_PATH = path.join(tempDirectory, 'collaboration-access.test.db');
const { initDatabase, closeDatabase: closeDatabaseConnection } = await import('../../api/database/db.js');
closeDatabase = closeDatabaseConnection;
const { execute, executeInsert } = await import('../../api/database/utils.js');
const { collaborationAccessPolicy, parseCollaborationRoom } = await import('../../api/collaboration/access/CollaborationAccessPolicy.js');
const { joinRoom, handleDocumentUpdate, handleAwarenessUpdate, handleTyping } = await import('../../api/collaboration/core/roomManager.js');
const { getDocLock, getLockEvents, releaseLock, setDocLocked } = await import('../../api/collaboration/control/collaborationGuard.js');

await initDatabase();

await setDocLocked('production:lock-persistence', '审核中', '7');
assert.deepEqual(await getDocLock('production:lock-persistence'), {
  docId: 'production:lock-persistence',
  reason: '审核中',
  lockedAt: (await getDocLock('production:lock-persistence'))?.lockedAt,
});
assert.equal((await getLockEvents('production:lock-persistence', 1)).length, 1);
assert.equal(await releaseLock('production:lock-persistence', '7'), true);
assert.equal(await getDocLock('production:lock-persistence'), null);
assert.equal((await getLockEvents('production:lock-persistence', 500))[0]?.action, 'unlocked');

const ownerId = await executeInsert(`INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,?,?)`, ['collaboration-owner', 'unused', 'owner@example.invalid', 'member', 'Owner', 1, 0]);
const outsiderId = await executeInsert(`INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,?,?)`, ['collaboration-outsider', 'unused', 'outsider@example.invalid', 'restricted', 'Outsider', 1, 0]);
const participantId = await executeInsert(`INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,?,?)`, ['collaboration-participant', 'unused', 'participant@example.invalid', 'member', 'Participant', 1, 0]);
await execute(`INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'editor'`, [ownerId]);
await execute(`INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'editor'`, [outsiderId]);
const readRole = await executeInsert(`INSERT INTO roles (code, name) VALUES (?, ?)`, ['collaboration-readonly', 'Readonly']);
await execute(`INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = 'production:view'`, [readRole]);
await execute(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`, [participantId, readRole]);
const adminId = await executeInsert(`INSERT INTO users (username,password,role,enabled,force_change_password) VALUES (?,?,?,?,?)`, ['collaboration-admin', 'unused', 'admin', 1, 0]);
const directorId = await executeInsert(`INSERT INTO users (username,password,role,enabled,force_change_password) VALUES (?,?,?,?,?)`, ['collaboration-director', 'unused', 'director', 1, 0]);
await execute(`INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'admin'`, [adminId]);
await execute(`INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = 'director'`, [directorId]);
const topicId = await executeInsert(`INSERT INTO topics (title,description,platform,creator_id,status) VALUES (?,?,?,?,?)`, ['协作授权', '', 'douyin', ownerId, 'pending']);
const productionId = await executeInsert(`INSERT INTO production (topic_id,version,content,status,operator_id) VALUES (?,?,?,?,?)`, [topicId, 1, '', 'draft', participantId]);
const shootingId = await executeInsert(`INSERT INTO shooting (topic_id,status,operator_id) VALUES (?,?,?)`, [topicId, 'planned', ownerId]);

const owner = { id: ownerId, role: 'member', enabled: true } as never;
const outsider = { id: outsiderId, role: 'restricted', enabled: true } as never;
const participant = { id: participantId, role: 'member', enabled: true } as never;
const disabledOwner = { id: ownerId, role: 'member', enabled: false } as never;
const unassignedEditor = { id: outsiderId, role: 'editor', enabled: true } as never;

assert.deepEqual(parseCollaborationRoom(`production:${productionId}`), { kind: 'production', id: productionId, roomId: `production:${productionId}` });
assert.equal(parseCollaborationRoom('production:0'), null);
assert.equal(parseCollaborationRoom('topic:1'), null);
assert.equal(await collaborationAccessPolicy.canViewDocument(owner, `production:${productionId}`), true);
await (await import('../../api/database/utils.js')).execute('UPDATE production SET version = ? WHERE id = ?', ['v1.0', productionId]);
assert.deepEqual(parseCollaborationRoom(`production:${productionId}@v1.0`), { kind: 'production', id: productionId, roomId: `production:${productionId}@v1.0`, version: 'v1.0' });
assert.equal(await collaborationAccessPolicy.canEditDocument(owner, `production:${productionId}@v1.0`), true);
assert.equal(await collaborationAccessPolicy.canEditDocument(owner, `production:${productionId}@v2.0`), false);
assert.equal(await collaborationAccessPolicy.canEditDocument(owner, `production:${productionId}`), true);
assert.equal(await collaborationAccessPolicy.canViewDocument(owner, `shooting:${shootingId}`), true);
assert.equal(await collaborationAccessPolicy.canViewDocument(outsider, `production:${productionId}`), false);
assert.equal(await collaborationAccessPolicy.canEditDocument(outsider, `shooting:${shootingId}`), false);
assert.equal(await collaborationAccessPolicy.canEditDocument(unassignedEditor, `production:${productionId}`), false);
await execute('UPDATE users SET role = ? WHERE id = ?', ['editor', outsiderId]);
assert.equal(await collaborationAccessPolicy.canViewDocument(outsider, `production:${productionId}`), true,
  'collaboration uses the current primary role and the same global editor view scope as HTTP');
assert.equal(await collaborationAccessPolicy.canEditDocument(outsider, `production:${productionId}`), true,
  'a granted editor can collaborate on content beyond their own assignment');
await execute('UPDATE users SET role = ? WHERE id = ?', ['restricted', outsiderId]);
assert.equal(await collaborationAccessPolicy.canViewDocument(unassignedEditor, `production:${productionId}`), false,
  'the original socket role cannot override the new primary-role record scope');
assert.equal(await collaborationAccessPolicy.canViewDocument(participant, `production:${productionId}`), true);
assert.equal(await collaborationAccessPolicy.canEditDocument(participant, `production:${productionId}`), false);
assert.equal(await collaborationAccessPolicy.canViewDocument(disabledOwner, `production:${productionId}`), false);
await execute('UPDATE users SET enabled = 0 WHERE id = ?', [ownerId]);
assert.equal(await collaborationAccessPolicy.canViewDocument(owner, `production:${productionId}`), false,
  'a previously enabled socket identity cannot bypass a persisted account suspension');
await execute('UPDATE users SET enabled = 1 WHERE id = ?', [ownerId]);
assert.equal(await collaborationAccessPolicy.canViewDocument(owner, 'production:999999'), false);
assert.equal(await collaborationAccessPolicy.canViewDocument(undefined, `production:${productionId}`), false);
assert.equal(await collaborationAccessPolicy.canManageDocument({ id: adminId, role: 'admin', enabled: true } as never, `production:${productionId}`), true);
assert.equal(await collaborationAccessPolicy.canManageDocument({ id: directorId, role: 'director', enabled: true } as never, `production:${productionId}`), true);
assert.equal(await collaborationAccessPolicy.canManageDocument(owner, `production:${productionId}`), false);

const broadcasts: Array<{ event: string; payload: unknown }> = [];
const fakeIo = { to: () => ({ emit: (event: string, payload: unknown) => broadcasts.push({ event, payload }) }), in: () => ({ fetchSockets: async () => [] }) } as never;
const emitted: Array<{ event: string; payload: unknown }> = [];
const fakeSocket = {
  id: 'collaboration-policy-test-socket', data: { user: { ...owner, name: 'Owner' }, auth: { userId: ownerId } },
  join: () => undefined, leave: () => undefined,
  emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
  to: () => ({ emit: (event: string, payload: unknown) => broadcasts.push({ event, payload }) }),
} as never;
const roomId = `production:${productionId}`;
const beforeContent = await (await import('../../api/database/utils.js')).queryOne<{ content: string }>('SELECT content FROM production WHERE id = ?', [productionId]);
await handleDocumentUpdate(fakeIo, fakeSocket, { roomId, update: [] });
await handleAwarenessUpdate(fakeIo, fakeSocket, { roomId, update: [] });
await handleTyping(fakeIo, fakeSocket, { roomId, typing: true });
assert.equal(broadcasts.some((item) => item.event === 'collaboration:update' || item.event === 'collaboration:awareness-update' || item.event === 'collaboration:typing'), false);
assert.equal((await (await import('../../api/database/utils.js')).queryOne<{ content: string }>('SELECT content FROM production WHERE id = ?', [productionId]))?.content, beforeContent?.content);
const deniedEvents: string[] = [];
const deniedSocket = { ...fakeSocket, id: 'collaboration-denied-socket', data: { user: { ...outsider, name: 'Outsider' }, auth: { userId: outsiderId } }, emit: (event: string) => deniedEvents.push(event) } as never;
const deniedLockBroadcastsBefore = broadcasts.filter((item) => item.event === 'collaboration:doc-locked').length;
await joinRoom(fakeIo, deniedSocket, { roomId, user: { id: ownerId, name: 'forged owner', role: 'admin', color: '#000' } });
assert.equal(Boolean((deniedSocket.data.collaborationRooms as Set<string> | undefined)?.has(roomId)), false);
assert.equal(deniedEvents.includes('collaboration:conflict-detected'), true);
const anonymousSocket = { ...fakeSocket, id: 'collaboration-anonymous-socket', data: {}, emit: () => undefined } as never;
await joinRoom(fakeIo, anonymousSocket, { roomId, user: { id: ownerId, name: 'Owner', role: 'member', color: '#000' } });
assert.equal(Boolean((anonymousSocket.data.collaborationRooms as Set<string> | undefined)?.has(roomId)), false);
const disabledReconnect = { ...fakeSocket, id: 'collaboration-disabled-reconnect', data: { user: { ...disabledOwner, name: 'Disabled' }, auth: { userId: ownerId } }, emit: () => undefined } as never;
await joinRoom(fakeIo, disabledReconnect, { roomId, user: { id: ownerId, name: 'Disabled', role: 'member', color: '#000' } });
assert.equal(Boolean((disabledReconnect.data.collaborationRooms as Set<string> | undefined)?.has(roomId)), false);
await joinRoom(fakeIo, fakeSocket, { roomId, user: { id: outsiderId, name: 'forged', role: 'admin', color: '#000' } });
assert.equal((fakeSocket.data.collaborationRooms as Set<string>).has(roomId), true);
assert.equal(emitted.some((item) => item.event === 'collaboration:sync'), true);
assert.equal(broadcasts.some((item) => item.event === 'collaboration:user-joined' && (item.payload as { user: { id: number; role: string } }).user.id === ownerId), true);
const updateDoc = new Y.Doc();
updateDoc.getText('content').insert(0, '已确认保存');
const acknowledgements: Array<{ ok: boolean; version?: number; code?: string }> = [];
await handleDocumentUpdate(fakeIo, fakeSocket, {
  roomId,
  update: Array.from(Y.encodeStateAsUpdate(updateDoc)),
}, (acknowledgement) => acknowledgements.push(acknowledgement));
assert.equal(acknowledgements.length, 1);
assert.equal(acknowledgements[0]?.ok, true);
assert.ok((acknowledgements[0]?.version || 0) > 0);
updateDoc.destroy();
const notJoinedSocket = {
  ...fakeSocket,
  id: 'collaboration-not-joined-socket',
  data: { user: { ...owner, name: 'Owner' }, auth: { userId: ownerId } },
} as never;
const deniedAcknowledgements: Array<{ ok: boolean; code?: string }> = [];
await handleDocumentUpdate(fakeIo, notJoinedSocket, { roomId, update: [0] }, (acknowledgement) => deniedAcknowledgements.push(acknowledgement));
assert.deepEqual(deniedAcknowledgements, [{ ok: false, code: 'ROOM_NOT_JOINED', reason: 'Join the room before editing' }]);
assert.equal(broadcasts.filter((item) => item.event === 'collaboration:doc-locked').length, deniedLockBroadcastsBefore, 'an unauthorized update must not broadcast a false room lock');
await joinRoom(fakeIo, fakeSocket, { roomId: 'production:not-a-number', user: { id: ownerId, name: 'Owner', role: 'member', color: '#000' } });
assert.equal((fakeSocket.data.collaborationRooms as Set<string>).has('production:not-a-number'), false);

console.log('collaboration access policy tests passed');
} finally {
  closeDatabase?.();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
  });
});
