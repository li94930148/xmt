import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const servicesDirectory = resolve(process.cwd(), 'api/services');
const serviceModules = [
  'retrospectives/common.ts',
  'retrospectives/read.ts',
  'retrospectives/mutations.ts',
  'retrospectives/metrics.ts',
  'retrospectives/export.ts',
];
const publicFunctions = [
  'listRetroTemplates',
  'createRetroTemplate',
  'listRetrospectives',
  'getHomeRetrospectiveSummary',
  'getHomeMyRetroActionSummary',
  'listMyRetroActions',
  'listRetrospectiveDailyRisks',
  'getRetrospectiveCreateRequestStatus',
  'createRetrospective',
  'getRetrospectiveDetail',
  'exportRetrospective',
  'getRetrospectiveUpdateRequestStatus',
  'updateRetrospective',
  'generateRetrospectiveSnapshot',
  'publishRetrospective',
  'archiveRetrospective',
  'createRetroAction',
  'getRetroActionCreateRequestStatus',
  'getRetroActionUpdateRequestStatus',
  'updateRetroAction',
];

describe('retrospective service modules', () => {
  it.each(serviceModules)('%s stays within the 800-line boundary', (modulePath) => {
    const source = readFileSync(resolve(servicesDirectory, modulePath), 'utf8');
    expect(source.split('\n').length - 1).toBeLessThanOrEqual(800);
  });

  it('keeps the existing public service functions on the legacy entrypoint', () => {
    const entrypoint = readFileSync(resolve(servicesDirectory, 'retrospectives.ts'), 'utf8');
    for (const name of publicFunctions) {
      expect(entrypoint).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(entrypoint).toContain('RetrospectiveServiceError');
  });
});
