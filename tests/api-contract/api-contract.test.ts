import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('API contract responses, topics v1, and OpenAPI document remain consistent', async () =>
  withSanitizedTestEnvironment(async () => {
const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-api-contract-'));
process.env.XMT_DB_PATH = path.join(tempDirectory, 'api-contract.test.db');
process.env.JWT_SECRET = 'api-contract-test-secret';

const { initDatabase, closeDatabase } = await import('../../api/database/db.js');
const { execute, executeInsert } = await import('../../api/database/utils.js');
const { requestId } = await import('../../api/middleware/request-id.js');
const { sendSuccess, sendV1Error, sendV1Success } = await import('../../api/utils/response.js');
const { apiErrorSchema, apiSuccessSchema } = await import('../../shared/schema/error.schema.js');
const { SqliteTopicRepository } = await import('../../api/modules/topics/topics.sqlite-repository.js');
const { TopicService } = await import('../../api/modules/topics/topics.service.js');
const { TopicController } = await import('../../api/modules/topics/topics.controller.js');
const { currentTopicPolicy } = await import('../../api/modules/topics/topics.policy.js');
const { createV1TopicsRouter } = await import('../../api/modules/topics/topics.routes.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { generateOpenApiDocument } = await import('../../api/openapi.js');
const { z } = await import('zod');

await initDatabase();

function startApp() {
  const repository = new SqliteTopicRepository();
  const service = new TopicService({
    repository,
    policy: currentTopicPolicy,
    notify: () => undefined,
    broadcast: () => undefined,
  });
  const app = express();
  app.use(requestId);
  app.use(express.json());
  app.get('/contract/success', (req, res) => sendV1Success(req, res, { ok: true }, { page: 1, limit: 10, total: 1 }));
  app.get('/contract/success-with-legacy-fields', (_req, res) => sendSuccess(
    res,
    { message: 'done', id: 7 },
    'done',
    201,
    { id: 7, legacy_marker: 'kept' },
  ));
  app.get('/contract/error', (req, res) => sendV1Error(req, res, {
    code: 'VALIDATION_ERROR',
    message: '测试错误',
    details: { field: 'title' },
  }, 400));
  app.use('/api/v1/topics', createV1TopicsRouter(new TopicController(service)));
  return app.listen(0, '127.0.0.1');
}

async function responseAndRequestIdTests(baseUrl: string) {
  const suppliedId = 'api-contract-supplied-id';
  const successResponse = await fetch(`${baseUrl}/contract/success`, {
    headers: { 'X-Request-ID': suppliedId },
  });
  assert.equal(successResponse.headers.get('X-Request-ID'), suppliedId);
  const success = await successResponse.json();
  assert.deepEqual(apiSuccessSchema(z.object({ ok: z.boolean() })).parse(success), {
    success: true,
    data: { ok: true },
    meta: { page: 1, limit: 10, total: 1, requestId: suppliedId },
  });

  const errorResponse = await fetch(`${baseUrl}/contract/error`);
  const generatedId = errorResponse.headers.get('X-Request-ID');
  assert.match(generatedId || '', /^[0-9a-f-]{36}$/);
  const error = apiErrorSchema.parse(await errorResponse.json());
  assert.equal(error.error.code, 'VALIDATION_ERROR');
  assert.equal(error.error.requestId, generatedId);
  assert.deepEqual(error.error.details, { field: 'title' });

  const compatibleSuccessResponse = await fetch(`${baseUrl}/contract/success-with-legacy-fields`);
  assert.equal(compatibleSuccessResponse.status, 201);
  assert.deepEqual(await compatibleSuccessResponse.json(), {
    id: 7,
    legacy_marker: 'kept',
    success: true,
    data: { message: 'done', id: 7 },
    message: 'done',
  });
}

async function topicV1Tests(baseUrl: string) {
  const userId = await executeInsert(
    `INSERT INTO users (username, password, email, role, name, enabled, force_change_password)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['api-contract-user', 'unused', 'contract@example.invalid', 'admin', 'Contract User', 1, 0],
  );
  await execute(
    'INSERT INTO topics (title, description, platform, creator_id, status) VALUES (?, ?, ?, ?, ?)',
    ['Contract Topic', 'API v1', 'douyin', userId, 'pending'],
  );
  const headers = {
    Authorization: `Bearer ${signToken({ userId })}`,
    'X-Request-ID': 'topic-v1-request',
  };

  const listResponse = await fetch(`${baseUrl}/api/v1/topics?search=Contract`, { headers });
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json() as {
    success: boolean;
    data: unknown[];
    meta: { page: number; limit: number; total: number; requestId: string };
  };
  assert.equal(list.success, true);
  assert.equal(list.data.length, 1);
  assert.deepEqual(list.meta, { page: 1, limit: 10, total: 1, requestId: 'topic-v1-request' });

  const missingResponse = await fetch(`${baseUrl}/api/v1/topics/999999`, { headers });
  assert.equal(missingResponse.status, 404);
  const missing = apiErrorSchema.parse(await missingResponse.json());
  assert.equal(missing.error.code, 'RESOURCE_NOT_FOUND');
  assert.equal(missing.error.requestId, 'topic-v1-request');

  const invalidIdResponse = await fetch(`${baseUrl}/api/v1/topics/not-a-number`, { headers });
  assert.equal(invalidIdResponse.status, 400);
  const invalidId = apiErrorSchema.parse(await invalidIdResponse.json());
  assert.equal(invalidId.error.code, 'VALIDATION_ERROR');

  const unauthenticatedResponse = await fetch(`${baseUrl}/api/v1/topics`);
  assert.equal(unauthenticatedResponse.status, 401);
  const unauthenticated = apiErrorSchema.parse(await unauthenticatedResponse.json());
  assert.equal(unauthenticated.error.code, 'AUTH_REQUIRED');
}

function openApiTests() {
  const document = generateOpenApiDocument();
  assert.equal(document.openapi, '3.0.3');
  const monthlySummaryWrite = document.paths['/api/report-summaries/monthly']?.put;
  assert.ok(monthlySummaryWrite);
  assert.ok(monthlySummaryWrite.responses['409']);
  assert.ok(monthlySummaryWrite.responses['404']);
  assert.ok(document.components?.schemas?.ReportSummaryUpdateTargetMissingResponse);
  assert.ok(document.paths['/api/v1/topics']?.get);
  assert.ok(document.paths['/api/v1/topics']?.post);
  assert.ok(document.paths['/api/v1/topics/{id}']?.get);
  assert.ok(document.paths['/api/v1/topics/{id}']?.put);
  const resourceCenterList = document.paths['/api/resource-center/resources']?.get;
  assert.ok(resourceCenterList);
  assert.ok(resourceCenterList.responses['200']);
  assert.ok(document.components?.schemas?.ResourceCenterResourceListResponse);
  const contentTopicAssets = document.paths['/api/resource-center/content-topics']?.get;
  assert.ok(contentTopicAssets);
  assert.ok(contentTopicAssets.responses['200']);
  assert.ok(document.components?.schemas?.ContentTopicAssetsResponse);
  const resourceAuditList = document.paths['/api/resource-center/resources/{id}/audit']?.get;
  assert.ok(resourceAuditList);
  assert.ok(resourceAuditList.responses['200']);
  assert.ok(document.components?.schemas?.ResourceAuditListResponse);
  const topicDimensions = document.paths['/api/topics/{id}/asset-dimensions']?.get;
  assert.ok(topicDimensions);
  assert.ok(topicDimensions.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.equal(topicDimensions.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(topicDimensions.responses['403']);
  assert.ok(topicDimensions.responses['404']);
  assert.ok(document.components?.schemas?.TopicAssetDimensionListResponse);
  const topicDimensionCreate = document.paths['/api/topics/{id}/asset-dimensions']?.post;
  assert.ok(topicDimensionCreate);
  assert.ok(topicDimensionCreate.responses['409']);
  assert.ok(document.components?.schemas?.TopicAssetDimensionCreateResponse);
  const topicDimensionDelete = document.paths['/api/topics/{topicId}/asset-dimensions/{dimensionId}']?.delete;
  assert.ok(topicDimensionDelete);
  assert.ok(topicDimensionDelete.responses['404']);
  const topicResources = document.paths['/api/topics/{id}/resources']?.get;
  assert.ok(topicResources);
  assert.equal(topicResources.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(topicResources.responses['403']);
  assert.ok(document.components?.schemas?.TopicResourceListResponse);
  const topicResourceCreate = document.paths['/api/topics/{id}/resources']?.post;
  assert.ok(topicResourceCreate);
  assert.ok(topicResourceCreate.responses['409']);
  assert.ok(document.components?.schemas?.TopicResourceCreateResponse);
  const topicResourceDelete = document.paths['/api/topics/{topicId}/resources/{resourceId}']?.delete;
  assert.ok(topicResourceDelete);
  assert.ok(topicResourceDelete.responses['404']);
  assert.ok(document.components?.schemas?.TopicResourceDeleteResponse);
  const backupCreate = document.paths['/api/backup/create']?.post;
  assert.ok(backupCreate);
  assert.ok(backupCreate.responses['409']);
  assert.ok(document.components?.schemas?.BackupCreateResponse);
  assert.ok(document.components?.schemas?.BackupErrorResponse);
  const backupStatus = document.paths['/api/backup/create-requests/{requestId}']?.get;
  assert.ok(backupStatus);
  assert.equal(backupStatus.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.BackupCreateRequestStatusResponse);
  const backupList = document.paths['/api/backup/list']?.get;
  assert.ok(backupList);
  assert.equal(backupList.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.BackupFileListResponse);
  const backupInventory = document.paths['/api/backup/inventory']?.get;
  assert.ok(backupInventory);
  assert.equal(backupInventory.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.BackupInventoryResponse);
  assert.ok(document.paths['/api/backup/{name}']?.delete);
  assert.ok(document.paths['/api/backup/download/{name}']?.get?.responses['400']);
  assert.ok(document.paths['/api/backup/download/{source}/{name}']?.get?.responses['404']);
  const homeAttention = document.paths['/api/dashboard/home-attention']?.get;
  assert.ok(homeAttention);
  assert.ok(homeAttention.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(homeAttention.responses['401']);
  assert.ok(homeAttention.responses['500']);
  assert.ok(document.components?.schemas?.HomeAttentionSummary);
  const homeAttentionSchema = document.components?.schemas?.HomeAttentionSummary as { properties?: Record<string, unknown> };
  assert.ok(homeAttentionSchema?.properties?.retrospectives);
  assert.ok(homeAttentionSchema?.properties?.topic_stages, 'the authenticated dashboard aggregate documents bounded pipeline previews');
  assert.ok(homeAttentionSchema?.properties?.my_drafts, 'the authenticated dashboard aggregate documents personal draft tasks');
  const attentionCountsSchema = homeAttentionSchema.properties?.counts as { properties?: Record<string, unknown> };
  assert.ok(attentionCountsSchema?.properties?.stage_time_unknown, 'the dashboard contract distinguishes unknown stage timestamps from confirmed stalled counts');
  const activeSchema = homeAttentionSchema.properties?.active_topics as { properties?: { topics?: { maxItems?: number } } };
  assert.equal(activeSchema?.properties?.topics?.maxItems, 3, 'active topic previews are bounded independently of their exact total');
  assert.ok(document.components?.schemas?.HomeAttentionError);
  const homeActivity = document.paths['/api/dashboard/home-activity']?.get;
  assert.ok(homeActivity);
  assert.ok(homeActivity.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(homeActivity.responses['401']);
  assert.ok(homeActivity.responses['500']);
  assert.ok(document.components?.schemas?.HomeActivitySummary);
  assert.equal(document.paths['/api/v1/auth/login']?.post?.['x-experimental'], true);
  assert.equal(document.paths['/api/v1/auth/refresh']?.post?.['x-experimental'], true);
  assert.equal(document.paths['/api/v1/auth/logout']?.post?.['x-experimental'], true);
  assert.equal(document.paths['/api/v1/auth/sessions']?.get?.['x-experimental'], true);
  const workflowTemplateList = document.paths['/api/workflow-templates']?.get;
  assert.ok(workflowTemplateList);
  assert.ok(workflowTemplateList.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(document.components?.schemas?.WorkflowTemplateListResponse);
  assert.equal(workflowTemplateList.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const workflowApprovalRecords = document.paths['/api/workflow-templates/topic/{topicId}/records']?.get;
  assert.ok(workflowApprovalRecords);
  assert.ok(workflowApprovalRecords.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(document.components?.schemas?.WorkflowApprovalRecordsResponse);
  assert.equal(workflowApprovalRecords.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const productionMaterialDraft = document.paths['/api/productions/{id}/material-draft']?.get;
  assert.ok(productionMaterialDraft);
  assert.ok(productionMaterialDraft.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.equal(productionMaterialDraft.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.ProductionMaterialDraftResponse);
  const productionMaterialDraftUpdate = document.paths['/api/productions/{id}/material-draft']?.put;
  assert.ok(productionMaterialDraftUpdate);
  assert.ok(productionMaterialDraftUpdate.responses['409']);
  assert.ok(productionMaterialDraftUpdate.responses['423']);
  const productionMaterialInsertions = document.paths['/api/productions/{id}/material-draft/resources']?.post;
  assert.ok(productionMaterialInsertions);
  assert.ok(productionMaterialInsertions.requestBody);
  assert.equal(productionMaterialInsertions.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.ProductionMaterialResourceInsertionResponse);
  const legacyArchiveList = document.paths['/api/resources/archives']?.get;
  assert.ok(legacyArchiveList);
  assert.equal(legacyArchiveList.deprecated, true);
  assert.ok(legacyArchiveList.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.equal(legacyArchiveList.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.equal(legacyArchiveList.responses['200']?.headers?.Deprecation?.schema?.enum?.[0], 'true');
  assert.ok(document.components?.schemas?.LegacyArchiveListResponse);
  const legacyArchiveDetail = document.paths['/api/resources/archives/{id}']?.get;
  assert.ok(legacyArchiveDetail);
  assert.ok(legacyArchiveDetail.responses['404']);
  assert.ok(document.components?.schemas?.LegacyArchiveDetailResponse);
  const legacyArchiveDelete = document.paths['/api/resources/archives/{id}']?.delete;
  assert.ok(legacyArchiveDelete);
  assert.ok(legacyArchiveDelete.responses['403']);
  assert.ok(legacyArchiveDelete.responses['500']);
  const legacyResourceCategoryList = document.paths['/api/resources/categories']?.get;
  assert.ok(legacyResourceCategoryList);
  assert.equal(legacyResourceCategoryList.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.LegacyResourceCategoriesResponse);
  for (const repairPath of ['/api/topics/{id}/repair-stage-record', '/api/v1/topics/{id}/repair-stage-record']) {
    const repair = document.paths[repairPath]?.post;
    assert.ok(repair, `${repairPath} is documented`);
    assert.ok(repair.requestBody?.content?.['application/json']);
    assert.equal(repair.responses['409']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
    assert.ok(repair.responses['200']?.content?.['application/json']);
  }
  const inspirationList = document.paths['/api/inspirations']?.get;
  assert.ok(inspirationList);
  assert.ok(inspirationList.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(document.components?.schemas?.InspirationListEnvelopeResponse);
  assert.equal(inspirationList.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const inspirationCreateStatus = document.paths['/api/inspirations/create-request/{requestId}']?.get;
  assert.ok(inspirationCreateStatus);
  assert.ok(inspirationCreateStatus.responses['410']);
  assert.equal(inspirationCreateStatus.responses['404']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.InspirationCreateStatusEnvelopeResponse);
  const inspirationVoteStatus = document.paths['/api/inspirations/vote-requests/{requestId}']?.get;
  assert.ok(inspirationVoteStatus);
  assert.ok(inspirationVoteStatus.responses['410']);
  assert.ok(document.components?.schemas?.InspirationVoteStatusEnvelopeResponse);
  const inspirationDetail = document.paths['/api/inspirations/{id}']?.get;
  assert.ok(inspirationDetail);
  assert.ok(inspirationDetail.responses['404']);
  assert.equal(inspirationDetail.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.InspirationDetailEnvelopeResponse);
  const inspirationCreate = document.paths['/api/inspirations']?.post;
  assert.ok(inspirationCreate);
  assert.ok(inspirationCreate.responses['409']);
  assert.ok(inspirationCreate.responses['410']);
  assert.equal(inspirationCreate.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.InspirationCreateMutationResponse);
  const inspirationComment = document.paths['/api/inspirations/{id}/comments']?.post;
  assert.ok(inspirationComment);
  assert.ok(inspirationComment.responses['409']);
  assert.equal(inspirationComment.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.InspirationCommentMutationResponse);
  const inspirationVote = document.paths['/api/inspirations/{id}/vote']?.post;
  assert.ok(inspirationVote);
  assert.ok(inspirationVote.responses['410']);
  assert.ok(document.components?.schemas?.InspirationVoteMutationResponse);
  const inspirationDelete = document.paths['/api/inspirations/{id}']?.delete;
  assert.ok(inspirationDelete);
  assert.ok(inspirationDelete.responses['403']);
  assert.ok(inspirationDelete.responses['404']);
  assert.ok(document.components?.schemas?.InspirationDeleteMutationResponse);
  const inspirationPromote = document.paths['/api/inspirations/{id}/promote']?.post;
  assert.ok(inspirationPromote);
  assert.ok(inspirationPromote.responses['403']);
  assert.ok(inspirationPromote.responses['409']);
  assert.ok(document.components?.schemas?.InspirationPromoteMutationResponse);
  const workflowTemplateCreate = document.paths['/api/workflow-templates']?.post;
  assert.ok(workflowTemplateCreate);
  assert.ok(workflowTemplateCreate.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(document.components?.schemas?.WorkflowTemplateCreateInput);
  assert.ok(document.components?.schemas?.WorkflowTemplateCreateResponse);
  assert.equal(workflowTemplateCreate.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const workflowTemplateDelete = document.paths['/api/workflow-templates/{id}']?.delete;
  assert.ok(workflowTemplateDelete);
  assert.ok(workflowTemplateDelete.responses['400']);
  assert.ok(document.components?.schemas?.WorkflowTemplateDeleteResponse);
  const workflowTemplateInputSchema = document.components?.schemas?.WorkflowTemplateCreateInput as {
    properties?: {
      client_request_id?: { nullable?: boolean; format?: string };
      nodes?: { items?: { properties?: Record<string, unknown> } };
    };
  };
  assert.equal(workflowTemplateInputSchema.properties?.client_request_id?.format, 'uuid');
  assert.notEqual(workflowTemplateInputSchema.properties?.client_request_id?.nullable, true,
    'the idempotency key may be omitted by old clients but explicit null is not part of the contract');
  assert.ok(workflowTemplateInputSchema.properties?.nodes?.items?.properties?.node_order,
    'the workflow template create contract accepts node_order sent by the existing designer form');
  const workflowTemplateCreateStatus = document.paths['/api/workflow-templates/create-requests/{requestId}']?.get;
  assert.ok(workflowTemplateCreateStatus);
  assert.ok(workflowTemplateCreateStatus.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(workflowTemplateCreateStatus.responses['410']);
  assert.equal(workflowTemplateCreateStatus.responses['404']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(document.components?.schemas?.WorkflowTemplateCreateStatusResponse);
  assert.ok(document.components?.schemas?.WorkflowTemplateCreateStatusEnvelopeResponse);
  const workflowTemplateUpdate = document.paths['/api/workflow-templates/{id}']?.put;
  assert.ok(workflowTemplateUpdate);
  assert.ok(workflowTemplateUpdate.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(workflowTemplateUpdate.responses['409']);
  assert.ok(document.components?.schemas?.WorkflowTemplateUpdateConflictResponse);
  assert.equal(workflowTemplateUpdate.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const workflowTemplateUpdateConflict = document.components?.schemas?.WorkflowTemplateUpdateConflictResponse as {
    properties?: { code?: { enum?: string[] }; base_fingerprint?: { pattern?: string } };
  };
  assert.ok(workflowTemplateUpdateConflict.properties?.code?.enum?.includes('WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT'));
  assert.ok(workflowTemplateUpdateConflict.properties?.code?.enum?.includes('WORKFLOW_TEMPLATE_UPDATE_REQUEST_CONFLICT'));
  assert.equal(workflowTemplateUpdateConflict.properties?.base_fingerprint?.pattern, '^[0-9a-fA-F]{64}$');
  assert.match(workflowTemplateUpdate.responses['409']?.description || '', /WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT/);
  assert.match(workflowTemplateUpdate.responses['409']?.description || '', /WORKFLOW_TEMPLATE_UPDATE_REQUEST_CONFLICT/);
  const workflowTemplateUpdateInput = document.components?.schemas?.WorkflowTemplateUpdateInput as {
    required?: string[];
    properties?: {
      client_request_id?: { format?: string };
      base_fingerprint?: { pattern?: string };
      nodes?: { items?: { properties?: Record<string, unknown> } };
    };
  };
  assert.equal(workflowTemplateUpdateInput.properties?.client_request_id?.format, 'uuid');
  assert.equal(workflowTemplateUpdateInput.properties?.base_fingerprint?.pattern, '^[0-9a-fA-F]{64}$');
  for (const legacyField of ['name', 'description', 'nodes']) {
    assert.ok(!workflowTemplateUpdateInput.required?.includes(legacyField),
      `the legacy template update contract keeps ${legacyField} optional for partial updates`);
  }
  assert.ok(workflowTemplateUpdateInput.properties?.nodes?.items?.properties?.id,
    'the update contract accepts node IDs returned by the existing detail endpoint');
  const workflowTemplateDetail = document.paths['/api/workflow-templates/{id}']?.get;
  assert.ok(workflowTemplateDetail);
  assert.ok(workflowTemplateDetail.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.ok(document.components?.schemas?.WorkflowTemplateDetailResponse);
  assert.ok(document.components?.schemas?.WorkflowTemplateDetailEnvelopeResponse);
  assert.equal(workflowTemplateDetail.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  const workflowTemplateDetailSchema = document.components?.schemas?.WorkflowTemplateDetailResponse as {
    properties?: { base_fingerprint?: { pattern?: string } };
  };
  assert.equal(workflowTemplateDetailSchema.properties?.base_fingerprint?.pattern, '^[0-9a-fA-F]{64}$');
  const workflowTemplateUpdateStatus = document.paths['/api/workflow-templates/{id}/update-requests/{requestId}']?.get;
  assert.ok(workflowTemplateUpdateStatus);
  assert.ok(workflowTemplateUpdateStatus.security?.some((scheme) => 'bearerAuth' in scheme));
  for (const status of ['200', '400', '401', '409', '500']) {
    assert.equal(workflowTemplateUpdateStatus.responses[status]?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  }
  assert.ok(document.components?.schemas?.WorkflowTemplateUpdateStatusResponse);
  assert.ok(document.components?.schemas?.WorkflowTemplateUpdateStatusEnvelopeResponse);
  const workflowApproval = document.paths['/api/workflow-templates/topic/{topicId}/approve']?.post;
  assert.ok(workflowApproval);
  assert.ok(workflowApproval.security?.some((scheme) => 'bearerAuth' in scheme));
  assert.equal(workflowApproval.responses['200']?.headers?.['Cache-Control']?.schema?.enum?.[0], 'no-store');
  assert.ok(workflowApproval.responses['409']);
  assert.ok(document.components?.schemas?.WorkflowApprovalInput);
  assert.ok(document.components?.schemas?.WorkflowApprovalResponse);
  assert.ok(document.components?.schemas?.WorkflowApprovalErrorResponse);
  assert.ok(document.components?.schemas?.ApiError);
  assert.ok(document.components?.schemas?.Topic);
  assert.ok(document.components?.securitySchemes?.bearerAuth);
}

const server = startApp();
await new Promise<void>((resolve) => server.once('listening', resolve));
const address = server.address();
assert(address && typeof address !== 'string');
const baseUrl = `http://127.0.0.1:${address.port}`;

try {
  await responseAndRequestIdTests(baseUrl);
  await topicV1Tests(baseUrl);
  openApiTests();
  console.log('API Contract tests passed');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDatabase();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
  }),
  120_000,
);
