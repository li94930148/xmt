import { afterEach, describe, expect, test } from 'vitest';
import { canonicalizeDouyinWorks } from '../api/services/canonicalWorks.js';

const base = { account_id: 1, play_count: 10, like_count: 2, comment_count: 1, share_count: 0, collect_count: 0, completion_rate: 0, publish_time: '2026-01-01T00:00:00.000Z', title: '同一作品' };
const originalTimezone = process.env.TZ;
afterEach(() => {
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
});

describe('canonical Douyin works', () => {
  test('combines duplicate source rows and retains the strongest cover and metrics', () => {
    const rows = [
      { ...base, id: 1, aweme_id: 'abc123', cover_url: '', updated_at: '2026-01-01T00:00:00.000Z' },
      { ...base, id: 2, aweme_id: 'different456', play_count: 20, cover_url: 'https://cdn.example.test/cover.webp', updated_at: '2026-01-02T00:00:00.000Z' },
      { ...base, id: 3, aweme_id: 'third789', publish_time: '2026-01-02T00:00:00.000Z', cover_url: 'https://cdn.example.test/other.webp' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0];
    const canonical = canonicalizeDouyinWorks(rows);
    expect(canonical).toHaveLength(2);
    expect(canonical[0]).toMatchObject({ canonical_source_count: 2, cover_url: 'https://cdn.example.test/cover.webp', play_count: 20 });
    expect(canonical[0].cover_candidates).toEqual(['https://cdn.example.test/cover.webp']);
  });

  test('keeps works from separate accounts distinct', () => {
    const canonical = canonicalizeDouyinWorks([
      { ...base, id: 4, account_id: 1, aweme_id: 'same999' },
      { ...base, id: 5, account_id: 2, aweme_id: 'same999' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0]);
    expect(canonical).toHaveLength(2);
  });

  test('marks fallback collisions and merges exact-title records with equal publish times', () => {
    const fallbackCollision = canonicalizeDouyinWorks([
      { ...base, id: 6, aweme_id: '', title: '无 ID 作品' },
      { ...base, id: 7, aweme_id: '', title: '无 ID 作品' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0]);
    expect(fallbackCollision).toHaveLength(1);
    expect(fallbackCollision[0].canonical_collision).toBe(true);

    const differentAweme = canonicalizeDouyinWorks([
      { ...base, id: 8, aweme_id: 'one111', title: '相同标题' },
      { ...base, id: 9, aweme_id: 'two222', title: '相同标题' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0]);
    expect(differentAweme).toHaveLength(1);

    const reusedTitle = canonicalizeDouyinWorks([
      { ...base, id: 10, aweme_id: 'one111' },
      { ...base, id: 11, aweme_id: 'two222', publish_time: '2026-01-01T00:00:01.000Z' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0]);
    expect(reusedTitle).toHaveLength(2);
  });

  test.each(['UTC', 'America/New_York', 'Asia/Tokyo'])('deduplicates equivalent Beijing timestamps in %s', (timezone) => {
    process.env.TZ = timezone;
    const equivalentBeijingTimes = canonicalizeDouyinWorks([
      { ...base, id: 12, aweme_id: 'naive-time', publish_time: '2026-01-01 08:00:00' },
      { ...base, id: 13, aweme_id: 'offset-time', publish_time: '2026-01-01T08:00:00+08:00' },
    ] as Parameters<typeof canonicalizeDouyinWorks>[0]);
    expect(equivalentBeijingTimes).toHaveLength(1);
  });
});
