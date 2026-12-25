import assert from 'node:assert/strict';
import { getKanbanTopicDestination } from '../../src/platform/kanban-navigation';
import { describe, it } from 'vitest';

describe('kanban topic navigation', () => {
  it('uses linked stage record IDs and handles missing stage records', async () => {
  const shooting = await getKanbanTopicDestination(
    { id: 17, status: 'shooting' },
    {
      getProduction: async () => ({ data: [] }),
      getShooting: async (topicId) => {
        assert.equal(topicId, 17);
        return { data: [{ id: 204 }] };
      },
      getPublishing: async () => ({ data: [] }),
    },
  );
  assert.equal(shooting, '/shooting/204', '拍摄详情必须使用拍摄记录 ID');

  const publishing = await getKanbanTopicDestination(
    { id: 19, status: 'publishing' },
    {
      getProduction: async () => ({ data: [] }),
      getShooting: async () => ({ data: [] }),
      getPublishing: async (topicId) => {
        assert.equal(topicId, 19);
        return { data: [{ id: 308 }] };
      },
    },
  );
  assert.equal(publishing, '/publishing/308', '发布详情必须使用发布记录 ID');

  const missingStage = await getKanbanTopicDestination(
    { id: 21, status: 'shooting' },
    { getProduction: async () => ({ data: [] }), getShooting: async () => ({ data: [] }), getPublishing: async () => ({ data: [] }) },
  );
  assert.equal(missingStage, null, '关联环节缺失时不可误用选题 ID 打开详情');

  const production = await getKanbanTopicDestination(
    { id: 23, status: 'production' },
    {
      getProduction: async (topicId) => {
        assert.equal(topicId, 23);
        return { data: [{ id: 412 }] };
      },
      getShooting: async () => ({ data: [] }),
      getPublishing: async () => ({ data: [] }),
    },
  );
  assert.equal(production, '/production/412', '创作详情必须使用创作记录 ID');

  const missingProduction = await getKanbanTopicDestination(
    { id: 24, status: 'production' },
    { getProduction: async () => ({ data: [] }), getShooting: async () => ({ data: [] }), getPublishing: async () => ({ data: [] }) },
  );
  assert.equal(missingProduction, null, '缺少创作记录时不能把选题 ID 当成创作 ID');
  });
});
