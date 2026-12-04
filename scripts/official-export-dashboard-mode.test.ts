import { describe, expect, test } from 'vitest';
import { officialDashboardMode, officialReconciliationSummary, reconcileOfficialMetric } from '../api/services/douyinDataCenter.js';


describe('official export dashboard mode', () => {
  test.each([
    [undefined, 'official_preferred'],
    ['existing_only', 'existing_only'],
    ['shadow_compare', 'shadow_compare'],
    ['official_preferred', 'official_preferred'],
    ['unsafe-value', 'official_preferred'],
  ])('resolves mode %s to %s', (value, expected) => {
    expect(officialDashboardMode(value)).toBe(expected);
  });

  test.each([
    [1, 1, 'matched'],
    [1, 2, 'different'],
    [1, null, 'existing_only'],
    [null, 1, 'official_only'],
    [null, null, 'not_comparable'],
  ])('classifies official/existing metric pair (%s, %s)', (existing, official, expected) => {
    expect(reconcileOfficialMetric(existing, official)).toBe(expected);
  });

  test('returns comparable and unavailable reconciliation summaries', () => {
    expect(officialReconciliationSummary(1, 2)).toEqual({ comparable: true, status: 'different' });
    expect(officialReconciliationSummary(1, null)).toEqual({ comparable: false, status: 'existing_only' });
  });
});
