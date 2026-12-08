import swaggerUi from 'swagger-ui-express';
import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { createAsyncRouter } from './middleware/async-router.js';
import { apiErrorSchema, apiSuccessSchema } from '@shared/schema/error.schema';
import { idSchema } from '@shared/schema/common.schema';
import {
  createTopicInputSchema,
  auditTopicInputSchema,
  repairStageRecordInputSchema,
  topicQuerySchema,
  topicResponseSchema,
  transitionTopicInputSchema,
  updateTopicInputSchema,
} from '@shared/schema/topics.schema';
import {
  loginV1WebDataSchema,
  loginV1DataSchema,
  loginV1RequestSchema,
  refreshDataSchema,
  refreshRequestSchema,
  refreshWebDataSchema,
  refreshWebRequestSchema,
  sessionsDataSchema,
} from '@shared/schema/auth.schema';
import {
  authRolloutStatusDataSchema,
  authRolloutStatusQuerySchema,
} from '@shared/schema/auth-rollout.schema';

const registry = new OpenAPIRegistry();

function registerSchema<T extends z.ZodType>(refId: string, schema: T): T {
  return schema.meta({ ...(schema.meta() ?? {}), id: refId });
}

const ApiError = registerSchema('ApiError', apiErrorSchema);
const Topic = registerSchema('Topic', topicResponseSchema);
const TopicListResponse = registerSchema('TopicListResponse', apiSuccessSchema(z.array(Topic)));
const TopicResponse = registerSchema('TopicResponse', apiSuccessSchema(Topic));
const TopicMutationResponse = registerSchema('TopicMutationResponse', apiSuccessSchema(z.null()));
const TopicAssignableUser = registerSchema('TopicAssignableUser', z.object({
  id: z.number().int().positive(),
  name: z.string(),
  role: z.string(),
  enabled: z.boolean(),
}).strict());
const TopicAssignableUsersResponse = registerSchema('TopicAssignableUsersResponse', apiSuccessSchema(z.array(TopicAssignableUser)));
const TopicAssignableUsersErrorResponse = registerSchema('TopicAssignableUsersErrorResponse', z.object({
  success: z.literal(false),
  error: z.string().optional(),
  message: z.string().optional(),
  code: z.string().optional(),
  data: z.unknown().optional(),
  required: z.array(z.string()).optional(),
}).passthrough());
const TopicCreateRequest = registerSchema('TopicCreateRequest', createTopicInputSchema.extend({
  client_request_id: z.string().uuid().optional(),
}));
const TopicCreateRequestStatusParams = registerSchema('TopicCreateRequestStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const TopicCreateRequestStatusData = z.discriminatedUnion('state', [
  z.object({ state: z.literal('created'), topicId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]);
const TopicCreateRequestStatusResponse = registerSchema(
  'TopicCreateRequestStatusResponse',
  apiSuccessSchema(TopicCreateRequestStatusData),
);
const BackupCreateRequest = registerSchema('BackupCreateRequest', z.object({
  client_request_id: z.string().uuid().optional(),
}).strict());
const BackupCreateRequestStatusParams = registerSchema('BackupCreateRequestStatusParams', z.object({
  requestId: z.string().uuid(),
}).strict());
const BackupCreateResponse = registerSchema('BackupCreateResponse', z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({ name: z.string() }).strict(),
}).strict());
const BackupCreateRequestStatusData = z.discriminatedUnion('state', [
  z.object({ state: z.literal('created'), name: z.string() }).strict(),
  z.object({ state: z.literal('pending') }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]);
const BackupCreateRequestStatusResponse = registerSchema('BackupCreateRequestStatusResponse', apiSuccessSchema(BackupCreateRequestStatusData));
const BackupFile = registerSchema('BackupFile', z.object({
  id: z.string().optional(),
  name: z.string(),
  size: z.number().nonnegative(),
  created: z.string(),
  source: z.string().optional(),
  sourceLabel: z.string().optional(),
  compressed: z.boolean().optional(),
  downloadable: z.boolean().optional(),
  deletable: z.boolean().optional(),
}).strict());
const BackupInventory = registerSchema('BackupInventory', z.object({
  files: z.array(BackupFile),
  sources: z.array(z.object({ id: z.string(), label: z.string(), available: z.boolean(), fileCount: z.number().int().nonnegative() }).strict()),
}).strict());
const BackupInventoryResponse = registerSchema('BackupInventoryResponse', apiSuccessSchema(BackupInventory));
const BackupFileListResponse = registerSchema('BackupFileListResponse', apiSuccessSchema(z.array(BackupFile)));
const BackupDeleteResponse = registerSchema('BackupDeleteResponse', z.object({ success: z.literal(true), data: z.null(), message: z.string() }).strict());
const BackupErrorResponse = registerSchema('BackupErrorResponse', z.object({
  success: z.literal(false),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
}).passthrough());
const backupNoStoreHeaders = { 'Cache-Control': { schema: { type: 'string' as const, enum: ['no-store'] } } };
const backupError = (description: string) => ({
  description,
  headers: backupNoStoreHeaders,
  content: { 'application/json': { schema: BackupErrorResponse } },
});
const TopicCreatedResponse = registerSchema(
  'TopicCreatedResponse',
  apiSuccessSchema(z.object({ topicId: z.number().int().positive() }).strict()),
);
const TopicAssetDimension = registerSchema('TopicAssetDimension', z.object({
  id: z.number().int().positive(),
  type: z.enum(['city', 'person', 'project']),
  value: z.string(),
  created_by: z.number().int().positive().optional(),
  created_at: z.string().optional(),
}).passthrough());
const TopicAssetDimensionListResponse = registerSchema('TopicAssetDimensionListResponse', apiSuccessSchema(z.array(TopicAssetDimension)));
const TopicAssetDimensionCreateResponse = registerSchema('TopicAssetDimensionCreateResponse', z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    message: z.string(),
    id: z.number().int().positive(),
    data: TopicAssetDimension,
  }).strict(),
}).strict());
const TopicAssetDimensionDeleteResponse = registerSchema('TopicAssetDimensionDeleteResponse', z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({ message: z.string() }).strict(),
}).strict());
const TopicAssetDimensionInput = registerSchema('TopicAssetDimensionInput', z.object({
  type: z.enum(['city', 'person', 'project']),
  value: z.string(),
}).strict());
const TopicResourceItem = registerSchema('TopicResourceItem', z.object({
  id: z.number().int().positive(),
  title: z.string(),
  summary: z.string().nullable(),
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  category: z.object({ id: z.number().int().positive(), name: z.string(), path: z.string().optional() }).nullable(),
}).passthrough());
const TopicResourceListResponse = registerSchema('TopicResourceListResponse', apiSuccessSchema(z.array(TopicResourceItem)));
const TopicResourceMutationResponse = <T extends z.ZodTypeAny>(name: string, dataSchema: T) => registerSchema(
  name,
  z.object({ success: z.literal(true), message: z.string(), data: dataSchema }).strict(),
);
const TopicResourceCreateResponse = TopicResourceMutationResponse('TopicResourceCreateResponse', z.object({
  message: z.string(),
  id: z.number().int().positive(),
}).strict());
const TopicResourceDeleteResponse = TopicResourceMutationResponse('TopicResourceDeleteResponse', z.object({
  message: z.string(),
}).strict());
const TopicAssetDimensionErrorResponse = registerSchema('TopicAssetDimensionErrorResponse', z.object({
  success: z.literal(false),
  error: z.string().optional(),
  message: z.string(),
  code: z.string(),
}).passthrough());
const TopicResourceErrorResponse = registerSchema('TopicResourceErrorResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
}).passthrough());
const TopicAssetDimensionIdParams = registerSchema('TopicAssetDimensionIdParams', z.object({
  topicId: idSchema,
  dimensionId: idSchema,
}).strict());
const TopicResourceIdParams = registerSchema('TopicResourceIdParams', z.object({
  topicId: idSchema,
  resourceId: idSchema,
}).strict());
const TopicResourceCreateInput = registerSchema('TopicResourceCreateInput', z.object({
  resource_id: z.number().int().positive(),
}).strict());
const ResourceCreateRequest = registerSchema('ResourceCreateRequest', z.object({
  title: z.string().min(1),
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  visibility: z.enum(['private', 'project', 'team', 'company']).optional(),
  summary: z.string().nullable().optional(),
  category_id: z.number().int().positive().nullable().optional(),
  content_text: z.string().nullable().optional(),
  source_type: z.string().optional(),
  source_uri: z.string().nullable().optional(),
  client_request_id: z.string().uuid().optional(),
}));
const ResourceCreateRequestStatusParams = registerSchema('ResourceCreateRequestStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const ResourceCreateRequestStatusResponse = registerSchema('ResourceCreateRequestStatusResponse', z.discriminatedUnion('state', [
  z.object({ state: z.literal('created'), resourceId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const ResourceUpdateRequest = registerSchema('ResourceUpdateRequest', z.object({
  title: z.string().min(1).optional(),
  summary: z.string().nullable().optional(),
  category_id: z.number().int().positive().nullable().optional(),
  visibility: z.enum(['private', 'project', 'team', 'company']).optional(),
  content_text: z.string().nullable().optional(),
  tag_ids: z.array(z.number().int().positive()).optional(),
  client_request_id: z.string().uuid().optional(),
}).passthrough());
const ResourceUpdateIdParams = registerSchema('ResourceUpdateIdParams', z.object({ id: idSchema }).strict());
const ResourceUpdateRequestStatusParams = registerSchema('ResourceUpdateRequestStatusParams', z.object({
  id: idSchema,
  requestId: z.string().uuid(),
}).strict());
const ResourceUpdateRequestStatusResponse = registerSchema('ResourceUpdateRequestStatusResponse', z.discriminatedUnion('state', [
  z.object({ state: z.literal('updated'), resourceId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const ResourceUpdatedResponse = registerSchema('ResourceUpdatedResponse', z.object({
  message: z.string(),
}).strict());
const ResourceCategoryMutationStatusParams = registerSchema('ResourceCategoryMutationStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const ResourceCategoryMutationStatusQuery = registerSchema('ResourceCategoryMutationStatusQuery', z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict());
const ResourceCategoryMutationStatusResponse = registerSchema('ResourceCategoryMutationStatusResponse', z.discriminatedUnion('state', [
  z.object({ state: z.literal('created'), categoryId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('updated'), categoryId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('deleted'), categoryId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const ResourceCategoryCreateRequest = registerSchema('ResourceCategoryCreateRequest', z.object({
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  name: z.string().min(1).max(100),
  parent_id: z.number().int().positive().nullable().optional(),
  client_request_id: z.string().uuid().optional(),
}).passthrough());
const ResourceCategoryUpdateIdParams = registerSchema('ResourceCategoryUpdateIdParams', z.object({ id: idSchema }).strict());
const ResourceCategoryUpdateRequest = registerSchema('ResourceCategoryUpdateRequest', z.object({
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']).optional(),
  name: z.string().min(1).max(100).optional(),
  parent_id: z.number().int().positive().nullable().optional(),
  client_request_id: z.string().uuid().optional(),
}).passthrough());
const ResourceCategoryDeleteRequest = registerSchema('ResourceCategoryDeleteRequest', z.object({
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  client_request_id: z.string().uuid(),
}).strict());
const ResourceCreatedResponse = registerSchema('ResourceCreatedResponse', z.object({
  message: z.string(),
  id: z.number().int().positive(),
}).strict());
const ResourceCenterResourceListItem = registerSchema('ResourceCenterResourceListItem', z.object({
  id: z.number().int().positive(),
  title: z.string(),
  summary: z.string().nullable(),
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  visibility: z.string(),
  status: z.string(),
  category: z.object({ id: z.number().int().positive(), name: z.string(), path: z.string().nullable() }).nullable(),
  tags: z.array(z.object({ id: z.number().int().positive(), name: z.string() }).strict()),
  file_count: z.number().int().nonnegative(),
  owner: z.object({ id: z.number().int().positive(), name: z.string(), username: z.string() }).nullable(),
  created_at: z.string(),
  updated_at: z.string(),
}).strict());
const ResourceCenterResourceListQuery = registerSchema('ResourceCenterResourceListQuery', z.object({
  page: z.string().optional(),
  page_size: z.string().optional(),
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']).optional(),
  category_id: z.string().optional(),
  parent_id: z.string().optional(),
  status: z.string().optional(),
  visibility: z.string().optional(),
  owner_id: z.string().optional(),
  tag: z.string().optional(),
  keyword: z.string().optional(),
}).strict());
const ResourceCenterResourceListResponse = registerSchema('ResourceCenterResourceListResponse', z.object({
  success: z.literal(true),
  data: z.array(ResourceCenterResourceListItem),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    page_size: z.number().int().positive(),
    total_pages: z.number().int().nonnegative(),
  }).strict(),
}).strict());
const ResourceAuditListItem = registerSchema('ResourceAuditListItem', z.object({
  id: z.number().int().positive(),
  action: z.string(),
  detail_json: z.string().nullable(),
  created_at: z.string(),
  user: z.unknown(),
}).strict());
const ResourceAuditListQuery = registerSchema('ResourceAuditListQuery', z.object({
  page: z.string().optional(),
  page_size: z.string().optional(),
}).strict());
const ResourceAuditListResponse = registerSchema('ResourceAuditListResponse', z.object({
  success: z.literal(true),
  data: z.array(ResourceAuditListItem),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    page_size: z.number().int().positive(),
  }).strict(),
}).strict());
const ContentAssetDimensionType = registerSchema('ContentAssetDimensionType', z.enum(['city', 'person', 'project']));
const ContentTopicLinkedResource = registerSchema('ContentTopicLinkedResource', z.object({
  id: z.number().int().positive(),
  title: z.string(),
  library_type: z.enum(['project', 'content_archive', 'knowledge', 'media']),
  updated_at: z.string(),
}).strict());
const ContentTopicAssetItem = registerSchema('ContentTopicAssetItem', z.object({
  id: z.number().int().positive(),
  title: z.string(),
  status: z.string(),
  platform: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  production_count: z.number().int().nonnegative(),
  latest_production_id: z.number().int().positive().nullable(),
  latest_production_version: z.string().nullable(),
  latest_production_updated_at: z.string().nullable(),
  shooting_count: z.number().int().nonnegative(),
  publishing_count: z.number().int().nonnegative(),
  resource_count: z.number().int().nonnegative(),
  linked_resources: z.array(ContentTopicLinkedResource),
  referenced_resources: z.array(ContentTopicLinkedResource),
  dimensions: z.array(z.object({
    id: z.number().int().positive(),
    type: ContentAssetDimensionType,
    value: z.string(),
  }).strict()),
  can_manage_dimensions: z.boolean(),
  latest_analytics: z.object({
    publishing_id: z.number().int().positive(),
    platform: z.string().nullable(),
    data_date: z.string().nullable(),
    views: z.number().nonnegative(),
    likes: z.number().nonnegative(),
    shares: z.number().nonnegative(),
    comments: z.number().nonnegative(),
    sources: z.object({ views: z.string(), likes: z.string(), shares: z.string(), comments: z.string() }).strict(),
  }).strict().nullable(),
}).strict());
const ContentTopicAssetsQuery = registerSchema('ContentTopicAssetsQuery', z.object({
  page: z.string().optional(),
  page_size: z.string().optional(),
  keyword: z.string().optional(),
  status: z.string().optional(),
  dimension_type: ContentAssetDimensionType.optional(),
  dimension_value: z.string().optional(),
}).strict());
const ContentTopicAssetsResponse = registerSchema('ContentTopicAssetsResponse', z.object({
  success: z.literal(true),
  data: z.array(ContentTopicAssetItem),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    page_size: z.number().int().positive(),
    total_pages: z.number().int().nonnegative(),
  }).strict(),
  analytics_visible: z.boolean(),
  available_dimensions: z.array(z.object({ dimension_type: ContentAssetDimensionType, value: z.string() }).strict()),
  dimension_summaries: z.array(z.object({
    dimension_type: ContentAssetDimensionType,
    value: z.string(),
    topic_count: z.number().int().nonnegative(),
    production_count: z.number().int().nonnegative(),
    resource_count: z.number().int().nonnegative(),
    shooting_count: z.number().int().nonnegative(),
    publishing_count: z.number().int().nonnegative(),
  }).strict()),
  dimension_coverage: z.object({
    visible_topics_total: z.number().int().nonnegative(),
    registered_topic_counts: z.object({
      city: z.number().int().nonnegative(),
      person: z.number().int().nonnegative(),
      project: z.number().int().nonnegative(),
    }).strict(),
  }).strict(),
}).strict());
const LegacyResourceListItem = registerSchema('LegacyResourceListItem', z.object({
  id: z.number().int().positive(),
  name: z.string(),
}).passthrough());
const LegacyResourceListResponse = registerSchema('LegacyResourceListResponse', z.object({
  success: z.literal(true),
  data: z.array(LegacyResourceListItem),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
  }).strict(),
}).strict());
const LegacyArchiveListItem = registerSchema('LegacyArchiveListItem', z.object({
  id: z.number().int().positive(),
  name: z.string(),
  file_path: z.string().nullable().optional(),
  uploader_name: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
}).passthrough());
const LegacyArchiveListResponse = registerSchema('LegacyArchiveListResponse', z.object({
  success: z.literal(true),
  data: z.array(LegacyArchiveListItem),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
  }).strict(),
}).strict());
const LegacyResourceDetailResponse = registerSchema('LegacyResourceDetailResponse', apiSuccessSchema(z.object({}).passthrough()));
const LegacyResourceCategoriesResponse = registerSchema('LegacyResourceCategoriesResponse', apiSuccessSchema(z.array(z.string())));
const LegacyArchiveDetailResponse = registerSchema('LegacyArchiveDetailResponse', apiSuccessSchema(z.object({
  id: z.number().int().positive(),
  archive: z.unknown(),
}).passthrough()));
const LegacyArchiveDeleteResponse = registerSchema('LegacyArchiveDeleteResponse', z.object({
  success: z.literal(true),
  data: z.object({ message: z.string() }).strict(),
  message: z.string(),
}).strict());
const LegacyResourceErrorResponse = registerSchema('LegacyResourceErrorResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
  successor: z.string().optional(),
}).passthrough());
const LegacyResourceListQuery = registerSchema('LegacyResourceListQuery', z.object({
  category: z.string().optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
}).strict());
const LegacyArchiveListQuery = registerSchema('LegacyArchiveListQuery', z.object({
  search: z.string().optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
}).strict());
const legacyResourceResponseHeaders = {
  'Cache-Control': { schema: { type: 'string' as const, enum: ['no-store'] } },
  Deprecation: { schema: { type: 'string' as const, enum: ['true'] } },
  Link: { schema: { type: 'string' as const, example: '</api/resource-center/resources>; rel="successor-version"' } },
};
const legacyResourceError = (description: string) => ({
  description,
  headers: legacyResourceResponseHeaders,
  content: { 'application/json': { schema: LegacyResourceErrorResponse } },
});
const HomeAttentionSummary = registerSchema(
  'HomeAttentionSummary',
  z.object({
    scope: z.enum(['all-visible-content', 'personal']),
    generated_at: z.string(),
    stale_stage_days: z.number().int().positive(),
    active_topics: z.object({
      total: z.number().int().nonnegative(),
      topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.string(),
      }).strict()).max(3),
    }).strict(),
    counts: z.object({
      overdue: z.number().int().nonnegative(),
      due_soon: z.number().int().nonnegative(),
      stalled: z.number().int().nonnegative(),
      stage_time_unknown: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }).strict(),
    today_publishing: z.object({
      total: z.number().int().nonnegative(),
      tasks: z.array(z.object({
        id: z.number().int().positive(),
        topic_id: z.number().int().positive(),
        topic_title: z.string(),
        platform: z.string().nullable(),
        publish_time: z.string(),
        status: z.enum(['pending', 'scheduled']),
        operator_name: z.string().nullable(),
      }).strict()).max(8),
    }).strict(),
    sync_anomalies: z.object({
      available: z.boolean(),
      total: z.number().int().nonnegative(),
      tasks: z.array(z.object({
        id: z.number().int().positive(),
        platform: z.string(),
        account_name: z.string(),
        account_uid: z.string(),
        status: z.enum(['failed', 'partial_success']),
        start_time: z.string(),
        success_count: z.number().int().nonnegative(),
        failed_count: z.number().int().nonnegative(),
        owner_name: z.string().nullable(),
      }).strict()).max(8),
    }).strict(),
    production_reviews: z.object({
      available: z.boolean(),
      total: z.number().int().nonnegative(),
      tasks: z.array(z.object({
        id: z.number().int().positive(),
        topic_id: z.number().int().positive(),
        topic_title: z.string(),
        version: z.string().nullable(),
        updated_at: z.string(),
        operator_name: z.string().nullable(),
        assignee_name: z.string().nullable(),
      }).strict()).max(8),
    }).strict(),
    retrospectives: z.object({
      available: z.boolean(),
      total: z.number().int().nonnegative(),
      tasks: z.array(z.object({
        id: z.number().int().positive(),
        title: z.string(),
        period_start: z.string(),
        period_end: z.string(),
        status: z.enum(['draft', 'published', 'archived']),
        updated_at: z.string(),
      }).strict()).max(3),
    }).strict(),
    my_retro_actions: z.object({
      available: z.boolean(),
      total: z.number().int().nonnegative(),
      tasks: z.array(z.object({
        id: z.number().int().positive(),
        retro_id: z.number().int().positive(),
        title: z.string(),
        retro_title: z.string(),
        due_date: z.string().nullable(),
        status: z.enum(['todo', 'doing']),
      }).strict()).max(3),
    }).strict(),
    topics: z.array(z.object({
      id: z.number().int().positive(),
      title: z.string(),
      status: z.string(),
      deadline: z.string().nullable(),
      stage_entered_at: z.string().nullable(),
      assignee_name: z.string().nullable(),
      is_overdue: z.boolean(),
      is_due_soon: z.boolean(),
      is_stalled: z.boolean(),
    }).strict()).max(8),
    topic_stages: z.object({
      pending: z.object({ total: z.number().int().nonnegative(), topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.literal('pending'), created_at: z.string(),
        stage_entered_at: z.string().nullable(), creator_name: z.string().nullable(), assignee_name: z.string().nullable(),
      }).strict()).max(3) }).strict(),
      production: z.object({ total: z.number().int().nonnegative(), topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.enum(['approved', 'production']), created_at: z.string(),
        stage_entered_at: z.string().nullable(), creator_name: z.string().nullable(), assignee_name: z.string().nullable(),
      }).strict()).max(3) }).strict(),
      shooting: z.object({ total: z.number().int().nonnegative(), topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.literal('shooting'), created_at: z.string(),
        stage_entered_at: z.string().nullable(), creator_name: z.string().nullable(), assignee_name: z.string().nullable(),
      }).strict()).max(3) }).strict(),
      publishing: z.object({ total: z.number().int().nonnegative(), topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.literal('publishing'), created_at: z.string(),
        stage_entered_at: z.string().nullable(), creator_name: z.string().nullable(), assignee_name: z.string().nullable(),
      }).strict()).max(3) }).strict(),
      completed: z.object({ total: z.number().int().nonnegative(), topics: z.array(z.object({
        id: z.number().int().positive(), title: z.string(), status: z.literal('completed'), created_at: z.string(),
        stage_entered_at: z.string().nullable(), creator_name: z.string().nullable(), assignee_name: z.string().nullable(),
      }).strict()).max(3) }).strict(),
    }).strict(),
    my_drafts: z.object({ tasks: z.array(z.object({
      id: z.number().int().positive(),
      topic_id: z.number().int().positive().nullable(),
      topic_title: z.string().nullable(),
      status: z.enum(['draft', 'rejected']),
      version: z.string().nullable(),
      updated_at: z.string(),
    }).strict()).max(12) }).strict(),
  }).strict(),
);
const HomeAttentionError = registerSchema(
  'HomeAttentionError',
  z.object({ message: z.string(), code: z.string().optional() }).strict(),
);
const HomeActivitySummary = registerSchema(
  'HomeActivitySummary',
  z.object({
    scope: z.enum(['all-visible-content', 'personal']),
    generated_at: z.string(),
    events: z.array(z.object({
      id: z.string(),
      kind: z.enum(['version', 'review', 'reply', 'topic_status']),
      label: z.string(),
      title: z.string(),
      detail: z.string(),
      occurred_at: z.string(),
      path: z.string(),
    }).strict()).max(12),
  }).strict(),
);
const TopicIdParams = registerSchema('TopicIdParams', z.object({ id: idSchema }).strict());
const AuthV1LoginRequest = registerSchema('AuthV1LoginRequest', loginV1RequestSchema);
const AuthV1WebLoginResponse = registerSchema('AuthV1WebLoginResponse', apiSuccessSchema(loginV1WebDataSchema));
const AuthV1WebRefreshRequest = registerSchema('AuthV1WebRefreshRequest', refreshWebRequestSchema);
const AuthV1WebRefreshResponse = registerSchema('AuthV1WebRefreshResponse', apiSuccessSchema(refreshWebDataSchema));
const AuthV1SessionsResponse = registerSchema('AuthV1SessionsResponse', apiSuccessSchema(sessionsDataSchema));
const AuthV1LogoutResponse = registerSchema('AuthV1LogoutResponse', apiSuccessSchema(z.null()));
const AuthV1MobileLoginResponse = registerSchema('AuthV1MobileLoginResponse', apiSuccessSchema(loginV1DataSchema));
const AuthV1MobileRefreshResponse = registerSchema('AuthV1MobileRefreshResponse', apiSuccessSchema(refreshDataSchema));
const AuthV1MobileRefreshRequest = registerSchema('AuthV1MobileRefreshRequest', refreshRequestSchema);
const AuthV1MobileSessionResponse = registerSchema('AuthV1MobileSessionResponse', apiSuccessSchema(sessionsDataSchema.element));
const AuthRolloutStatusResponse = registerSchema('AuthRolloutStatusResponse', apiSuccessSchema(authRolloutStatusDataSchema));
const Sha256Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const LegacyTemplate = registerSchema('LegacyTemplate', z.object({ id: z.number().int(), name: z.string(), platform: z.string().nullable().optional(), description: z.string().nullable().optional(), template_data: z.string().nullable().optional(), creator_name: z.string().nullable().optional(), base_fingerprint: Sha256Fingerprint }).passthrough());
const LegacyTemplateInput = registerSchema('LegacyTemplateInput', z.object({ name: z.string().trim().min(1).max(120), platform: z.string().max(50).optional(), description: z.string().max(1000).optional(), template_data: z.union([z.string().max(100_000), z.record(z.string(), z.unknown())]), is_default: z.boolean().optional() }).strict());
const LegacyTemplateCreateRequest = registerSchema('LegacyTemplateCreateRequest', LegacyTemplateInput.extend({ client_request_id: z.string().uuid().optional(), request_fingerprint: Sha256Fingerprint.optional() }).strict());
const LegacyTemplateUpdateRequest = registerSchema('LegacyTemplateUpdateRequest', LegacyTemplateInput.partial().extend({ client_request_id: z.string().uuid().optional(), base_fingerprint: Sha256Fingerprint.optional(), request_fingerprint: Sha256Fingerprint.optional() }).strict());
const LegacyTemplateDeleteRequest = registerSchema('LegacyTemplateDeleteRequest', z.object({ client_request_id: z.string().uuid().optional(), base_fingerprint: Sha256Fingerprint.optional(), request_fingerprint: Sha256Fingerprint.optional() }).strict());
const LegacyTemplateListResponse = registerSchema('LegacyTemplateListResponse', z.object({ success: z.literal(true), data: z.array(LegacyTemplate) }).strict());
const LegacyTemplateMutationResponse = registerSchema('LegacyTemplateMutationResponse', z.object({
  success: z.literal(true),
  data: z.object({ id: z.number().int().positive().optional(), idempotent_replay: z.boolean().optional() }).strict().optional(),
  message: z.string(),
}).strict());
const LegacyTemplateMutationStatusParams = registerSchema('LegacyTemplateMutationStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const LegacyTemplateMutationStatusQuery = registerSchema('LegacyTemplateMutationStatusQuery', z.object({ operation: z.enum(['create', 'update', 'delete']), target_id: idSchema.optional(), request_fingerprint: Sha256Fingerprint }).strict());
const LegacyTemplateMutationStatusResponse = registerSchema('LegacyTemplateMutationStatusResponse', z.object({
  success: z.literal(true),
  data: z.object({ state: z.enum(['processed', 'not_found', 'target_missing', 'conflict']), target_id: z.number().int().positive().optional() }).strict(),
}).strict());
const AnonymousFeedbackAdminRow = registerSchema('AnonymousFeedbackAdminRow', z.object({
  id: z.number().int().positive(),
  type: z.string(),
  content: z.string(),
  need_reply: z.union([z.number(), z.boolean()]),
  reply_content: z.string().nullable(),
  status: z.string(),
  is_public: z.union([z.number(), z.boolean()]),
  created_at: z.string(),
  updated_at: z.string(),
  base_fingerprint: Sha256Fingerprint,
}).passthrough());
const AnonymousFeedbackAdminListResponse = registerSchema('AnonymousFeedbackAdminListResponse', z.object({ success: z.literal(true), data: z.array(AnonymousFeedbackAdminRow) }).strict());
const AnonymousFeedbackPublicListResponse = registerSchema('AnonymousFeedbackPublicListResponse', z.object({
  success: z.literal(true),
  data: z.array(z.object({
    id: z.number().int().positive(),
    type: z.string(),
    content: z.string(),
    need_reply: z.union([z.number(), z.boolean()]),
    reply_content: z.string().nullable(),
    status: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
  }).strict()),
}).strict());
const AnonymousFeedbackSubmissionRequest = registerSchema('AnonymousFeedbackSubmissionRequest', z.object({
  type: z.enum(['feature', 'usage', 'process', 'team', 'other']),
  content: z.string().trim().min(1).max(2000),
  needReply: z.boolean(),
  client_request_id: z.string().uuid().optional(),
}).passthrough());
const AnonymousFeedbackSubmissionResponse = registerSchema('AnonymousFeedbackSubmissionResponse', z.object({
  success: z.literal(true),
  data: z.object({ idempotent_replay: z.boolean() }).strict().optional(),
}).strict());
const AnonymousFeedbackSubmissionStatusParams = registerSchema('AnonymousFeedbackSubmissionStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const AnonymousFeedbackSubmissionStatusQuery = registerSchema('AnonymousFeedbackSubmissionStatusQuery', z.object({ request_fingerprint: Sha256Fingerprint }).strict());
const AnonymousFeedbackSubmissionStatusResponse = registerSchema('AnonymousFeedbackSubmissionStatusResponse', z.object({
  success: z.literal(true),
  data: z.object({ state: z.enum(['processed', 'not_found', 'conflict']) }).strict(),
}).strict());
const AnonymousFeedbackUpdateIdParams = registerSchema('AnonymousFeedbackUpdateIdParams', z.object({ id: idSchema }).strict());
const AnonymousFeedbackUpdateRequest = registerSchema('AnonymousFeedbackUpdateRequest', z.object({
  status: z.enum(['pending', 'processing', 'completed']).optional(),
  reply_content: z.string().max(2000).optional(),
  is_public: z.boolean().optional(),
  client_request_id: z.string().uuid().optional(),
  base_fingerprint: Sha256Fingerprint.optional(),
  request_fingerprint: Sha256Fingerprint.optional(),
}).passthrough());
const AnonymousFeedbackUpdateStatusParams = registerSchema('AnonymousFeedbackUpdateStatusParams', z.object({ targetId: idSchema, requestId: z.string().uuid() }).strict());
const AnonymousFeedbackUpdateStatusQuery = registerSchema('AnonymousFeedbackUpdateStatusQuery', z.object({ request_fingerprint: Sha256Fingerprint }).strict());
const AnonymousFeedbackUpdateStatusResponse = registerSchema('AnonymousFeedbackUpdateStatusResponse', z.object({
  success: z.literal(true),
  data: z.object({ state: z.enum(['processed', 'not_found', 'target_missing', 'conflict']) }).strict(),
}).strict());
const AnonymousFeedbackDeleteRequest = registerSchema('AnonymousFeedbackDeleteRequest', z.object({ client_request_id: z.string().uuid().optional() }).strict());
const AnonymousFeedbackMutationResponse = registerSchema('AnonymousFeedbackMutationResponse', z.object({
  success: z.literal(true),
  data: z.object({ idempotent_replay: z.boolean().optional() }).strict().optional(),
}).strict());
const AnonymousFeedbackDeleteStatusResponse = registerSchema('AnonymousFeedbackDeleteStatusResponse', z.object({
  success: z.literal(true),
  data: z.object({ state: z.enum(['committed', 'not_found', 'target_missing', 'conflict']) }).strict(),
}).strict());
const ReportSummaryQuery = registerSchema('ReportSummaryQuery', z.object({
  year: z.coerce.number().int().positive().optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
}).strict());
const ReportSummaryYearQuery = registerSchema('ReportSummaryYearQuery', z.object({
  year: z.coerce.number().int().positive().optional(),
}).strict());
const ReportSummaryStatusParams = registerSchema('ReportSummaryStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const ReportSummaryMonthlyStatusQuery = registerSchema('ReportSummaryMonthlyStatusQuery', z.object({
  year: z.coerce.number().int().positive(),
  month: z.coerce.number().int().min(1).max(12),
  fingerprint: Sha256Fingerprint,
}).strict());
const ReportSummaryYearlyStatusQuery = registerSchema('ReportSummaryYearlyStatusQuery', z.object({
  year: z.coerce.number().int().positive(),
  fingerprint: Sha256Fingerprint,
}).strict());
const ReportSummaryRecord = registerSchema('ReportSummaryRecord', z.object({
  id: z.number().int().positive().optional(),
  year: z.number().int().positive(),
  month: z.number().int().min(1).max(12).optional(),
  content_md: z.string().optional(),
  work_summary_md: z.string().optional(),
  key_projects_md: z.string().optional(),
  issues_plan_md: z.string().optional(),
  annual_summary_md: z.string().optional(),
  achievements_md: z.string().optional(),
  shortcomings_md: z.string().optional(),
  next_year_plan_md: z.string().optional(),
  display_content_md: z.string().optional(),
  baseline_fingerprint: Sha256Fingerprint.optional(),
}).passthrough());
const ReportSummaryReadResponse = registerSchema('ReportSummaryReadResponse', z.object({
  success: z.literal(true),
  data: ReportSummaryRecord,
}).strict());
const ReportSummaryWriteRequest = registerSchema('ReportSummaryWriteRequest', z.object({
  contentMd: z.string().optional(),
  work_summary_md: z.string().optional(),
  workSummaryMd: z.string().optional(),
  key_projects_md: z.string().optional(),
  keyProjectsMd: z.string().optional(),
  issues_plan_md: z.string().optional(),
  issuesPlanMd: z.string().optional(),
  annual_summary_md: z.string().optional(),
  annualSummaryMd: z.string().optional(),
  achievements_md: z.string().optional(),
  achievementsMd: z.string().optional(),
  shortcomings_md: z.string().optional(),
  shortcomingsMd: z.string().optional(),
  next_year_plan_md: z.string().optional(),
  nextYearPlanMd: z.string().optional(),
  client_request_id: z.string().uuid().optional(),
  base_fingerprint: Sha256Fingerprint.optional(),
}).passthrough());
const ReportSummaryWriteResponse = registerSchema('ReportSummaryWriteResponse', z.object({
  success: z.literal(true),
  data: ReportSummaryRecord.nullable(),
}).strict());
const ReportSummaryUpdateStatusResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('processed'), data: ReportSummaryRecord }).strict(),
  z.object({ status: z.literal('not_found') }).strict(),
]);
const ReportSummaryUpdateStatusResponse = registerSchema('ReportSummaryUpdateStatusResponse', apiSuccessSchema(ReportSummaryUpdateStatusResult));
const ReportSummaryUpdateConflictResponse = registerSchema('ReportSummaryUpdateConflictResponse', z.object({
  success: z.literal(false),
  error: z.string(),
  message: z.string(),
  code: z.enum(['REPORT_SUMMARY_UPDATE_BASE_CONFLICT', 'REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT']),
  base_fingerprint: Sha256Fingerprint.optional(),
}).strict());
const ReportSummaryUpdateTargetMissingResponse = registerSchema('ReportSummaryUpdateTargetMissingResponse', z.object({
  success: z.literal(false),
  error: z.string(),
  message: z.string(),
  code: z.literal('REPORT_SUMMARY_UPDATE_TARGET_MISSING'),
}).strict());
const ReportSummaryStatusConflictResponse = registerSchema('ReportSummaryStatusConflictResponse', z.object({
  success: z.literal(false),
  error: z.string(),
  code: z.literal('REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT'),
  data: z.object({ status: z.literal('conflict') }).strict(),
}).strict());
const ReportSummaryStatusInvalidResponse = registerSchema('ReportSummaryStatusInvalidResponse', z.object({
  success: z.literal(false),
  error: z.string(),
  code: z.literal('VALIDATION_ERROR'),
  data: z.object({ status: z.literal('conflict') }).strict(),
}).strict());
const WorkflowTemplateNodeInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string(),
  node_order: z.number().int().nonnegative().optional(),
  status_from: z.string(),
  status_to: z.string(),
  approver_type: z.string().optional(),
  approver_value: z.string().optional(),
  is_required: z.boolean().optional(),
}).strict();
const WorkflowTemplateCreateInput = registerSchema('WorkflowTemplateCreateInput', z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  nodes: z.array(WorkflowTemplateNodeInput).optional(),
  client_request_id: z.string().uuid().optional(),
}).strict());
const WorkflowTemplateUpdateInput = registerSchema('WorkflowTemplateUpdateInput', z.object({
  // The legacy PUT supports partial updates. Keyed requests enforce a complete payload in the route.
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  nodes: z.array(WorkflowTemplateNodeInput).optional(),
  base_fingerprint: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
  client_request_id: z.string().uuid().optional(),
}).strict());
const WorkflowTemplateCreateResponse = registerSchema('WorkflowTemplateCreateResponse', z.object({
  success: z.literal(true),
  data: z.object({
    id: z.number().int().positive(),
    idempotent_replay: z.boolean().optional(),
  }).strict(),
  message: z.string(),
}).strict());
const WorkflowTemplateUpdateResponse = registerSchema('WorkflowTemplateUpdateResponse', z.object({
  success: z.literal(true),
  data: z.object({ idempotent_replay: z.boolean().optional() }).strict(),
  message: z.string(),
}).strict());
const WorkflowTemplateDeleteResponse = registerSchema('WorkflowTemplateDeleteResponse', z.object({
  success: z.literal(true),
  data: z.object({}).strict(),
  message: z.string(),
}).strict());
const WorkflowTemplateUpdateConflictResponse = registerSchema('WorkflowTemplateUpdateConflictResponse', z.object({
  message: z.string(),
  code: z.enum(['WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT', 'WORKFLOW_TEMPLATE_UPDATE_REQUEST_CONFLICT']),
  base_fingerprint: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
}).passthrough());
const WorkflowTemplateCreateStatusResponse = registerSchema('WorkflowTemplateCreateStatusResponse', z.object({
  templateId: z.number().int().positive(),
}).strict());
const WorkflowTemplateCreateStatusEnvelopeResponse = registerSchema(
  'WorkflowTemplateCreateStatusEnvelopeResponse',
  apiSuccessSchema(WorkflowTemplateCreateStatusResponse),
);
const WorkflowTemplateCreateDeletedResponse = registerSchema('WorkflowTemplateCreateDeletedResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
  deleted: z.literal(true),
}).passthrough());
const WorkflowTemplateCreateErrorResponse = registerSchema('WorkflowTemplateCreateErrorResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
  required: z.array(z.string()).optional(),
  deleted: z.literal(true).optional(),
}).passthrough());
const WorkflowTemplateCreateRequestParams = registerSchema('WorkflowTemplateCreateRequestParams', z.object({ requestId: z.string().uuid() }).strict());
const WorkflowTemplateCreateStatusQuery = registerSchema('WorkflowTemplateCreateStatusQuery', z.object({
  fingerprint: z.string().regex(/^[0-9a-fA-F]{64}$/),
}).strict());
const WorkflowTemplateUpdateIdParams = registerSchema('WorkflowTemplateUpdateIdParams', z.object({ id: z.string().regex(/^[1-9]\d*$/) }).strict());
const WorkflowTemplateUpdateRequestParams = registerSchema('WorkflowTemplateUpdateRequestParams', z.object({
  id: z.string().regex(/^[1-9]\d*$/),
  requestId: z.string().uuid(),
}).strict());
const WorkflowTemplateUpdateStatusResponse = registerSchema('WorkflowTemplateUpdateStatusResponse', z.discriminatedUnion('state', [
  z.object({ state: z.literal('updated'), templateId: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const WorkflowTemplateUpdateStatusEnvelopeResponse = registerSchema(
  'WorkflowTemplateUpdateStatusEnvelopeResponse',
  apiSuccessSchema(WorkflowTemplateUpdateStatusResponse),
);
const WorkflowTemplateNodeResponse = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  node_order: z.number().int().nonnegative(),
  status_from: z.string(),
  status_to: z.string(),
  approver_type: z.string().nullable().optional(),
  approver_value: z.string().nullable().optional(),
  is_required: z.union([z.boolean(), z.number().int()]).nullable().optional(),
}).passthrough();
const WorkflowTemplateDetailResponse = registerSchema('WorkflowTemplateDetailResponse', z.object({
  id: z.number().int().positive(),
  name: z.string(),
  description: z.string().nullable().optional(),
  nodes: z.array(WorkflowTemplateNodeResponse),
  base_fingerprint: z.string().regex(/^[0-9a-fA-F]{64}$/),
}).passthrough());
const WorkflowTemplateDetailEnvelopeResponse = registerSchema(
  'WorkflowTemplateDetailEnvelopeResponse',
  apiSuccessSchema(WorkflowTemplateDetailResponse),
);
const WorkflowTemplateListItem = registerSchema('WorkflowTemplateListItem', z.object({
  id: z.number().int().positive(),
  name: z.string(),
  node_count: z.number().int().nonnegative(),
  topic_count: z.number().int().nonnegative(),
  creator_name: z.string().nullable().optional(),
}).passthrough());
const WorkflowTemplateListResponse = registerSchema(
  'WorkflowTemplateListResponse',
  apiSuccessSchema(z.array(WorkflowTemplateListItem)),
);
const WorkflowApprovalRecordResponse = registerSchema('WorkflowApprovalRecordResponse', z.object({
  id: z.number().int().positive(),
  topic_id: z.number().int().positive(),
  node_id: z.number().int().positive(),
  approver_id: z.number().int().positive(),
  status: z.string(),
  comment: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  node_name: z.string(),
  approver_name: z.string().nullable().optional(),
}).passthrough());
const WorkflowApprovalRecordsResponse = registerSchema(
  'WorkflowApprovalRecordsResponse',
  apiSuccessSchema(z.array(WorkflowApprovalRecordResponse)),
);
const WorkflowApprovalInput = registerSchema('WorkflowApprovalInput', z.object({
  node_id: z.union([z.number().int().positive(), z.string().min(1)]),
  status: z.enum(['approved', 'rejected']),
  comment: z.string().optional(),
}).strict());
const WorkflowApprovalResponse = registerSchema('WorkflowApprovalResponse', z.object({
  success: z.literal(true),
  data: z.object({
    workflowDecision: z.unknown().optional(),
    explainability: z.unknown(),
  }).strict(),
  message: z.string(),
  workflowDecision: z.unknown().optional(),
  explainability: z.unknown(),
}).strict());
const WorkflowApprovalErrorResponse = registerSchema('WorkflowApprovalErrorResponse', z.object({
  success: z.literal(false),
  error: z.string().optional(),
  message: z.string(),
  code: z.string(),
  workflowDecision: z.unknown().optional(),
  explainability: z.unknown().optional(),
}).passthrough());
const ProductionMaterialDraft = registerSchema('ProductionMaterialDraft', z.object({
  production_id: z.number().int().positive(),
  content_html: z.string(),
  revision: z.number().int().nonnegative(),
  created_by: z.number().int().positive().nullable(),
  updated_by: z.number().int().positive().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
}).strict());
const ProductionMaterialDraftResponse = registerSchema(
  'ProductionMaterialDraftResponse',
  apiSuccessSchema(ProductionMaterialDraft),
);
const ProductionMaterialDraftUpdateRequest = registerSchema('ProductionMaterialDraftUpdateRequest', z.object({
  content_html: z.string(),
  revision: z.number().int().nonnegative(),
}).strict());
const ProductionMaterialResourceInsertionRequest = registerSchema('ProductionMaterialResourceInsertionRequest', z.object({
  resource_ids: z.array(z.number().int().positive()).min(1).max(50),
}).strict());
const ProductionMaterialResourceInsertionItem = registerSchema('ProductionMaterialResourceInsertionItem', z.object({
  resource_id: z.number().int().positive(),
  title: z.string(),
  content_html: z.string(),
}).strict());
const ProductionMaterialResourceInsertionResponse = registerSchema('ProductionMaterialResourceInsertionResponse', z.object({
  success: z.literal(true),
  data: z.array(ProductionMaterialResourceInsertionItem),
  empty_resource_ids: z.array(z.number().int().positive()),
  message: z.string().optional(),
}).strict());
const ProductionMaterialErrorResponse = registerSchema('ProductionMaterialErrorResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
}).passthrough());
const InspirationReadItem = registerSchema('InspirationReadItem', z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  votes: z.union([z.number(), z.string()]),
  voted: z.union([z.number(), z.boolean()]),
  comment_count: z.union([z.number(), z.string()]).optional(),
  creator_id: z.number().int().positive().nullable(),
  creator_name: z.string().nullable().optional(),
  topic_id: z.number().int().positive().nullable().optional(),
  status: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
}).passthrough());
const InspirationCommentReadItem = registerSchema('InspirationCommentReadItem', z.object({
  id: z.number().int().positive(),
  inspiration_id: z.number().int().positive(),
  content: z.string(),
  creator_id: z.number().int().positive(),
  creator_name: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  client_request_id: z.string().nullable().optional(),
}).passthrough());
const InspirationListEnvelopeResponse = registerSchema('InspirationListEnvelopeResponse', z.object({
  success: z.literal(true),
  data: z.array(InspirationReadItem),
  pagination: z.object({ page: z.number().int().positive(), limit: z.number().int().positive(), total: z.number().int().nonnegative() }).strict(),
}).strict());
const InspirationDetailEnvelopeResponse = registerSchema(
  'InspirationDetailEnvelopeResponse',
  apiSuccessSchema(z.object({ inspiration: InspirationReadItem, comments: z.array(InspirationCommentReadItem) }).strict()),
);
const InspirationCreateStatusEnvelopeResponse = registerSchema(
  'InspirationCreateStatusEnvelopeResponse',
  apiSuccessSchema(z.object({ id: z.number().int().positive(), inspiration: InspirationReadItem }).strict()),
);
const InspirationVoteStatusEnvelopeResponse = registerSchema(
  'InspirationVoteStatusEnvelopeResponse',
  apiSuccessSchema(z.object({
    inspirationId: z.number().int().positive(),
    processedVoted: z.boolean(),
    voted: z.boolean(),
    votes: z.number().int().nonnegative(),
  }).strict()),
);
const InspirationMutationEnvelopeResponse = <T extends z.ZodTypeAny>(name: string, dataSchema: T) => registerSchema(
  name,
  z.object({
    success: z.literal(true),
    data: dataSchema,
    message: z.string(),
  }).strict(),
);
const InspirationCreateMutationResponse = InspirationMutationEnvelopeResponse('InspirationCreateMutationResponse', z.object({
  message: z.string(),
  id: z.number().int().positive(),
  inspiration: InspirationReadItem,
  idempotent_replay: z.boolean(),
}).strict());
const InspirationCommentMutationResponse = InspirationMutationEnvelopeResponse('InspirationCommentMutationResponse', z.object({
  message: z.string(),
  comment: InspirationCommentReadItem,
  comment_count: z.number().int().nonnegative(),
  idempotent_replay: z.boolean(),
}).strict());
const InspirationVoteMutationResponse = InspirationMutationEnvelopeResponse('InspirationVoteMutationResponse', z.object({
  message: z.string(),
  voted: z.boolean(),
  processedVoted: z.boolean().optional(),
  votes: z.number().int().nonnegative().optional(),
  idempotent_replay: z.boolean().optional(),
}).strict());
const InspirationDeleteMutationResponse = InspirationMutationEnvelopeResponse('InspirationDeleteMutationResponse', z.object({
  message: z.string(),
}).strict());
const InspirationPromoteMutationResponse = InspirationMutationEnvelopeResponse('InspirationPromoteMutationResponse', z.object({
  message: z.string(),
  topicId: z.number().int().positive(),
}).strict());
const InspirationReadErrorResponse = registerSchema('InspirationReadErrorResponse', z.object({
  success: z.literal(false).optional(),
  error: z.string().optional(),
  message: z.string(),
  code: z.string().optional(),
  deleted: z.literal(true).optional(),
}).passthrough());
const InspirationListQuery = registerSchema('InspirationListQuery', z.object({
  search: z.string().optional(),
  category: z.string().optional(),
  page: z.string().regex(/^\d+$/).optional().describe('正整数，默认为 1；计算后的偏移量须为安全整数'),
  limit: z.string().regex(/^\d+$/).optional().describe('每页 1 至 100 条，默认为 20'),
}).strict());
const InspirationIdParams = registerSchema('InspirationIdParams', z.object({ id: z.string().regex(/^[1-9]\d*$/) }).strict());
const InspirationRequestParams = registerSchema('InspirationRequestParams', z.object({ requestId: z.string().uuid() }).strict());
const LegacyPomodoroStart = registerSchema('LegacyPomodoroStart', z.object({ duration: z.number().int().min(1).max(180).optional(), topic_id: z.number().int().positive().nullable().optional() }).strict());
const LegacyPomodoroActiveSession = registerSchema('LegacyPomodoroActiveSession', z.object({
  id: z.number().int().positive(),
  sessionId: z.number().int().positive(),
  duration: z.number().int().positive(),
  topicId: z.number().int().positive().nullable(),
  startedAt: z.string(),
  remainingSeconds: z.number().int().nonnegative(),
}).strict());
const LegacyPomodoroActiveResponse = registerSchema('LegacyPomodoroActiveResponse', z.object({
  session: LegacyPomodoroActiveSession.nullable(),
}).strict());
const LegacyMessageReadStatusResponse = registerSchema('LegacyMessageReadStatusResponse', z.discriminatedUnion('state', [
  z.object({ state: z.literal('available'), id: z.number().int().positive(), read: z.boolean() }).strict(),
  z.object({ state: z.literal('missing') }).strict(),
]));
const StandardMessageReadStatusResponse = registerSchema(
  'StandardMessageReadStatusResponse',
  apiSuccessSchema(LegacyMessageReadStatusResponse),
);
const LegacyMessageReadStatusError = registerSchema('LegacyMessageReadStatusError', z.union([
  z.object({ message: z.string() }).passthrough(),
  z.object({ success: z.literal(false), error: z.string(), code: z.string().optional() }).passthrough(),
  z.object({ success: z.literal(false), code: z.literal('INTERNAL_ERROR'), message: z.string() }).strict(),
]));
const LegacyMessageRequestStatusParams = registerSchema('LegacyMessageRequestStatusParams', z.object({ requestId: z.string().uuid() }).strict());
const LegacyMessageReadAllRequestStatusData = registerSchema('LegacyMessageReadAllRequestStatusData', z.discriminatedUnion('state', [
  z.object({ state: z.literal('processed'), updatedCount: z.number().int().nonnegative() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const LegacyMessageReadAllRequestStatusResponse = registerSchema(
  'LegacyMessageReadAllRequestStatusResponse',
  apiSuccessSchema(LegacyMessageReadAllRequestStatusData),
);
const LegacyMessageClearRequestStatusData = registerSchema('LegacyMessageClearRequestStatusData', z.discriminatedUnion('state', [
  z.object({ state: z.literal('cleared'), deletedCount: z.number().int().nonnegative() }).strict(),
  z.object({ state: z.literal('not_found') }).strict(),
]));
const LegacyMessageClearRequestStatusResponse = registerSchema(
  'LegacyMessageClearRequestStatusResponse',
  apiSuccessSchema(LegacyMessageClearRequestStatusData),
);
const LegacyIdParams = registerSchema('LegacyIdParams', z.object({ id: idSchema }).strict());
const WorkflowSourceSnapshotQuery = registerSchema('WorkflowSourceSnapshotQuery', z.object({
  version: z.string().min(1).max(64),
  source_topic_id: idSchema.optional(),
}).strict());
const WorkflowSourceSnapshotResponse = registerSchema('WorkflowSourceSnapshotResponse', z.object({
  production_id: z.number().int().positive(),
  source_topic_id: z.number().int().positive(),
  source_topic_title: z.string(),
  version: z.string(),
  content: z.string(),
  content_markdown: z.string().nullable(),
  status: z.string(),
  created_at: z.string(),
  version_timestamp: z.string().nullable(),
  operator_name: z.string().nullable(),
}).strict());
const WorkflowSourceSnapshotError = registerSchema('WorkflowSourceSnapshotError', z.object({
  message: z.string(),
  required: z.array(z.string()).optional(),
}).passthrough());

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

const errorResponses = {
  400: { description: '请求参数不合法', content: { 'application/json': { schema: ApiError } } },
  401: { description: '未登录或登录已失效', content: { 'application/json': { schema: ApiError } } },
  403: { description: '权限不足', content: { 'application/json': { schema: ApiError } } },
  404: { description: '资源不存在', content: { 'application/json': { schema: ApiError } } },
  409: { description: '业务状态冲突', content: { 'application/json': { schema: ApiError } } },
  500: { description: '服务端内部错误', content: { 'application/json': { schema: ApiError } } },
};

registry.registerPath({
  method: 'get',
  path: '/api/v1/auth-rollout/status',
  tags: ['Auth Rollout Governance'],
  summary: '查询 Auth 灰度运行状态',
  description: '管理员只读诊断接口。接受当前 legacy Bearer JWT，不修改灰度配置。',
  security: [{ bearerAuth: [] }],
  request: { query: authRolloutStatusQuerySchema },
  responses: {
    200: { description: '灰度模式、用户诊断、指标、风险和审计', content: { 'application/json': { schema: AuthRolloutStatusResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/home-attention',
  tags: ['Dashboard (Legacy)'],
  summary: '获取首页关注事项汇总',
  description: '需要登录。选题关注事项按当前账号现有全内容可见范围或本人创建/负责范围统计；今日发布任务另遵循发布列表范围（本人创建、负责或发布记录操作人）。逾期、两日内截止和阶段停留超过两日的数量可重叠；选题 total 去重，列表各最多返回 8 条。今日任务仅含发布中选题的待发布/已定时记录，已发布或发布异常不算待处理；同一选题任一平台已发布则不再出现在任务中。管理员/负责人且有 creator:data:view 权限时，另返回每个账号最新一次同步结果为失败或部分失败的记录；正在执行的后续任务会取代旧结果，成功后异常自动移除，不返回同步错误原文。另按现有 production:update 权限及创作编辑范围汇总待审核稿件，不包含正文，也不代表存在专属指定审核人。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '按当前账号内容范围汇总的首页关注事项', content: { 'application/json': { schema: HomeAttentionSummary } } },
    401: { description: '未登录或登录已失效', content: { 'application/json': { schema: HomeAttentionError } } },
    403: { description: '当前账号需要先修改密码', content: { 'application/json': { schema: HomeAttentionError } } },
    500: { description: '关注事项汇总暂时不可用', content: { 'application/json': { schema: HomeAttentionError } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/home-activity',
  tags: ['Dashboard (Legacy)'],
  summary: '获取首页最近变化',
  description: '需要登录。返回当前账号可见范围内的稿件显式版本历史、稿件批注/回复和选题状态历史；最多 12 条，仅返回标题、类型、时间和站内链接，不返回稿件正文、批注正文或历史备注。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '按当前账号内容可见范围汇总的最近变化', content: { 'application/json': { schema: HomeActivitySummary } } },
    401: { description: '未登录或登录已失效', content: { 'application/json': { schema: HomeAttentionError } } },
    403: { description: '当前账号需要先修改密码', content: { 'application/json': { schema: HomeAttentionError } } },
    500: { description: '最近变化暂时不可用', content: { 'application/json': { schema: HomeAttentionError } } },
  },
});

for (const path of ['/api/v1/auth/mobile/login', '/api/v1/auth/mobile/refresh'] as const) {
  const login = path.endsWith('/login');
  registry.registerPath({ method: 'post', path, tags: ['Auth Mobile (Experimental)'], summary: login ? '移动端实验性登录' : '移动端实验性 token 轮换', 'x-experimental': true,
    request: { body: { content: { 'application/json': { schema: login ? AuthV1LoginRequest : AuthV1MobileRefreshRequest } } } },
    responses: { 200: { description: '移动端会话凭据', content: { 'application/json': { schema: login ? AuthV1MobileLoginResponse : AuthV1MobileRefreshResponse } } }, ...errorResponses } });
}
registry.registerPath({ method: 'post', path: '/api/v1/auth/mobile/logout', tags: ['Auth Mobile (Experimental)'], summary: '撤销当前移动会话', 'x-experimental': true, security: [{ bearerAuth: [] }], responses: { 200: { description: '会话已撤销', content: { 'application/json': { schema: AuthV1LogoutResponse } } }, ...errorResponses } });
registry.registerPath({ method: 'get', path: '/api/v1/auth/mobile/session', tags: ['Auth Mobile (Experimental)'], summary: '查询当前移动会话', 'x-experimental': true, security: [{ bearerAuth: [] }], responses: { 200: { description: '当前会话', content: { 'application/json': { schema: AuthV1MobileSessionResponse } } }, ...errorResponses } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/topics',
  tags: ['Topics'],
  summary: '获取选题列表',
  description: '筛选条件在分页前应用。topic_filter=mine 仅返回当前账号创建或负责的选题；topic_filter=active 仅返回已通过、创作中、成片制作或发布中的选题。topic_filter 与 status、search 取交集，并且不会扩大账号原有的数据查看范围。',
  security: [{ bearerAuth: [] }],
  request: { query: topicQuerySchema },
  responses: {
    200: { description: '选题分页列表', content: { 'application/json': { schema: TopicListResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/workflow-templates/topic/{topicId}/records',
  tags: ['Workflow Templates (Legacy)'],
  summary: '获取选题审批记录',
  description: '需要登录，并按当前账号的逐条选题访问范围校验。成功结果使用统一 API 信封；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: registerSchema('WorkflowApprovalRecordsParams', z.object({ topicId: z.string().regex(/^[1-9]\d*$/) }).strict()) },
  responses: {
    200: { description: '当前账号有权查看的审批记录', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalRecordsResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    403: { description: '当前账号无权查看该选题审批记录', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    404: { description: '选题不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '审批记录读取失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/workflow-templates/topic/{topicId}/approve',
  tags: ['Workflow Templates (Legacy)'],
  summary: '提交选题审批结果',
  description: '需要登录。保留当前选题的逐条访问权限、合法审批人检查、状态机校验、原子阶段更新和发布任务完成判定；成功或失败均返回标准响应信封，且禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: {
    params: registerSchema('WorkflowApprovalParams', z.object({ topicId: z.string().regex(/^[1-9]\d*$/) }).strict()),
    body: { content: { 'application/json': { schema: WorkflowApprovalInput } } },
  },
  responses: {
    200: { description: '审批结果已记录', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalResponse } } },
    400: { description: '输入、当前阶段或工作流策略不允许此审批', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
    403: { description: '当前账号无权审批此选题或节点', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
    404: { description: '选题或审批节点不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
    409: { description: '选题阶段已变化或仍有未处理的发布任务', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
    500: { description: '审批操作失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowApprovalErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/workflow-templates',
  tags: ['Workflow Templates (Legacy)'],
  summary: '获取审批流模板列表',
  description: '需要登录；成功结果使用统一 API 信封，模板列表字段保持原样。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '模板列表', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateListResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '模板列表读取失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/login',
  tags: ['Auth (Experimental)'],
  summary: '实验性 v1 登录',
  description: '默认关闭；生产仅在独立批准且命中明确用户 ID allowlist 时可用。',
  'x-experimental': true,
  request: { body: { content: { 'application/json': { schema: AuthV1LoginRequest } } } },
  responses: {
    200: { description: 'Web 会话创建成功；Refresh Token 仅通过 HttpOnly Cookie 交付', content: { 'application/json': { schema: AuthV1WebLoginResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/refresh',
  tags: ['Auth (Experimental)'],
  summary: '实验性 token 轮换',
  description: 'Web 模式只从 HttpOnly Cookie 读取 Refresh Token，并要求 Origin 与 CSRF Header。',
  'x-experimental': true,
  request: { body: { content: { 'application/json': { schema: AuthV1WebRefreshRequest } } } },
  responses: {
    200: { description: '轮换成功；新 Refresh Token 仅通过 Cookie 交付', content: { 'application/json': { schema: AuthV1WebRefreshResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/logout',
  tags: ['Auth (Experimental)'],
  summary: '撤销当前实验性会话',
  description: '只影响 v1 session，不改变 legacy logout。',
  'x-experimental': true,
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '会话已撤销', content: { 'application/json': { schema: AuthV1LogoutResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/auth/sessions',
  tags: ['Auth (Experimental)'],
  summary: '查询当前用户实验性会话',
  description: '不返回 token hash、完整 User-Agent 或 IP。',
  'x-experimental': true,
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '活跃会话列表', content: { 'application/json': { schema: AuthV1SessionsResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/topics/{id}',
  tags: ['Topics'],
  summary: '获取选题详情',
  security: [{ bearerAuth: [] }],
  request: { params: TopicIdParams },
  responses: {
    200: { description: '选题详情与历史', content: { 'application/json': { schema: TopicResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/topics',
  tags: ['Topics'],
  summary: '创建选题',
  description: '仍要求 topic:create。可选 client_request_id 为 UUID；同一操作者及相同规范化载荷重放返回原 topicId，不同操作者或载荷复用编号返回 409。旧客户端可继续省略请求编号。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: TopicCreateRequest } } } },
  responses: {
    200: { description: '选题创建成功', content: { 'application/json': { schema: TopicCreatedResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/topics/create-requests/{requestId}',
  tags: ['Topics'],
  summary: '只读核实选题创建结果',
  description: '只需要登录，状态按当前操作者与请求编号隔离；只返回 created + topicId 或 not_found，不返回选题内容。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicCreateRequestStatusParams },
  responses: {
    200: { description: '当前操作者的最小化创建状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicCreateRequestStatusResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/topics/{id}/assignable-users',
  tags: ['Topics (Legacy)'],
  summary: '读取当前选题可指派负责人',
  description: '需要 topic:update 或 topic:audit。topic:update 按现有 canEditTopic 数据范围检查；topic:audit 仅可为待审核选题读取。只返回启用且非管理员用户的 id、name、role、enabled，不要求 user:view；响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '当前选题可指派负责人', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersResponse } } },
    400: { description: '选题编号无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersErrorResponse } } },
    403: { description: '权限不足或不在当前选题范围内', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersErrorResponse } } },
    404: { description: '选题不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersErrorResponse } } },
    500: { description: '负责人名单读取失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: TopicAssignableUsersErrorResponse } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/content-topics',
  tags: ['Resource Center (Legacy)'],
  summary: '读取主题内容资产',
  description: '需要 resource:view 和 topic:view；选题及关联资料按当前操作者逐条可见范围计算。分页提供统一 page/limit/total，并保留 page_size/total_pages；分析指标和维度覆盖字段保持现有含义。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { query: ContentTopicAssetsQuery },
  responses: {
    200: { description: '按当前选题和资料访问范围返回的主题资产分页列表与汇总', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ContentTopicAssetsResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/resources',
  tags: ['Resource Center (Legacy)'],
  summary: '读取资料列表',
  description: '需要 resource:view。按当前操作者的资料可见范围筛选；支持类型、分类、父分类、状态、可见范围、负责人、标签及关键词过滤。分页统一返回 page/limit/total，并保留旧客户端所需的 page_size/total_pages 字段。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { query: ResourceCenterResourceListQuery },
  responses: {
    200: { description: '当前操作者可访问的资料分页列表', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ResourceCenterResourceListResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/resource-center/resources',
  tags: ['Resource Center (Legacy)'],
  summary: '创建资料',
  description: '需要 resource:create。新客户端可传 UUID client_request_id；同一操作者及相同规范化载荷返回原资料 ID，其他操作者或不同载荷复用编号返回 409。旧客户端省略请求编号时保留原创建行为。创建、审计和请求回执同事务提交。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: ResourceCreateRequest } } } },
  responses: {
    201: { description: '资料已创建', content: { 'application/json': { schema: ResourceCreatedResponse } } },
    200: { description: '创建结果已确认并重放原资料 ID', content: { 'application/json': { schema: ResourceCreatedResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/resources/create-requests/{requestId}',
  tags: ['Resource Center (Legacy)'],
  summary: '只读核实资料创建结果',
  description: '只需要登录。状态按当前操作者与请求编号隔离，只返回 created + resourceId 或 not_found，不返回资料内容。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceCreateRequestStatusParams },
  responses: {
    200: { description: '当前操作者的最小化创建状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ResourceCreateRequestStatusResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/resource-center/categories',
  tags: ['Resource Center (Legacy)'],
  summary: '创建资料分类',
  description: '需要 resource:category_manage。新客户端可传 UUID client_request_id；分类行和操作者隔离回执同事务提交。相同操作者、资料库、请求编号和载荷重放返回原分类 ID；请求编号复用到不同目标或载荷返回 409。旧客户端省略编号时保留原创建行为。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: ResourceCategoryCreateRequest } } } },
  responses: {
    201: { description: '分类创建成功或已确认先前创建结果', content: { 'application/json': { schema: ResourceCreatedResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/resource-center/categories/{id}',
  tags: ['Resource Center (Legacy)'],
  summary: '更新资料分类',
  description: '需要 resource:category_manage。键控请求需附 UUID client_request_id 和 library_type；分类树路径及请求回执同事务提交。相同操作者、分类、资料库、请求编号和载荷重放不会重复更新；旧客户端可省略请求编号。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceCategoryUpdateIdParams, body: { content: { 'application/json': { schema: ResourceCategoryUpdateRequest } } } },
  responses: { 200: { description: '分类已更新或已确认先前更新结果' }, ...errorResponses },
});

registry.registerPath({
  method: 'delete',
  path: '/api/resource-center/categories/{id}',
  tags: ['Resource Center (Legacy)'],
  summary: '删除资料分类',
  description: '需要 resource:category_manage。键控请求的 client_request_id、library_type 与分类删除同事务提交；重放原编号只返回原删除结果。存在资料或子分类时拒绝删除。旧客户端可沿用无编号请求。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceCategoryUpdateIdParams, body: { content: { 'application/json': { schema: ResourceCategoryDeleteRequest } } } },
  responses: { 200: { description: '分类已删除或已确认先前删除结果' }, ...errorResponses },
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/categories/mutation-requests/{requestId}',
  tags: ['Resource Center (Legacy)'],
  summary: '只读核实资料分类操作结果',
  description: '需要 resource:category_manage，并提供 64 位 SHA-256 fingerprint。状态按操作者、请求编号和原载荷指纹隔离；返回 created/updated/deleted + categoryId 或 not_found。响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceCategoryMutationStatusParams, query: ResourceCategoryMutationStatusQuery },
  responses: {
    200: { description: '当前操作者的最小化操作状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ResourceCategoryMutationStatusResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/backup/create',
  tags: ['Backup (Legacy)'],
  summary: '创建应用备份',
  description: '需要 system:backup。新客户端提供 UUID client_request_id；相同操作者和编号在备份文件保留期间只返回同一备份。旧客户端可继续不带编号创建，但无法通过结果状态接口恢复该请求。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: BackupCreateRequest } } } },
  responses: {
    200: { description: '备份已创建或同请求结果已恢复', headers: backupNoStoreHeaders, content: { 'application/json': { schema: BackupCreateResponse } } },
    400: backupError('请求编号无效'),
    401: backupError('未登录或登录已失效'),
    403: backupError('缺少 system:backup 权限'),
    409: backupError('备份正在进行'),
    500: backupError('备份创建失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/backup/create-requests/{requestId}',
  tags: ['Backup (Legacy)'],
  summary: '只读核实备份创建结果',
  description: '需要 system:backup。状态按当前操作者和 UUID 隔离；仅返回 created + name、pending 或 not_found，不暴露文件路径。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: BackupCreateRequestStatusParams },
  responses: {
    200: { description: '当前操作者的最小化备份状态', headers: backupNoStoreHeaders, content: { 'application/json': { schema: BackupCreateRequestStatusResponse } } },
    400: backupError('请求编号无效'),
    401: backupError('未登录或登录已失效'),
    403: backupError('缺少 system:backup 权限'),
    500: backupError('暂时无法核实备份状态'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/backup/list',
  tags: ['Backup (Legacy)'],
  summary: '查询应用备份列表',
  description: '需要 system:backup。只返回备份文件名、大小和时间，不暴露服务器路径；响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '应用备份列表', headers: backupNoStoreHeaders, content: { 'application/json': { schema: BackupFileListResponse } } },
    401: backupError('未登录或登录已失效'),
    403: backupError('缺少 system:backup 权限'),
    500: backupError('获取备份列表失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/backup/inventory',
  tags: ['Backup (Legacy)'],
  summary: '查询服务器备份清单',
  description: '需要 system:backup。仅汇总白名单来源，不暴露绝对路径；只读响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '备份文件及来源状态', headers: backupNoStoreHeaders, content: { 'application/json': { schema: BackupInventoryResponse } } },
    401: backupError('未登录或登录已失效'),
    403: backupError('缺少 system:backup 权限'),
    500: backupError('获取备份清单失败'),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/backup/{name}',
  tags: ['Backup (Legacy)'],
  summary: '删除应用备份',
  description: '需要 system:backup。仅允许删除应用内备份目录中的合法备份文件；应急、定时及其他来源只提供下载。响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: registerSchema('BackupNameParams', z.object({ name: z.string() }).strict()) },
  responses: {
    200: { description: '备份已删除', headers: backupNoStoreHeaders, content: { 'application/json': { schema: BackupDeleteResponse } } },
    400: backupError('备份文件名无效'),
    401: backupError('未登录或登录已失效'),
    403: backupError('缺少 system:backup 权限'),
    404: backupError('备份文件不存在'),
    500: backupError('删除失败'),
  },
});

const backupDownloadResponses = {
  200: { description: '备份文件', headers: backupNoStoreHeaders, content: { 'application/octet-stream': { schema: { type: 'string' as const, format: 'binary' } } } },
  400: backupError('备份文件名无效'),
  401: backupError('未登录或登录已失效'),
  403: backupError('缺少 system:backup 权限'),
  404: backupError('备份文件不存在'),
  500: backupError('下载失败'),
};

registry.registerPath({
  method: 'get',
  path: '/api/backup/download/{name}',
  tags: ['Backup (Legacy)'],
  summary: '下载应用备份',
  description: '需要 system:backup。仅允许下载应用内备份目录中的合法备份文件；错误响应使用标准信封，响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: registerSchema('BackupDownloadNameParams', z.object({ name: z.string() }).strict()) },
  responses: backupDownloadResponses,
});

registry.registerPath({
  method: 'get',
  path: '/api/backup/download/{source}/{name}',
  tags: ['Backup (Legacy)'],
  summary: '下载指定来源的备份',
  description: '需要 system:backup。来源须属于服务端配置白名单；错误响应使用标准信封，响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: registerSchema('BackupInventoryDownloadParams', z.object({ source: z.string(), name: z.string() }).strict()) },
  responses: backupDownloadResponses,
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/resources/{id}/audit',
  tags: ['Resource Center (Legacy)'],
  summary: '读取资料审计记录',
  description: '需要 resource:audit，并按现有资料访问范围检查目标资料。分页提供统一 page/limit/total 字段，同时保留旧 page_size 字段。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceUpdateIdParams, query: ResourceAuditListQuery },
  responses: {
    200: { description: '当前操作者可访问资料的审计记录分页列表', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ResourceAuditListResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/resource-center/resources/{id}',
  tags: ['Resource Center (Legacy)'],
  summary: '更新资料',
  description: '仍要求 resource:update 和现有资料编辑范围权限。新客户端可传 UUID client_request_id；资料字段、标签、审计记录和操作者/资料/载荷回执在同一事务提交。相同操作者、资料、请求编号与载荷重放返回原成功响应且不重复写审计；编号跨操作者、资料或载荷复用时返回 409。旧客户端省略请求编号时保留原更新行为。',
  security: [{ bearerAuth: [] }],
  request: {
    params: ResourceUpdateIdParams,
    body: { content: { 'application/json': { schema: ResourceUpdateRequest } } },
  },
  responses: {
    200: { description: '资料已更新或已确认此前更新', content: { 'application/json': { schema: ResourceUpdatedResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resource-center/resources/{id}/update-requests/{requestId}',
  tags: ['Resource Center (Legacy)'],
  summary: '只读核实资料更新结果',
  description: '只需要登录。状态按当前操作者、资料编号和请求编号隔离，只返回 updated + resourceId 或 not_found，不返回资料内容。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ResourceUpdateRequestStatusParams },
  responses: {
    200: { description: '当前操作者和目标资料的最小化更新状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ResourceUpdateRequestStatusResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resources',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '读取旧资源列表',
  description: '需要登录；非特权用户仅读取本人上传的资源。该只读兼容接口已标记弃用，后续资料管理请使用资料中心。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { query: LegacyResourceListQuery },
  responses: {
    200: { description: '旧资源列表及分页信息', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyResourceListResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    500: legacyResourceError('读取资源列表失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resources/archives',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '读取旧归档列表',
  description: '需要登录；非特权用户仅读取本人上传的归档。保留现有平铺分页字段，并额外提供 pagination 元数据。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { query: LegacyArchiveListQuery },
  responses: {
    200: { description: '旧归档列表及分页信息', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyArchiveListResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    500: legacyResourceError('读取归档列表失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resources/archives/{id}',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '读取旧归档详情',
  description: '需要登录，并按归档上传者范围授权；已删除归档对活动详情读取不可见。响应使用统一成功结果。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '归档详情与快照内容', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyArchiveDetailResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('无权查看该归档'),
    404: legacyResourceError('归档不存在或已删除'),
    500: legacyResourceError('读取归档详情失败'),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/resources/archives/{id}',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '软删除旧归档',
  description: '需要 resource:delete 和归档上传者范围。删除写入资源审计记录并保留内容，可由资料中心恢复；并发删除只允许一次状态转换。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '归档已软删除', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyArchiveDeleteResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('缺少删除权限或无权删除该归档'),
    404: legacyResourceError('归档不存在'),
    500: legacyResourceError('删除归档失败；事务失败时归档保持原状'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resources/categories',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '读取旧资源分类',
  description: '需要登录；非特权用户只读取本人资源使用的分类。后续分类管理请使用资料中心。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '分类名称列表', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyResourceCategoriesResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    500: legacyResourceError('读取分类列表失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/resources/{id}',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '读取旧资源详情',
  description: '需要登录，并按资源上传者范围授权。后续资料管理请使用资料中心。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '旧资源详情', headers: legacyResourceResponseHeaders, content: { 'application/json': { schema: LegacyResourceDetailResponse } } },
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('无权查看该资源'),
    404: legacyResourceError('资源不存在'),
    500: legacyResourceError('读取资源详情失败'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/resources',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '已停用的旧资源创建接口',
  description: '保留兼容响应并指向资料中心 successor-version；资源创建请使用资料中心接口。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('缺少 resource:create 权限'),
    410: legacyResourceError('旧资料写入接口已停用，请使用资料中心'),
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/resources/{id}',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '已停用的旧资源更新接口',
  description: '保留兼容响应并指向资料中心 successor-version；资料更新请使用资料中心接口。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('缺少 resource:update 权限'),
    410: legacyResourceError('旧资料写入接口已停用，请使用资料中心'),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/resources/{id}',
  tags: ['Resources (Deprecated Legacy)'],
  deprecated: true,
  summary: '已停用的旧资源删除接口',
  description: '保留兼容响应并指向资料中心 successor-version；资料删除请使用资料中心接口。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    401: legacyResourceError('未登录或登录已失效'),
    403: legacyResourceError('缺少 resource:delete 权限'),
    410: legacyResourceError('旧资料写入接口已停用，请使用资料中心'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/productions/{id}/material-draft',
  tags: ['Production Materials (Legacy)'],
  summary: '读取创作资料草稿',
  description: '需要 production:view，并按具体创作记录的查看范围授权。草稿独立于正式稿件保存。成功结果使用统一响应信封；所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '创作资料草稿', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialDraftResponse } } },
    400: { description: '创作 ID 无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    403: { description: '缺少创作查看权限或无权查看该创作', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    404: { description: '创作记录不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    500: { description: '读取创作资料草稿失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/productions/{id}/material-draft',
  tags: ['Production Materials (Legacy)'],
  summary: '保存创作资料草稿',
  description: '需要 production:update，且按具体创作记录的编辑范围授权。使用 revision 防止覆盖并发修改；已通过审核的稿件为只读。成功结果使用统一响应信封，保留状态码与旧 message 字段；所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: {
    params: LegacyIdParams,
    body: { content: { 'application/json': { schema: ProductionMaterialDraftUpdateRequest } } },
  },
  responses: {
    200: { description: '草稿已保存并返回已提交版本', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialDraftResponse } } },
    400: { description: '创作 ID 或草稿版本无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    403: { description: '缺少创作编辑权限或无权修改该创作', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    404: { description: '创作记录不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    409: { description: '草稿已被其他人更新', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    413: { description: '草稿内容过长', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    423: { description: '已通过审核的稿件为只读状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    500: { description: '保存创作资料草稿失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/productions/{id}/material-draft/resources',
  tags: ['Production Materials (Legacy)'],
  summary: '读取创作资料库正文以插入草稿',
  description: '需要 production:update 与 resource:view，并分别检查创作编辑范围和资料库可访问范围。单次最多 50 项；成功结果使用统一响应信封，保留原资料正文、空正文 ID 及 message；所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: {
    params: LegacyIdParams,
    body: { content: { 'application/json': { schema: ProductionMaterialResourceInsertionRequest } } },
  },
  responses: {
    200: { description: '可插入正文的资料及无正文资料 ID', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialResourceInsertionResponse } } },
    400: { description: '创作 ID 或资料 ID 无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    403: { description: '缺少所需权限或无权修改该创作', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    404: { description: '创作或资料不存在、已删除或无权访问', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
    500: { description: '读取资料正文失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ProductionMaterialErrorResponse } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/workflow/production/{id}/source-snapshot',
  tags: ['Workflow (Legacy)'],
  summary: '读取精确创作来源快照',
  description: '需要 production:view，且访问范围需覆盖服务端从精确创作版本记录推导出的来源选题。客户端只指定创作记录与版本；可选 source_topic_id 仅作为一致性约束，不能选择或扩大读取范围。历史 source_topic_id 缺失、版本无唯一匹配或来源选题已无效时返回不可用，不回退当前稿。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams, query: WorkflowSourceSnapshotQuery },
  responses: {
    200: { description: '精确来源选题与历史版本正文', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotResponse } } },
    400: { description: '来源版本参数无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotError } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotError } } },
    403: { description: '缺少创作查看权限或来源选题访问范围', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotError } } },
    404: { description: '来源记录缺失、历史归属未知或版本不唯一', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotError } } },
    500: { description: '读取来源快照失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowSourceSnapshotError } } },
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/v1/topics/{id}',
  tags: ['Topics'],
  summary: '更新选题',
  security: [{ bearerAuth: [] }],
  request: {
    params: TopicIdParams,
    body: { content: { 'application/json': { schema: updateTopicInputSchema } } },
  },
  responses: {
    200: { description: '选题更新成功', content: { 'application/json': { schema: TopicMutationResponse } } },
    ...errorResponses,
  },
});

registry.registerPath({ method: 'delete', path: '/api/v1/topics/{id}', tags: ['Topics'], summary: '删除选题', security: [{ bearerAuth: [] }], request: { params: TopicIdParams }, responses: { 200: { description: '选题已删除', content: { 'application/json': { schema: TopicMutationResponse } } }, ...errorResponses } });
registry.registerPath({ method: 'post', path: '/api/v1/topics/{id}/audit', tags: ['Topics'], summary: '审核选题', security: [{ bearerAuth: [] }], request: { params: TopicIdParams, body: { content: { 'application/json': { schema: auditTopicInputSchema } } } }, responses: { 200: { description: '审核完成', content: { 'application/json': { schema: TopicMutationResponse } } }, ...errorResponses } });
registry.registerPath({ method: 'post', path: '/api/v1/topics/{id}/status', tags: ['Topics'], summary: '变更选题状态', security: [{ bearerAuth: [] }], request: { params: TopicIdParams, body: { content: { 'application/json': { schema: transitionTopicInputSchema } } } }, responses: { 200: { description: '状态已变更', content: { 'application/json': { schema: TopicMutationResponse } } }, ...errorResponses } });

const topicReadNoStoreHeaders = { 'Cache-Control': { schema: { type: 'string' as const, enum: ['no-store'] } } };
const TopicStageRepairData = z.object({ stage: z.enum(['production', 'shooting', 'publishing']), created: z.boolean() }).strict();
const TopicStageRepairLegacyResponse = registerSchema('TopicStageRepairLegacyResponse', z.object({
  success: z.literal(true),
  data: TopicStageRepairData,
  message: z.string(),
}).strict());
const TopicStageRepairV1Response = registerSchema('TopicStageRepairV1Response', apiSuccessSchema(TopicStageRepairData));
const TopicStageRepairLegacyError = registerSchema('TopicStageRepairLegacyError', z.object({
  success: z.literal(false),
  error: z.string().optional(),
  message: z.string().optional(),
  code: z.string().optional(),
}).passthrough());
for (const [path, v1] of [['/api/topics/{id}/repair-stage-record', false], ['/api/v1/topics/{id}/repair-stage-record', true]] as const) {
  registry.registerPath({
    method: 'post', path, tags: [v1 ? 'Topics' : 'Topics (Legacy)'], summary: '补齐当前选题阶段记录',
    description: '需要 topic:update 和逐条编辑权限。传入 expected_status 时，阶段变化返回 409；旧调用可省略。已完成选题不会自动补建历史。',
    security: [{ bearerAuth: [] }],
    request: { params: TopicIdParams, body: { required: false, content: { 'application/json': { schema: repairStageRecordInputSchema } } } },
    responses: {
      200: { description: '补建成功或记录已存在', headers: topicReadNoStoreHeaders, content: { 'application/json': { schema: v1 ? TopicStageRepairV1Response : TopicStageRepairLegacyResponse } } },
      ...Object.fromEntries([400, 401, 403, 404, 409, 500].map((status) => [status, {
        description: status === 409 ? '阶段已变化或当前阶段不能补建' : '请求无效、无权或暂时无法处理',
        headers: topicReadNoStoreHeaders,
        content: { 'application/json': { schema: v1 ? ApiError : TopicStageRepairLegacyError } },
      }])),
    },
  });
}
const topicDimensionError = (description: string) => ({
  description,
  headers: topicReadNoStoreHeaders,
  content: { 'application/json': { schema: TopicAssetDimensionErrorResponse } },
});
const topicResourceError = (description: string, noStore = false) => ({
  description,
  ...(noStore ? { headers: topicReadNoStoreHeaders } : {}),
  content: { 'application/json': { schema: TopicResourceErrorResponse } },
});
registry.registerPath({
  method: 'get',
  path: '/api/topics/{id}/asset-dimensions',
  tags: ['Topics'],
  summary: '读取选题内容维度',
  description: '需要 topic:view 权限，且必须能查看该选题。成功、权限和读取错误均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicIdParams },
  responses: {
    200: { description: '选题已登记的城市、人物和项目维度', headers: topicReadNoStoreHeaders, content: { 'application/json': { schema: TopicAssetDimensionListResponse } } },
    400: topicDimensionError('选题 ID 无效'),
    401: topicDimensionError('未登录或登录已失效'),
    403: topicDimensionError('无权查看该选题'),
    404: topicDimensionError('选题不存在'),
    500: topicDimensionError('读取选题维度失败'),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/topics/{id}/asset-dimensions',
  tags: ['Topics'],
  summary: '登记选题内容维度',
  description: '需要 topic:update 权限及该选题的逐条编辑权。相同规范化类型和名称不能重复登记；写入与选题历史记录在同一事务提交。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicIdParams, body: { content: { 'application/json': { schema: TopicAssetDimensionInput } } } },
  responses: {
    201: { description: '维度已登记', content: { 'application/json': { schema: TopicAssetDimensionCreateResponse } } },
    400: topicResourceError('维度类型、名称或选题 ID 无效'),
    401: topicResourceError('未登录或登录已失效'),
    403: topicResourceError('无权修改该选题'),
    404: topicResourceError('选题不存在'),
    409: topicResourceError('该选题已登记此维度'),
    500: topicResourceError('登记选题维度失败'),
  },
});
registry.registerPath({
  method: 'delete',
  path: '/api/topics/{topicId}/asset-dimensions/{dimensionId}',
  tags: ['Topics'],
  summary: '移除选题内容维度',
  description: '需要 topic:update 权限及该选题的逐条编辑权。维度删除与选题历史记录在同一事务提交。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicAssetDimensionIdParams },
  responses: {
    200: { description: '维度已移除', content: { 'application/json': { schema: TopicAssetDimensionDeleteResponse } } },
    400: topicResourceError('维度参数无效'),
    401: topicResourceError('未登录或登录已失效'),
    403: topicResourceError('无权修改该选题'),
    404: topicResourceError('选题或维度记录不存在'),
    500: topicResourceError('移除选题维度失败'),
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/topics/{id}/resources',
  tags: ['Topics'],
  summary: '读取选题关联资料',
  description: '需要 topic:view 权限及该选题可见权；关联资料还按调用者资料查看范围过滤。成功及错误响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicIdParams },
  responses: {
    200: { description: '调用者可见的选题关联资料', headers: topicReadNoStoreHeaders, content: { 'application/json': { schema: TopicResourceListResponse } } },
    400: topicResourceError('选题 ID 无效', true),
    401: topicResourceError('未登录或登录已失效', true),
    403: topicResourceError('无权查看该选题', true),
    404: topicResourceError('选题不存在', true),
    500: topicResourceError('读取选题关联资料失败', true),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/topics/{id}/resources',
  tags: ['Topics'],
  summary: '关联资料到选题',
  description: '需要 topic:update、resource:view 权限、该选题的逐条编辑权及资料访问权。关联与资料审计记录在同一事务提交。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicIdParams, body: { content: { 'application/json': { schema: TopicResourceCreateInput } } } },
  responses: {
    201: { description: '资料关联成功', content: { 'application/json': { schema: TopicResourceCreateResponse } } },
    400: topicResourceError('关联参数无效'),
    401: topicResourceError('未登录或登录已失效'),
    403: topicResourceError('无权修改该选题'),
    404: topicResourceError('选题或资料不存在或无权访问'),
    409: topicResourceError('资料已关联'),
    500: topicResourceError('关联资料失败'),
  },
});
registry.registerPath({
  method: 'delete',
  path: '/api/topics/{topicId}/resources/{resourceId}',
  tags: ['Topics'],
  summary: '解除选题资料关联',
  description: '需要 topic:update 权限及该选题的逐条编辑权。删除关联与资料审计记录在同一事务提交。',
  security: [{ bearerAuth: [] }],
  request: { params: TopicResourceIdParams },
  responses: {
    200: { description: '资料关联已解除', content: { 'application/json': { schema: TopicResourceDeleteResponse } } },
    400: topicResourceError('关联参数无效'),
    401: topicResourceError('未登录或登录已失效'),
    403: topicResourceError('无权修改该选题'),
    404: topicResourceError('关联不存在'),
    500: topicResourceError('解除资料关联失败'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/report-summaries/monthly',
  tags: ['Report Summaries (Legacy)'],
  summary: '读取本人月报总结',
  description: '需要登录；仅读取当前用户和月份的总结。year/month 缺省时使用当前年月。响应包含 baseline_fingerprint；无记录时返回对应空内容和稳定的 no-row 基线。',
  security: [{ bearerAuth: [] }],
  request: { query: ReportSummaryQuery },
  responses: { 200: { description: '本人指定月份的总结与并发基线', content: { 'application/json': { schema: ReportSummaryReadResponse } } }, ...errorResponses },
});
registry.registerPath({
  method: 'put',
  path: '/api/report-summaries/monthly',
  tags: ['Report Summaries (Legacy)'],
  summary: '保存本人月报总结',
  description: '需要登录；写入范围仍仅限当前用户。旧客户端可不带恢复字段并沿用 upsert。新客户端提供 UUID client_request_id 与 GET 返回的 base_fingerprint，服务端以月报字段值生成请求指纹，并在一个事务中先核对回执、再比较 baseline、upsert 和写入完整回执。基线变化返回 REPORT_SUMMARY_UPDATE_BASE_CONFLICT；其他请求编号/载荷复用返回 REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT。',
  security: [{ bearerAuth: [] }],
  request: { query: ReportSummaryQuery, body: { content: { 'application/json': { schema: ReportSummaryWriteRequest } } } },
  responses: {
    200: { description: '月报已保存或同请求结果已恢复', content: { 'application/json': { schema: ReportSummaryWriteResponse } } },
    400: { description: '年份、月份或恢复请求编号/基线无效' },
    401: { description: '未登录或登录已失效' },
    409: { description: '并发基线或请求编号冲突', content: { 'application/json': { schema: ReportSummaryUpdateConflictResponse } } },
    404: { description: '更新目标不存在', content: { 'application/json': { schema: ReportSummaryUpdateTargetMissingResponse } } },
    500: { description: '月报保存失败' },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/report-summaries/monthly/requests/{requestId}',
  tags: ['Report Summaries (Legacy)'],
  summary: '只读核实月报更新结果',
  description: '需要登录；当前用户、月份和请求编号隔离，必须提供 64 位 SHA-256 fingerprint。仅返回 processed + 原请求保存的总结快照或 not_found；请求指纹冲突为 409。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ReportSummaryStatusParams, query: ReportSummaryMonthlyStatusQuery },
  responses: {
    200: { description: '月报更新状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryUpdateStatusResponse } } },
    400: { description: '请求编号、年份、月份或指纹无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryStatusInvalidResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    409: { description: '请求指纹与回执不匹配', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryStatusConflictResponse } } },
    500: { description: '暂时无法核实月报更新结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/report-summaries/yearly',
  tags: ['Report Summaries (Legacy)'],
  summary: '读取本人年报总结',
  description: '需要登录；仅读取当前用户和年份的总结。year 缺省时使用当前年份。响应包含 baseline_fingerprint；无记录时返回对应空内容和稳定的 no-row 基线。',
  security: [{ bearerAuth: [] }],
  request: { query: ReportSummaryYearQuery },
  responses: { 200: { description: '本人指定年份的总结与并发基线', content: { 'application/json': { schema: ReportSummaryReadResponse } } }, ...errorResponses },
});
registry.registerPath({
  method: 'put',
  path: '/api/report-summaries/yearly',
  tags: ['Report Summaries (Legacy)'],
  summary: '保存本人年报总结',
  description: '需要登录；写入范围仍仅限当前用户。旧客户端可不带恢复字段并沿用 upsert。新客户端提供 UUID client_request_id 与 GET 返回的 base_fingerprint，服务端以年报字段值生成请求指纹，并在一个事务中先核对回执、再比较 baseline、upsert 和写入完整回执。基线变化返回 REPORT_SUMMARY_UPDATE_BASE_CONFLICT；其他请求编号/载荷复用返回 REPORT_SUMMARY_UPDATE_REQUEST_CONFLICT。',
  security: [{ bearerAuth: [] }],
  request: { query: ReportSummaryYearQuery, body: { content: { 'application/json': { schema: ReportSummaryWriteRequest } } } },
  responses: {
    200: { description: '年报已保存或同请求结果已恢复', content: { 'application/json': { schema: ReportSummaryWriteResponse } } },
    400: { description: '年份或恢复请求编号/基线无效' },
    401: { description: '未登录或登录已失效' },
    409: { description: '并发基线或请求编号冲突', content: { 'application/json': { schema: ReportSummaryUpdateConflictResponse } } },
    404: { description: '更新目标不存在', content: { 'application/json': { schema: ReportSummaryUpdateTargetMissingResponse } } },
    500: { description: '年报保存失败' },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/report-summaries/yearly/requests/{requestId}',
  tags: ['Report Summaries (Legacy)'],
  summary: '只读核实年报更新结果',
  description: '需要登录；当前用户、年份和请求编号隔离，必须提供 64 位 SHA-256 fingerprint。仅返回 processed + 原请求保存的总结快照或 not_found；请求指纹冲突为 409。所有响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: ReportSummaryStatusParams, query: ReportSummaryYearlyStatusQuery },
  responses: {
    200: { description: '年报更新状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryUpdateStatusResponse } } },
    400: { description: '请求编号、年份或指纹无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryStatusInvalidResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    409: { description: '请求指纹与回执不匹配', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: ReportSummaryStatusConflictResponse } } },
    500: { description: '暂时无法核实年报更新结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/anonymous-feedback',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '获取公开匿名意见',
  description: '需要登录。仅返回已公开的意见；响应使用标准成功信封。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '公开意见列表', content: { 'application/json': { schema: AnonymousFeedbackPublicListResponse } } },
    ...errorResponses,
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/anonymous-feedback',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '提交匿名意见',
  description: '需要登录但不记录提交人身份。旧客户端可不带请求编号；新客户端提供 UUID client_request_id，服务端原子写入意见和载荷指纹回执。相同编号/载荷重放返回原结果，其他载荷返回 409。回执不自动过期，删除意见时一并清除。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: AnonymousFeedbackSubmissionRequest } } } },
  responses: {
    201: { description: '意见已提交', content: { 'application/json': { schema: AnonymousFeedbackSubmissionResponse } } },
    200: { description: '同一请求已处理并安全返回原结果', content: { 'application/json': { schema: AnonymousFeedbackSubmissionResponse } } },
    400: { description: '意见类型、内容、回复选项或请求编号无效' },
    401: { description: '未登录或登录已失效' },
    409: { description: '请求编号已用于其他内容' },
    500: { description: '提交意见失败' },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/anonymous-feedback/submission-requests/{requestId}',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '只读核实匿名意见提交结果',
  description: '需要登录。客户端必须提供 64 位载荷 SHA-256 指纹；状态仅返回 processed/not_found/conflict，不返回意见正文或提交人信息。回执在对应意见删除时清除，响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: AnonymousFeedbackSubmissionStatusParams, query: AnonymousFeedbackSubmissionStatusQuery },
  responses: {
    200: { description: '最小化提交状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: AnonymousFeedbackSubmissionStatusResponse } } },
    400: { description: '请求编号或指纹无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    500: { description: '暂时无法核实意见提交结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/admin/anonymous-feedback',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '获取匿名意见管理列表',
  description: '需要管理员角色。列表项包含服务端计算的 base_fingerprint，供 keyed PATCH 的并发比较使用。客户端列表读取应使用 no-store，避免缓存验证响应没有 JSON 正文。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '管理员可见的意见列表', content: { 'application/json': { schema: AnonymousFeedbackAdminListResponse } } },
    ...errorResponses,
  },
});
registry.registerPath({
  method: 'patch',
  path: '/api/admin/anonymous-feedback/{id}',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '更新意见状态、回复或公开状态',
  description: '需要管理员角色。旧客户端可不带恢复字段。新客户端提交 client_request_id、base_fingerprint 和 request_fingerprint；状态、回复内容与 is_public 目标值按 SHA256(JSON.stringify([id,base_fingerprint,status??null,trimmed_reply_or_null??null,is_public??null])) 计算请求指纹。基线比较、意见更新与操作者回执在同一事务内完成；相同请求重放不重复更新，基线冲突不写入，编号/载荷冲突返回 409。SAFE_EXPAND 迁移 063 仅新增回执表。',
  security: [{ bearerAuth: [] }],
  request: {
    params: AnonymousFeedbackUpdateIdParams,
    body: { content: { 'application/json': { schema: AnonymousFeedbackUpdateRequest } } },
  },
  responses: {
    200: { description: '意见已更新或返回此前同请求结果', content: { 'application/json': { schema: AnonymousFeedbackMutationResponse } } },
    400: { description: '意见字段、请求编号或指纹无效', content: { 'application/json': { schema: errorResponses[400].content['application/json'].schema } } },
    401: { description: '未登录或登录已失效', content: { 'application/json': { schema: errorResponses[401].content['application/json'].schema } } },
    403: { description: '仅管理员可更新匿名意见', content: { 'application/json': { schema: errorResponses[403].content['application/json'].schema } } },
    404: { description: '意见不存在', content: { 'application/json': { schema: errorResponses[404].content['application/json'].schema } } },
    409: { description: '基线冲突或请求编号冲突；冲突状态不得作为未写入证据', content: { 'application/json': { schema: errorResponses[409].content['application/json'].schema } } },
    500: { description: '意见更新失败', content: { 'application/json': { schema: errorResponses[500].content['application/json'].schema } } },
  },
});
registry.registerPath({
  method: 'delete',
  path: '/api/admin/anonymous-feedback/{id}',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '删除匿名意见',
  description: '需要管理员角色。旧客户端可不带请求编号；新客户端提供 UUID client_request_id，服务端在事务中删除意见、清除其提交回执并记录删除结果。相同操作者/意见/请求编号可安全重放；其他操作者或目标冲突返回 409。',
  security: [{ bearerAuth: [] }],
  request: {
    params: AnonymousFeedbackUpdateIdParams,
    body: { content: { 'application/json': { schema: AnonymousFeedbackDeleteRequest } } },
  },
  responses: {
    200: { description: '意见已删除或此前同请求删除结果已恢复', content: { 'application/json': { schema: AnonymousFeedbackMutationResponse } } },
    400: { description: '意见编号或请求编号无效', content: { 'application/json': { schema: errorResponses[400].content['application/json'].schema } } },
    401: { description: '未登录或登录已失效', content: { 'application/json': { schema: errorResponses[401].content['application/json'].schema } } },
    403: { description: '仅管理员可删除匿名意见', content: { 'application/json': { schema: errorResponses[403].content['application/json'].schema } } },
    404: { description: '意见不存在', content: { 'application/json': { schema: errorResponses[404].content['application/json'].schema } } },
    409: { description: '删除请求编号冲突', content: { 'application/json': { schema: errorResponses[409].content['application/json'].schema } } },
    500: { description: '意见删除失败', content: { 'application/json': { schema: errorResponses[500].content['application/json'].schema } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/admin/anonymous-feedback/{targetId}/update-requests/{requestId}',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '只读核实匿名意见更新结果',
  description: '需要管理员角色，且不授予额外意见写权限。查询需提供 request_fingerprint；状态按当前操作者、目标意见和指纹隔离，仅返回 processed/not_found/target_missing/conflict，不返回意见正文。所有响应均 Cache-Control: no-store。',
  security: [{ bearerAuth: [] }],
  request: { params: AnonymousFeedbackUpdateStatusParams, query: AnonymousFeedbackUpdateStatusQuery },
  responses: {
    200: { description: '当前操作者的最小化更新状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: AnonymousFeedbackUpdateStatusResponse } } },
    400: { description: '请求编号、意见编号或指纹无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    403: { description: '仅管理员可核实匿名意见更新结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    500: { description: '暂时无法核实更新结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/admin/anonymous-feedback/{targetId}/delete-requests/{requestId}',
  tags: ['Anonymous Feedback (Legacy)'],
  summary: '只读核实匿名意见删除结果',
  description: '需要管理员角色，且不授予额外意见写权限。状态按当前操作者和目标意见隔离，仅返回 committed/not_found/target_missing/conflict。所有响应均 Cache-Control: no-store。',
  security: [{ bearerAuth: [] }],
  request: { params: AnonymousFeedbackUpdateStatusParams },
  responses: {
    200: { description: '当前操作者的最小化删除状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: AnonymousFeedbackDeleteStatusResponse } } },
    400: { description: '请求编号或意见编号无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    403: { description: '仅管理员可核实删除结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    500: { description: '暂时无法核实删除结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});

registry.registerPath({ method: 'get', path: '/api/templates', tags: ['Templates (Legacy)'], summary: '获取选题模板', description: '需要登录。当前响应包含服务端计算的 base_fingerprint，供带请求编号的更新/删除执行 compare-and-swap。', security: [{ bearerAuth: [] }], responses: { 200: { description: '模板列表', content: { 'application/json': { schema: LegacyTemplateListResponse } } }, ...errorResponses } });
registry.registerPath({
  method: 'get',
  path: '/api/templates/requests/{requestId}',
  tags: ['Templates (Legacy)'],
  summary: '只读核实选题模板操作结果',
  description: '需要 system:template 权限。查询需带 operation=create|update|delete 和 request_fingerprint；update/delete 还需带 target_id。状态按操作者、操作、目标与指纹隔离，仅返回 processed/not_found/target_missing/conflict；create 的 processed 状态另返回 target_id。响应禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyTemplateMutationStatusParams, query: LegacyTemplateMutationStatusQuery },
  responses: {
    200: { description: '当前操作者的最小化模板操作状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyTemplateMutationStatusResponse } } },
    400: { description: '请求编号、操作、目标或指纹无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    403: { description: '缺少 system:template 权限', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
    500: { description: '暂时无法核实模板操作结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } } },
  },
});
registry.registerPath({ method: 'post', path: '/api/templates', tags: ['Templates (Legacy)'], summary: '创建选题模板', description: '写入要求 system:template 权限。新客户端可提供 client_request_id 和规范化请求指纹；同操作者、同载荷重放返回原模板，不同操作者或载荷返回 409。旧客户端仍可不带编号创建。', security: [{ bearerAuth: [] }], request: { body: { content: { 'application/json': { schema: LegacyTemplateCreateRequest } } } }, responses: { 200: { description: '模板已创建或已确认此前同请求结果', content: { 'application/json': { schema: LegacyTemplateMutationResponse } } }, ...errorResponses } });
registry.registerPath({ method: 'put', path: '/api/templates/{id}', tags: ['Templates (Legacy)'], summary: '更新选题模板', description: '写入要求 system:template 权限。新客户端提供 client_request_id、写前 base_fingerprint 和规范化请求指纹；服务端在事务中比较基线后更新并记回执。基线变化不应用本次更新；旧客户端仍可不带编号更新。', security: [{ bearerAuth: [] }], request: { params: LegacyIdParams, body: { content: { 'application/json': { schema: LegacyTemplateUpdateRequest } } } }, responses: { 200: { description: '模板已更新或已确认此前同请求结果', content: { 'application/json': { schema: LegacyTemplateMutationResponse } } }, ...errorResponses } });
registry.registerPath({ method: 'delete', path: '/api/templates/{id}', tags: ['Templates (Legacy)'], summary: '删除选题模板', description: '写入要求 system:template 权限。新客户端提供 client_request_id、写前 base_fingerprint 和请求指纹；服务端在事务内比较基线、删除模板并写入结果回执。旧客户端仍可不带编号删除。', security: [{ bearerAuth: [] }], request: { params: LegacyIdParams, body: { content: { 'application/json': { schema: LegacyTemplateDeleteRequest } } } }, responses: { 200: { description: '模板已删除或已确认此前同请求结果', content: { 'application/json': { schema: LegacyTemplateMutationResponse } } }, ...errorResponses } });
registry.registerPath({
  method: 'post',
  path: '/api/workflow-templates',
  tags: ['Workflow Templates (Legacy)'],
  summary: '创建审批流模板',
  description: '写入需要 system:template 权限。可选 client_request_id 为 UUID；同一操作者和相同载荷的重放返回首次创建的模板，不同载荷或操作者冲突返回 409。旧客户端可继续省略该字段。',
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: WorkflowTemplateCreateInput } } } },
  responses: {
    200: { description: '模板已创建或返回同请求既有结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateResponse } } },
    410: { description: '原请求对应模板已删除，重放不会复活模板', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateDeletedResponse } } },
    400: { description: '请求参数或 UUID 不合法', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    403: { description: '缺少 system:template 写权限', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    409: { description: '请求编号已用于其他操作者或载荷', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '模板创建失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/workflow-templates/create-requests/{requestId}',
  tags: ['Workflow Templates (Legacy)'],
  summary: '只读核实审批流模板创建结果',
  description: '只需要登录，不授予创建权限；必须提供 64 位十六进制 SHA-256 fingerprint。先按当前操作者和请求编号隔离，跨操作者和不存在的请求统一返回 404；本人请求指纹不匹配返回 409，匹配后返回统一成功信封或已删除状态。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: WorkflowTemplateCreateRequestParams, query: WorkflowTemplateCreateStatusQuery },
  responses: {
    200: { description: '当前操作者的模板创建结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateStatusEnvelopeResponse } } },
    410: { description: '指纹匹配，但模板已被删除，原创建请求保持墓碑', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateDeletedResponse } } },
    404: { description: '没有找到当前操作者的请求记录；跨操作者与不存在请求统一响应', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    409: { description: '当前操作者的请求记录存在，但载荷指纹不匹配', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    400: { description: '请求编号或 fingerprint 缺失或不合法', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '暂时无法核实创建结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'delete',
  path: '/api/workflow-templates/{id}',
  tags: ['Workflow Templates (Legacy)'],
  summary: '删除审批流模板',
  description: '需要 system:template 权限。成功与业务错误使用统一响应信封；默认模板或仍被选题引用的模板不能删除。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: WorkflowTemplateUpdateIdParams },
  responses: {
    200: { description: '模板已删除', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateDeleteResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    403: { description: '缺少 system:template 写权限', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    404: { description: '模板不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    400: { description: '默认模板或仍被选题引用，不能删除', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '模板删除失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/workflow-templates/{id}',
  tags: ['Workflow Templates (Legacy)'],
  summary: '获取审批流模板详情',
  description: '详情响应附带服务端按名称、说明和节点生成的 base_fingerprint；编辑器应将其连同原快照保存，并在带请求编号的更新中提交。',
  security: [{ bearerAuth: [] }],
  request: { params: WorkflowTemplateUpdateIdParams },
  responses: {
    200: { description: '模板详情及并发更新基线指纹', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateDetailEnvelopeResponse } } },
    401: { description: '未登录或登录已失效', content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    404: { description: '模板不存在', content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '模板详情读取失败', content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'put',
  path: '/api/workflow-templates/{id}',
  tags: ['Workflow Templates (Legacy)'],
  summary: '更新审批流模板',
  description: '仍要求 system:template。带 UUID client_request_id 的新客户端必须提交完整载荷与详情 GET 返回的 base_fingerprint。服务端先识别已处理回执，再在写事务中比对当前模板/节点指纹；基线已变化时返回 WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT 409，不修改模板、不替换节点且不写回执。成功时模板、节点和回执同事务提交；同操作者、模板、请求编号、基线及载荷重放不重复替换节点；请求编号跨操作者、模板、基线或载荷复用返回 409。旧客户端不带请求编号时仍执行既有更新路径。',
  security: [{ bearerAuth: [] }],
  request: {
    params: WorkflowTemplateUpdateIdParams,
    body: { content: { 'application/json': { schema: WorkflowTemplateUpdateInput } } },
  },
  responses: {
    200: { description: '模板更新成功或返回此前同请求结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateUpdateResponse } } },
    400: { description: '模板名称、节点转换、UUID 或 base_fingerprint 不合法', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    403: { description: '缺少 system:template 写权限', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    404: { description: '模板不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    409: { description: 'WORKFLOW_TEMPLATE_UPDATE_BASE_CONFLICT 表示确认未写入并返回当前基线；WORKFLOW_TEMPLATE_UPDATE_REQUEST_CONFLICT 表示请求编号冲突，需继续核实', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateUpdateConflictResponse } } },
    500: { description: '模板更新失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/workflow-templates/{id}/update-requests/{requestId}',
  tags: ['Workflow Templates (Legacy)'],
  summary: '只读核实审批流模板更新结果',
  description: '只需要登录，不授予模板写权限；按当前操作者、模板 ID 和请求编号隔离，并要求提供 64 位 SHA-256 复合 fingerprint=SHA256(JSON.stringify([base_fingerprint,payload_fingerprint]))。返回 updated + templateId 或 not_found；本人请求指纹不匹配返回 409。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: WorkflowTemplateUpdateRequestParams, query: WorkflowTemplateCreateStatusQuery },
  responses: {
    200: { description: '模板更新状态信封', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateUpdateStatusEnvelopeResponse } } },
    400: { description: '模板 ID、请求编号或 fingerprint 无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    409: { description: '请求存在但载荷指纹不匹配', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
    500: { description: '暂时无法核实更新结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: WorkflowTemplateCreateErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/inspirations',
  tags: ['Inspirations (Legacy)'],
  summary: '获取灵感分页列表',
  description: '需要登录。成功结果使用统一响应信封和分页元数据；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { query: InspirationListQuery },
  responses: {
    200: { description: '灵感分页列表', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationListEnvelopeResponse } } },
    400: { description: '分页参数无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    500: { description: '灵感列表读取失败', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/inspirations/create-request/{requestId}',
  tags: ['Inspirations (Legacy)'],
  summary: '只读核实灵感创建结果',
  description: '按当前操作者和请求编号隔离。不存在、已删除、成功及内部错误使用统一响应结果；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationRequestParams },
  responses: {
    200: { description: '当前操作者的灵感创建结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationCreateStatusEnvelopeResponse } } },
    400: { description: '请求编号不合法', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    404: { description: '当前操作者尚无对应创建记录', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    410: { description: '对应灵感已删除，创建墓碑仍保留', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    500: { description: '灵感创建结果暂时无法核实', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/inspirations/vote-requests/{requestId}',
  tags: ['Inspirations (Legacy)'],
  summary: '只读核实灵感投票结果',
  description: '按当前操作者和请求编号隔离。不存在、已删除、成功及内部错误使用统一响应结果；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationRequestParams },
  responses: {
    200: { description: '当前操作者的投票请求状态和当前投票计数', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationVoteStatusEnvelopeResponse } } },
    400: { description: '请求编号不合法', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    404: { description: '当前操作者尚无对应投票记录', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    410: { description: '对应灵感已删除，投票墓碑仍保留', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    500: { description: '灵感投票结果暂时无法核实', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/inspirations/{id}',
  tags: ['Inspirations (Legacy)'],
  summary: '读取灵感详情和评论',
  description: '需要登录。成功和不存在结果使用统一响应信封；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationIdParams },
  responses: {
    200: { description: '灵感详情及评论列表', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationDetailEnvelopeResponse } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    404: { description: '灵感不存在', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
    500: { description: '灵感详情暂时无法读取', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: InspirationReadErrorResponse } } },
  },
});
const inspirationMutationError = (description: string) => ({
  description,
  headers: { 'Cache-Control': { schema: { type: 'string' as const, enum: ['no-store'] } } },
  content: { 'application/json': { schema: InspirationReadErrorResponse } },
});
const inspirationMutationSuccessHeaders = {
  'Cache-Control': { schema: { type: 'string' as const, enum: ['no-store'] } },
};
registry.registerPath({
  method: 'post',
  path: '/api/inspirations',
  tags: ['Inspirations (Legacy)'],
  summary: '创建灵感',
  description: '需要登录。成功、参数错误、请求编号冲突和内部错误使用统一响应信封；所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: '灵感已创建或已确认先前请求', headers: inspirationMutationSuccessHeaders, content: { 'application/json': { schema: InspirationCreateMutationResponse } } },
    400: inspirationMutationError('灵感标题或请求编号无效'),
    401: inspirationMutationError('未登录或登录已失效'),
    409: inspirationMutationError('请求编号已用于其他内容'),
    410: inspirationMutationError('请求对应的灵感已删除'),
    500: inspirationMutationError('创建灵感失败'),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/inspirations/{id}/comments',
  tags: ['Inspirations (Legacy)'],
  summary: '评论灵感',
  description: '需要登录。保留同一请求编号的幂等重放；参数、缺失灵感、请求编号冲突与内部错误使用统一响应信封。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationIdParams },
  responses: {
    200: { description: '评论已创建或已确认先前请求', headers: inspirationMutationSuccessHeaders, content: { 'application/json': { schema: InspirationCommentMutationResponse } } },
    400: inspirationMutationError('评论内容或请求编号无效'),
    401: inspirationMutationError('未登录或登录已失效'),
    404: inspirationMutationError('灵感不存在'),
    409: inspirationMutationError('请求编号已用于其他内容'),
    500: inspirationMutationError('评论失败'),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/inspirations/{id}/vote',
  tags: ['Inspirations (Legacy)'],
  summary: '投票或取消投票',
  description: '需要登录。支持旧 toggle 和带请求编号的目标状态操作；冲突、已删除和内部错误使用统一响应信封。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationIdParams },
  responses: {
    200: { description: '投票状态已更新或已确认先前请求', headers: inspirationMutationSuccessHeaders, content: { 'application/json': { schema: InspirationVoteMutationResponse } } },
    400: inspirationMutationError('投票请求参数无效'),
    401: inspirationMutationError('未登录或登录已失效'),
    404: inspirationMutationError('灵感不存在'),
    409: inspirationMutationError('请求编号已用于其他投票操作'),
    410: inspirationMutationError('对应灵感已删除'),
    500: inspirationMutationError('投票操作失败'),
  },
});
registry.registerPath({
  method: 'delete',
  path: '/api/inspirations/{id}',
  tags: ['Inspirations (Legacy)'],
  summary: '删除灵感',
  description: '仅灵感创建者、管理员或具有删除权限的用户可删除；成功、未找到、权限拒绝和内部错误使用统一响应信封。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationIdParams },
  responses: {
    200: { description: '灵感已删除', headers: inspirationMutationSuccessHeaders, content: { 'application/json': { schema: InspirationDeleteMutationResponse } } },
    401: inspirationMutationError('未登录或登录已失效'),
    403: inspirationMutationError('无权限删除此灵感'),
    404: inspirationMutationError('灵感不存在'),
    500: inspirationMutationError('删除灵感失败'),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/inspirations/{id}/promote',
  tags: ['Inspirations (Legacy)'],
  summary: '将灵感转为正式选题',
  description: '需要 inspiration:promote 权限；成功、缺失灵感、状态冲突和内部错误使用统一响应信封。所有响应均禁止缓存。',
  security: [{ bearerAuth: [] }],
  request: { params: InspirationIdParams },
  responses: {
    200: { description: '灵感已转为选题或已返回既有关联', headers: inspirationMutationSuccessHeaders, content: { 'application/json': { schema: InspirationPromoteMutationResponse } } },
    401: inspirationMutationError('未登录或登录已失效'),
    403: inspirationMutationError('无权限执行此操作'),
    404: inspirationMutationError('灵感不存在'),
    409: inspirationMutationError('灵感状态已变化或关联记录异常'),
    500: inspirationMutationError('转为选题失败'),
  },
});
registry.registerPath({ method: 'post', path: '/api/pomodoro/start', tags: ['Pomodoro (Legacy)'], summary: '开始专注计时', security: [{ bearerAuth: [] }], request: { body: { content: { 'application/json': { schema: LegacyPomodoroStart } } } }, responses: { 200: { description: '计时已开始' }, ...errorResponses } });
registry.registerPath({ method: 'get', path: '/api/pomodoro/active', tags: ['Pomodoro (Legacy)'], summary: '读取当前活动专注计时', description: '只读返回当前认证用户最新的未完成番茄钟；没有活动会话时 session 为 null。会话按当前用户隔离，不返回其他用户的记录。', security: [{ bearerAuth: [] }], responses: { 200: { description: '当前活动会话或空结果', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyPomodoroActiveResponse } } }, ...errorResponses } });
registry.registerPath({
  method: 'get',
  path: '/api/messages/{id}/read-status',
  tags: ['Messages (Legacy)'],
  summary: '只读核实单条消息的已读状态',
  description: '按当前登录账号隔离，仅用于核实单条消息标记已读的结果。本人可见消息返回 available、消息编号和已读布尔值；不存在或属于其他账号时统一返回 missing，避免泄露消息。所有响应（含认证和参数错误）均禁止缓存。此查询不会修改消息状态，也不授予写权限。',
  security: [{ bearerAuth: [] }],
  request: { params: LegacyIdParams },
  responses: {
    200: { description: '标准信封中的本人消息状态或隐藏的缺失状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: StandardMessageReadStatusResponse } } },
    400: { description: '消息编号无效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
    401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
    500: { description: '暂时无法核实消息状态', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
  },
});
for (const statusRoute of [
  {
    path: '/api/messages/read-all-requests/{requestId}',
    summary: '只读核实批量已读结果',
    description: '按当前登录操作者隔离批量已读回执，仅返回 processed + updatedCount 或 not_found，不读取消息正文、不授予写权限。所有响应（含认证与参数错误）均禁止缓存。',
    response: LegacyMessageReadAllRequestStatusResponse,
    successDescription: '当前操作者的最小化批量已读状态',
    errorDescription: '暂时无法核实批量已读结果',
  },
  {
    path: '/api/messages/clear-requests/{requestId}',
    summary: '只读核实清空消息结果',
    description: '按当前登录操作者隔离清空回执，仅返回 cleared + deletedCount 或 not_found，不读取消息正文、不授予写权限。所有响应（含认证与参数错误）均禁止缓存。',
    response: LegacyMessageClearRequestStatusResponse,
    successDescription: '当前操作者的最小化清空状态',
    errorDescription: '暂时无法核实清空结果',
  },
] as const) {
  registry.registerPath({
    method: 'get',
    path: statusRoute.path,
    tags: ['Messages (Legacy)'],
    summary: statusRoute.summary,
    description: statusRoute.description,
    security: [{ bearerAuth: [] }],
    request: { params: LegacyMessageRequestStatusParams },
    responses: {
      200: { description: statusRoute.successDescription, headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: statusRoute.response } } },
      400: { description: '请求编号格式不正确', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
      401: { description: '未登录或登录已失效', headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
      500: { description: statusRoute.errorDescription, headers: { 'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } } }, content: { 'application/json': { schema: LegacyMessageReadStatusError } } },
    },
  });
}
for (const action of ['complete', 'cancel'] as const) registry.registerPath({ method: 'post', path: `/api/pomodoro/{id}/${action}`, tags: ['Pomodoro (Legacy)'], summary: action === 'complete' ? '完成专注计时' : '放弃专注计时', security: [{ bearerAuth: [] }], request: { params: LegacyIdParams }, responses: { 200: { description: '操作完成' }, ...errorResponses } });
for (const path of ['/api/pomodoro/stats', '/api/pomodoro/ranking'] as const) registry.registerPath({ method: 'get', path, tags: ['Pomodoro (Legacy)'], summary: path.endsWith('stats') ? '获取个人专注统计' : '获取脱敏团队排行', security: [{ bearerAuth: [] }], responses: { 200: { description: '统计结果' }, ...errorResponses } });

export function generateOpenApiDocument() {
  return new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: '3.0.3',
    info: {
      title: 'XMT API',
      version: '1.0.0',
    description: 'XMT v1 API 契约，以及已登记的 legacy 接口，包括首页关注事项、模板、专注计时、消息状态与精确创作来源快照。未列出的 legacy /api/* 不在此契约内。',
    },
    servers: [{ url: '/' }],
  });
}

export const openApiDocument = generateOpenApiDocument();
export const openApiRouter = createAsyncRouter();

openApiRouter.get('/openapi.json', (_req, res) => res.json(openApiDocument));
openApiRouter.use('/', swaggerUi.serve, swaggerUi.setup(openApiDocument, {
  swaggerOptions: { persistAuthorization: true },
}));
