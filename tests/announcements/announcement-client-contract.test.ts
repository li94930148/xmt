import assert from 'node:assert/strict';
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementCreateRequestStatus,
  getAnnouncements,
  updateAnnouncement,
} from '../../src/api/announcements.js';

const originalFetch = globalThis.fetch;
const captured: Array<{ url: string; init?: RequestInit }> = [];

try {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return new Response(JSON.stringify({ message: 'simulated uncertain delete' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  await assert.rejects(deleteAnnouncement(42), (error: Error & { status?: number }) => {
    assert.equal(error.status, 503, 'the DELETE status is preserved for outcome classification');
    return true;
  });

  captured.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  assert.deepEqual(await getAnnouncements(), [], 'a valid empty list is distinguishable from a malformed response');
  assert.equal(captured[0]?.init?.cache, 'no-store', 'authoritative recovery reads bypass cache');

  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  assert.deepEqual(await getAnnouncements(), [], 'standard success envelopes are unwrapped');

  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, message: '公告创建成功', data: { id: 7, idempotent_replay: false } }), { status: 201, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  assert.deepEqual(await createAnnouncement({ content: 'contract' }, 'b0122334-4556-4788-899a-bbccddeeff00'), {
    id: 7,
    idempotent_replay: false,
    message: '公告创建成功',
  });

  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, message: '公告更新成功' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  assert.deepEqual(await updateAnnouncement(7, { pinned: true }), { message: '公告更新成功' });

  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: { state: 'committed', announcementId: 7 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  assert.deepEqual(await getAnnouncementCreateRequestStatus('b0122334-4556-4788-899a-bbccddeeff00'), {
    state: 'committed',
    announcementId: 7,
  });

  globalThis.fetch = (async () => new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  await assert.rejects(getAnnouncements(), /公告列表数据格式无效/, 'a malformed list must not be treated as proof that a target is absent');

  console.log('Announcement client contract passed: DELETE status preservation and fail-closed no-store list verification.');
} finally {
  globalThis.fetch = originalFetch;
}
