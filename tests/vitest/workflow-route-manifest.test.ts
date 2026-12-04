import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const workflowModules = [
  'shadow.ts',
  'production.ts',
  'review-threads.ts',
  'shooting.ts',
  'publishing.ts',
  'comments.ts',
];
const expectedRoutes = [
  "GET /shadow-logs",
  "GET /shadow-analytics",
  "GET /shadow-decisions",
  "GET /production",
  "GET /production/create-request/:requestId",
  "POST /production",
  "GET /production/:id",
  "PUT /production/:id",
  "DELETE /production/:id",
  "GET /production/:id/history",
  "GET /production/:id/source-snapshot",
  "GET /production/:id/review-threads",
  "GET /production/:id/review-threads/requests/:requestId",
  "POST /production/:id/review-threads",
  "GET /production/:id/review-threads/:threadId/replies/requests/:requestId",
  "POST /production/:id/review-threads/:threadId/replies",
  "GET /production/:id/review-threads/:threadId/status-requests/:requestId",
  "PATCH /production/:id/review-threads/:threadId/status",
  "GET /shooting",
  "GET /shooting/create-request/:requestId",
  "GET /shooting/:id",
  "POST /shooting/:id/archive-sync",
  "GET /shooting/:id/versions",
  "PUT /shooting/:id",
  "DELETE /shooting/:id",
  "POST /shooting",
  "POST /publishing/douyin/reconcile",
  "GET /publishing/:id/douyin-candidates",
  "PUT /publishing/:id/douyin-link",
  "GET /publishing/:id",
  "POST /publishing/:id/archive-sync",
  "GET /publishing",
  "POST /publishing",
  "GET /publishing/create-request/:requestId",
  "GET /publishing/:id/versions",
  "PUT /publishing/:id",
  "DELETE /publishing/:id",
  "GET /comments",
  "POST /comments",
  "DELETE /comments/:id"
];

test('workflow route methods and paths remain unchanged and ordered', () => {
  const actualRoutes = workflowModules.flatMap((file) => {
    const source = readFileSync(new URL('../../api/routes/workflow/' + file, import.meta.url), 'utf8');
    const routePattern = /router\.(get|post|put|patch|delete)\s*\(\s*'([^'\n]+)'/g;
    return [...source.matchAll(routePattern)].map(([, method, routePath]) => method.toUpperCase() + ' ' + routePath);
  });
  expect(actualRoutes).toEqual(expectedRoutes);
  const aggregator = readFileSync(new URL('../../api/routes/workflow.ts', import.meta.url), 'utf8');
  const noStoreIndex = aggregator.indexOf('router.use(noStoreResponse);');
  const responseNormalizationIndex = aggregator.indexOf('router.use((_req, res, next) => {');
  const routeMountIndex = aggregator.indexOf(
    'router.use(shadowRoutes, productionRoutes, reviewThreadRoutes, shootingRoutes, publishingRoutes, commentRoutes)',
  );
  expect(noStoreIndex).toBeGreaterThanOrEqual(0);
  expect(responseNormalizationIndex).toBeGreaterThan(noStoreIndex);
  expect(routeMountIndex).toBeGreaterThan(responseNormalizationIndex);
  for (const file of workflowModules) {
    const source = readFileSync(new URL('../../api/routes/workflow/' + file, import.meta.url), 'utf8');
    expect(source).toContain('createAsyncRouter');
  }
});
