import { useAuthStore } from '../store';
import type { Production, ProductionHistory, Shooting, Publishing, Comment } from '../types';
import { readApiPayload, unwrapApiResponse } from './response';

const BASE_URL = '/api';

export type PublishedArchiveSyncState = 'synced' | 'pending' | 'skipped' | 'not_required';

export interface WorkflowDocumentVersion {
  id: number;
  document_type: 'topic_outline' | 'shooting_script' | 'publishing_script';
  document_id: string;
  version: string;
  content: string;
  change_type: 'baseline' | 'minor' | 'major';
  is_baseline: number;
  operator_id: number | null;
  operator_name: string | null;
  source_production_id: number | null;
  source_production_version: string | null;
  created_at: string | null;
}

async function getWorkflowDocumentVersions(path: string): Promise<WorkflowDocumentVersion[]> {
  const fallback = '获取剧本版本历史失败';
  const response = await fetch(`${BASE_URL}${path}`, { headers: getAuthHeader(), cache: 'no-store' });
  try {
    const payload = unwrapApiResponse<unknown>(await readApiPayload(response, fallback), fallback);
    if (Array.isArray(payload)) return payload as WorkflowDocumentVersion[];
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const versions = (payload as { data?: unknown }).data;
      if (Array.isArray(versions)) return versions as WorkflowDocumentVersion[];
    }
    throw new Error(fallback);
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function getErrorMessage(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  if (payload && typeof payload === 'object' && 'message' in payload) {
    return String((payload as { message: unknown }).message);
  }
  return fallback;
}

async function readWorkflowMutation<T>(response: Response, fallback: string): Promise<T> {
  try {
    return unwrapApiResponse<T>(await readApiPayload(response, fallback), fallback);
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

// Production
export async function getProduction(): Promise<Production[]>;
export async function getProduction(params: { topic_id: number }): Promise<Production[]>;
export async function getProduction(params: { topic_id?: number; page: number; limit: number; list_query?: string }): Promise<PaginatedWorkflowResult<Production>>;
export async function getProduction(params?: { topic_id?: number; page?: number; limit?: number; list_query?: string }): Promise<Production[] | PaginatedWorkflowResult<Production>> {
  const query = new URLSearchParams();
  if (params?.topic_id !== undefined) query.set('topic_id', String(params.topic_id));
  if (params?.page !== undefined) query.set('page', String(params.page));
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.list_query) query.set('list_query', params.list_query);
  const response = await fetch(`${BASE_URL}/workflow/production?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  const payload = await readApiPayload(response, '获取创作列表失败');
  if (Array.isArray(payload)) return payload as Production[];
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true && Array.isArray(record.data)) {
      if (typeof record.total === 'number' && typeof record.page === 'number' && typeof record.limit === 'number') {
        return {
          data: record.data as Production[],
          total: record.total,
          page: record.page,
          limit: record.limit,
        };
      }
      const pagination = record.pagination && typeof record.pagination === 'object'
        ? record.pagination as Record<string, unknown>
        : null;
      if (pagination && typeof pagination.total === 'number' && typeof pagination.page === 'number' && typeof pagination.limit === 'number') {
        return {
          data: record.data as Production[],
          total: pagination.total,
          page: pagination.page,
          limit: pagination.limit,
        };
      }
      return record.data as Production[];
    }
  }
  return payload as Production[] | PaginatedWorkflowResult<Production>;
}

export async function getProductionCreateStatus(clientRequestId: string): Promise<
  | { status: 'missing' }
  | { status: 'deleted' }
  | { status: 'created'; productionId: number }
> {
  const response = await fetch(`${BASE_URL}/workflow/production/create-request/${encodeURIComponent(clientRequestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return { status: 'missing' };
  if (response.status === 410) return { status: 'deleted' };
  if (!response.ok) throw new Error('核实创作记录创建状态失败');
  const payload: unknown = await response.json();
  const productionId = Number((payload as { productionId?: unknown } | null)?.productionId);
  if (!Number.isSafeInteger(productionId) || productionId <= 0) throw new Error('创作记录状态与请求编号不一致');
  return { status: 'created', productionId };
}

export async function createProduction(
  data: { topic_id: number; version?: string; content?: string; contentMarkdown?: string; contentJson?: string; status?: string; origin_type?: 'topic_outline' },
  clientRequestId?: string,
): Promise<{ message: string; productionId: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/workflow/production`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(clientRequestId ? { ...data, client_request_id: clientRequestId } : data)
  });
  return readWorkflowMutation(response, '添加创作记录失败');
}

export async function getProductionById(id: number, options?: { cache?: RequestCache }): Promise<Production> {
  const response = await fetch(`${BASE_URL}/workflow/production/${id}`, {
    headers: getAuthHeader(),
    ...(options?.cache ? { cache: options.cache } : {}),
  });
  try {
    const payload = await readApiPayload(response, '获取创作详情失败');
    return unwrapApiResponse<Production>(payload, '获取创作详情失败');
  } catch (error) {
    if (error instanceof Error && !response.ok) {
      (error as Error & { status?: number }).status = response.status;
    }
    throw error;
  }
}

export function getProductionByIdForRecovery(id: number): Promise<Production> {
  return getProductionById(id, { cache: 'no-store' });
}

export interface ProductionSourceSnapshot {
  production_id: number;
  source_topic_id: number;
  source_topic_title: string;
  version: string;
  content: string;
  content_markdown: string | null;
  status: string;
  created_at: string | null;
  version_timestamp: string | null;
  operator_name: string | null;
}

export async function getProductionSourceSnapshot(
  productionId: number,
  version: string,
): Promise<ProductionSourceSnapshot> {
  const params = new URLSearchParams({ version });
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/source-snapshot?${params}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  return readWorkflowMutation(response, '读取创作来源快照失败');
}

export async function updateProduction(id: number, data: { topic_id: number; version?: string; content?: string; expected_content?: string; contentMarkdown?: string; contentJson?: string; status?: string; change_type?: string; version_action?: 'minor' | 'major' | 'none' }): Promise<{ message: string; version?: string }> {
  const response = await fetch(`${BASE_URL}/workflow/production/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readWorkflowMutation(response, '更新创作记录失败');
}

export async function deleteProduction(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/workflow/production/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readWorkflowMutation(response, '删除创作记录失败');
}

export async function getProductionHistory(productionId: number, page = 1, limit = 20, includeContent = true, version?: string): Promise<{ data: ProductionHistory[]; total: number; page: number; limit: number }> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), include_content: includeContent ? '1' : '0' });
  if (version) params.set('version', version);
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/history?${params}`, {
    headers: getAuthHeader()
  });
  const payload = await readApiPayload(response, '获取版本历史失败');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('获取版本历史失败');
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.data)) throw new Error('获取版本历史失败');
  const pagination = record.pagination && typeof record.pagination === 'object' && !Array.isArray(record.pagination)
    ? record.pagination as Record<string, unknown>
    : record;
  const total = Number(pagination.total);
  const responsePage = Number(pagination.page);
  const responseLimit = Number(pagination.limit);
  if (![total, responsePage, responseLimit].every(Number.isSafeInteger)) throw new Error('获取版本历史失败');
  return {
    data: record.data as ProductionHistory[],
    total,
    page: responsePage,
    limit: responseLimit,
  };
}

export interface ProductionReviewAnchor {
  quote: string;
  context: string;
  from: number;
  to: number;
}

export interface ProductionReviewReply {
  id: number;
  thread_id: number;
  content: string;
  author_id: number;
  author_name: string | null;
  created_at: string;
}

export interface ProductionReviewThread {
  id: number;
  production_id: number;
  version: string;
  kind: 'comment' | 'suggestion';
  anchor_quote: string;
  anchor_context: string;
  anchor_from: number;
  anchor_to: number;
  summary: string;
  proposed_text: string | null;
  status: 'open' | 'resolved' | 'accepted' | 'rejected';
  author_id: number;
  author_name: string | null;
  reviewed_by: number | null;
  reviewer_name: string | null;
  created_at: string;
  updated_at: string;
  replies: ProductionReviewReply[];
}

export async function getProductionReviewThreads(productionId: number, version: string): Promise<ProductionReviewThread[]> {
  const query = new URLSearchParams({ version });
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  const payload = await readWorkflowMutation<unknown>(response, '获取批注与建议失败');
  if (Array.isArray(payload)) return payload as ProductionReviewThread[];
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const data = (payload as { data?: unknown }).data;
    if (Array.isArray(data)) return data as ProductionReviewThread[];
  }
  throw new Error('获取批注与建议失败');
}

export interface ProductionReviewThreadCreateInput {
  version: string;
  kind: 'comment' | 'suggestion';
  anchor: ProductionReviewAnchor;
  summary: string;
  proposed_text?: string;
}

function normalizeProductionReviewThreadInput(input: ProductionReviewThreadCreateInput) {
  return {
    version: input.version,
    kind: input.kind,
    anchor: {
      quote: input.anchor.quote.trim(),
      context: input.anchor.context.trim(),
      from: input.anchor.from,
      to: input.anchor.to,
    },
    summary: input.summary.trim(),
    proposed_text: input.kind === 'suggestion' ? input.proposed_text ?? '' : null,
  };
}

async function productionReviewThreadFingerprint(input: ProductionReviewThreadCreateInput) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(normalizeProductionReviewThreadInput(input))),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createProductionReviewThread(
  productionId: number,
  input: ProductionReviewThreadCreateInput,
  clientRequestId?: string,
): Promise<{ id: number; replayed?: boolean }> {
  const normalizedInput = normalizeProductionReviewThreadInput(input);
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...normalizedInput, ...(clientRequestId ? { client_request_id: clientRequestId } : {}) }),
  });
  return readWorkflowMutation(response, '添加批注或建议失败');
}

export async function getProductionReviewThreadRequestStatus(
  productionId: number,
  clientRequestId: string,
  input: ProductionReviewThreadCreateInput,
): Promise<{ status: 'applied'; threadId: number } | { status: 'not_found' | 'conflict' }> {
  const query = new URLSearchParams({ fingerprint: await productionReviewThreadFingerprint(input) });
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads/requests/${encodeURIComponent(clientRequestId)}?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 409) return { status: 'conflict' };
  return readWorkflowMutation(response, '核实批注或建议创建状态失败');
}

async function productionReviewReplyFingerprint(content: string) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function replyToProductionReviewThread(productionId: number, threadId: number, content: string, clientRequestId: string): Promise<{ id: number; replayed?: boolean }> {
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads/${threadId}/replies`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, client_request_id: clientRequestId }),
  });
  return readWorkflowMutation(response, '添加回复失败');
}

export async function getProductionReviewReplyRequestStatus(
  productionId: number,
  threadId: number,
  clientRequestId: string,
  content: string,
): Promise<{ status: 'applied'; replyId: number } | { status: 'not_found' | 'conflict' }> {
  const query = new URLSearchParams({ fingerprint: await productionReviewReplyFingerprint(content) });
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads/${threadId}/replies/requests/${encodeURIComponent(clientRequestId)}?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 409) return { status: 'conflict' };
  return readWorkflowMutation(response, '核实回复状态失败');
}

export async function updateProductionReviewThreadStatus(
  productionId: number,
  threadId: number,
  status: 'resolved' | 'accepted' | 'rejected',
  clientRequestId: string,
): Promise<{ message: string; replayed?: boolean } | { conflict: true } | { forbidden: true } | { missing: true }> {
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads/${threadId}/status`, {
    method: 'PATCH',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, client_request_id: clientRequestId }),
  });
  if (response.status === 403) return { forbidden: true };
  if (response.status === 404) return { missing: true };
  if (response.status === 409) return { conflict: true };
  return readWorkflowMutation(response, '更新批注或建议状态失败');
}

export async function getProductionReviewStatusRequestStatus(
  productionId: number,
  threadId: number,
  clientRequestId: string,
  status: 'resolved' | 'accepted' | 'rejected',
): Promise<{ status: 'applied'; appliedStatus: 'resolved' | 'accepted' | 'rejected' } | { status: 'not_found' | 'conflict' }> {
  const query = new URLSearchParams({ status });
  const response = await fetch(`${BASE_URL}/workflow/production/${productionId}/review-threads/${threadId}/status-requests/${encodeURIComponent(clientRequestId)}?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 409) return { status: 'conflict' };
  return readWorkflowMutation(response, '核实批注或建议状态失败');
}

export interface ProductionMaterialDraft {
  production_id: number;
  content_html: string;
  revision: number;
  created_by: number | null;
  updated_by: number | null;
  created_at: string | null;
  updated_at: string | null;
}

async function readProductionMaterialDraft<T>(response: Response, fallback: string): Promise<T> {
  let payload: unknown;
  try {
    payload = await readApiPayload(response, fallback);
  } catch (error) {
    const wrapped = new Error(error instanceof Error ? error.message : fallback) as Error & { status?: number };
    wrapped.status = response.status;
    throw wrapped;
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true || Object.prototype.hasOwnProperty.call(record, 'data')) return record.data as T;
  }
  return payload as T;
}

async function readProductionMaterialInsertions<T>(response: Response, fallback: string): Promise<T> {
  const payload = await readApiPayload(response, fallback);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload as T;
  const record = payload as Record<string, unknown>;
  if (record.success !== true) return payload as T;
  const nestedData = record.data;
  if (nestedData && typeof nestedData === 'object' && !Array.isArray(nestedData)) {
    const nestedRecord = nestedData as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(nestedRecord, 'data')
      || Object.prototype.hasOwnProperty.call(nestedRecord, 'empty_resource_ids')) {
      return {
        ...nestedRecord,
        ...(typeof record.message === 'string' ? { message: record.message } : {}),
      } as T;
    }
  }
  const legacyShape = { ...record };
  delete legacyShape.success;
  return legacyShape as T;
}

export async function getProductionMaterialDraft(productionId: number): Promise<ProductionMaterialDraft> {
  const response = await fetch(`${BASE_URL}/productions/${productionId}/material-draft`, { headers: getAuthHeader(), cache: 'no-store' });
  return readProductionMaterialDraft<ProductionMaterialDraft>(response, '获取创作资料草稿失败');
}

export async function updateProductionMaterialDraft(productionId: number, input: { content_html: string; revision: number }): Promise<ProductionMaterialDraft> {
  const response = await fetch(`${BASE_URL}/productions/${productionId}/material-draft`, {
    method: 'PUT', headers: { ...getAuthHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  return readProductionMaterialDraft<ProductionMaterialDraft>(response, '保存创作资料草稿失败');
}

export async function getProductionResourceInsertions(productionId: number, resourceIds: number[]): Promise<{
  data: Array<{ resource_id: number; title: string; content_html: string }>;
  empty_resource_ids: number[];
  message?: string;
}> {
  const response = await fetch(`${BASE_URL}/productions/${productionId}/material-draft/resources`, {
    method: 'POST', headers: { ...getAuthHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ resource_ids: resourceIds }),
  });
  return readProductionMaterialInsertions<{
    data: Array<{ resource_id: number; title: string; content_html: string }>;
    empty_resource_ids: number[];
    message?: string;
  }>(response, '读取资料正文失败');
}

// Comments
export async function getComments(targetType: string, targetId: number): Promise<Comment[]> {
  const response = await fetch(`${BASE_URL}/workflow/comments?target_type=${targetType}&target_id=${targetId}`, {
    headers: getAuthHeader()
  });
  const payload = await readApiPayload(response, '获取评论失败');
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true && Array.isArray(record.data)) return record.data as Comment[];
  }
  return payload as Comment[];
}

export async function addComment(targetType: string, targetId: number, content: string): Promise<{ message: string; commentId: number }> {
  const response = await fetch(`${BASE_URL}/workflow/comments`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_type: targetType, target_id: targetId, content })
  });
  const payload = await readApiPayload(response, '添加评论失败');
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true && record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
      const data = record.data as Record<string, unknown>;
      return {
        message: typeof record.message === 'string' ? record.message : '评论添加成功',
        commentId: Number(data.commentId),
      };
    }
  }
  return payload as { message: string; commentId: number };
}

export async function deleteComment(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/workflow/comments/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  const payload = await readApiPayload(response, '删除评论失败');
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.success === true) {
      return { message: typeof record.message === 'string' ? record.message : '评论删除成功' };
    }
  }
  return payload as { message: string };
}

export type PaginatedWorkflowResult<T> = { data: T[]; total: number; page: number; limit: number };
export type PublishingSummary = { today: number; pending: number; published: number; failed: number };
export type ShootingSummary = { today: number; active: number; handoff: number; done: number };

// Shooting
export async function getShooting(params?: { topic_id?: number; page?: number; limit?: number; search?: string }): Promise<PaginatedWorkflowResult<Shooting> & { summary: ShootingSummary | null }> {
  const query = new URLSearchParams();
  if (params?.topic_id !== undefined) query.set('topic_id', String(params.topic_id));
  if (params?.page !== undefined) query.set('page', String(params.page));
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.search !== undefined) query.set('search', params.search);
  const response = await fetch(`${BASE_URL}/workflow/shooting?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  try {
    const payload = await readApiPayload(response, '获取成片制作列表失败');
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const record = payload as Record<string, unknown>;
      const data = Array.isArray(record.data) ? record.data as Shooting[] : null;
      const pagination = record.pagination && typeof record.pagination === 'object'
        ? record.pagination as Record<string, unknown>
        : null;
      const total = typeof pagination?.total === 'number' ? pagination.total : record.total;
      const page = typeof pagination?.page === 'number' ? pagination.page : record.page;
      const limit = typeof pagination?.limit === 'number' ? pagination.limit : record.limit;
      if (data && typeof total === 'number' && typeof page === 'number' && typeof limit === 'number') {
        let summary: ShootingSummary | null = null;
        if (record.summary !== undefined) {
          if (!record.summary || typeof record.summary !== 'object' || Array.isArray(record.summary)) throw new Error('获取成片制作列表失败');
          const rawSummary = record.summary as Record<string, unknown>;
          const values = [rawSummary.today, rawSummary.active, rawSummary.handoff, rawSummary.done];
          if (!values.every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) throw new Error('获取成片制作列表失败');
          summary = { today: values[0] as number, active: values[1] as number, handoff: values[2] as number, done: values[3] as number };
        }
        return { data, total, page, limit, summary };
      }
    }
    throw new Error('获取成片制作列表失败');
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

// Existing detail pages refine this legacy envelope locally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getShootingById(id: number): Promise<any> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  try {
    return unwrapApiResponse(await readApiPayload(response, '获取成片制作记录失败'), '获取成片制作记录失败');
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

export async function getShootingDeleteStatus(id: number): Promise<'deleted' | 'exists'> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return 'deleted';
  if (response.ok) return 'exists';
  const error = new Error(await getErrorMessage(response, '读取成片制作记录失败')) as Error & { status?: number };
  error.status = response.status;
  throw error;
}

export async function getShootingCompletionStatus(id: number): Promise<{ state: 'completed' } | { state: 'other'; status: string } | { state: 'missing' }> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return { state: 'missing' };
  if (!response.ok) {
    const error = new Error(await getErrorMessage(response, '读取成片制作状态失败')) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const record: unknown = unwrapApiResponse(await readApiPayload(response, '读取成片制作状态失败'), '读取成片制作状态失败');
  if (!record || typeof record !== 'object' || !('status' in record)
    || typeof record.status !== 'string' || record.status.length === 0) {
    throw new Error('服务器返回的成片制作状态无效');
  }
  return record.status === 'completed'
    ? { state: 'completed' }
    : { state: 'other', status: record.status };
}

export async function deleteShooting(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader(),
  });
  return readWorkflowMutation(response, '删除成片制作记录失败');
}

export async function updateShooting(id: number, data: { topic_id?: number; plan_date?: string; location?: string; equipment?: string; status?: string; script_content?: string; script_source_production_id?: number; script_source_version?: string; expected_content?: string; expected_source_production_id?: number | null; expected_source_version?: string | null; version_action?: 'minor' | 'major' | 'none' }): Promise<{ message: string; archiveSync?: PublishedArchiveSyncState }> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readWorkflowMutation(response, '更新成片制作记录失败');
}

export async function getShootingScriptVersions(id: number) {
  return getWorkflowDocumentVersions(`/workflow/shooting/${id}/versions`);
}

export async function syncShootingPublishedArchive(id: number): Promise<{ message: string; archiveSync: Exclude<PublishedArchiveSyncState, 'pending' | 'not_required'> }> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/${id}/archive-sync`, {
    method: 'POST',
    headers: getAuthHeader(),
  });
  return readWorkflowMutation(response, '同步发布归档失败');
}

export async function getShootingCreateStatus(clientRequestId: string): Promise<
  | { status: 'missing' }
  | { status: 'deleted' }
  | { status: 'created'; shootingId: number }
> {
  const response = await fetch(`${BASE_URL}/workflow/shooting/create-request/${encodeURIComponent(clientRequestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return { status: 'missing' };
  if (response.status === 410) return { status: 'deleted' };
  try {
    const payload = unwrapApiResponse<{ shootingId?: unknown }>(
      await readApiPayload(response, '核实成片制作计划创建状态失败'),
      '核实成片制作计划创建状态失败',
    );
    const shootingId = Number((payload as { shootingId?: unknown } | null)?.shootingId);
    if (!Number.isSafeInteger(shootingId) || shootingId <= 0) throw new Error('制作计划创建状态与请求编号不一致');
    return { status: 'created', shootingId };
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

export async function createShooting(
  data: { topic_id: number; plan_date?: string; location?: string; equipment?: string; status?: string },
  clientRequestId?: string,
): Promise<{ message: string; shootingId: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/workflow/shooting`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(clientRequestId ? { ...data, client_request_id: clientRequestId } : data),
  });
  return readWorkflowMutation(response, '添加拍摄计划失败');
}

// Publishing
export async function getPublishing(params?: { topic_id?: number; page?: number; limit?: number; list_query?: string }): Promise<PaginatedWorkflowResult<Publishing> & { summary: PublishingSummary }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const fallback = '获取发布列表失败';
  const response = await fetch(`${BASE_URL}/workflow/publishing?${query}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  try {
    const payload = await readApiPayload(response, fallback);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(fallback);
    const record = payload as Record<string, unknown>;
    if (!Array.isArray(record.data)) throw new Error(fallback);
    const pagination = record.pagination && typeof record.pagination === 'object' && !Array.isArray(record.pagination)
      ? record.pagination as Record<string, unknown>
      : record;
    const total = Number(pagination.total);
    const page = Number(pagination.page);
    const limit = Number(pagination.limit);
    if (![total, page, limit].every(Number.isSafeInteger) || total < 0 || page < 1 || limit < 1) throw new Error(fallback);
    const rawSummary = record.summary;
    if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) throw new Error(fallback);
    const summaryRecord = rawSummary as Record<string, unknown>;
    const summary = {
      today: Number(summaryRecord.today),
      pending: Number(summaryRecord.pending),
      published: Number(summaryRecord.published),
      failed: Number(summaryRecord.failed),
    };
    if (!Object.values(summary).every(Number.isSafeInteger)) throw new Error(fallback);
    return { data: record.data as Publishing[], total, page, limit, summary };
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

// Existing detail pages refine this legacy envelope locally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getPublishingById(id: number): Promise<any> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  try {
    return unwrapApiResponse(await readApiPayload(response, '获取发布详情失败'), '获取发布详情失败');
  } catch (error) {
    if (error instanceof Error && !response.ok) (error as Error & { status?: number }).status = response.status;
    throw error;
  }
}

export async function getPublishingDeleteStatus(id: number): Promise<'exists' | 'deleted'> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return 'deleted';
  const payload = unwrapApiResponse<unknown>(await readApiPayload(response, '获取发布记录状态失败'), '获取发布记录状态失败');
  if (!payload || typeof payload !== 'object' || Number((payload as { id?: unknown }).id) !== id) {
    throw new Error('发布详情与待核实记录不一致');
  }
  return 'exists';
}

export async function getPublishingCreateStatus(clientRequestId: string): Promise<
  | { status: 'missing' }
  | { status: 'deleted' }
  | { status: 'created'; publishingId: number }
> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/create-request/${encodeURIComponent(clientRequestId)}`, {
    cache: 'no-store',
    headers: getAuthHeader(),
  });
  if (response.status === 404) return { status: 'missing' };
  if (response.status === 410) return { status: 'deleted' };
  const payload = unwrapApiResponse<unknown>(await readApiPayload(response, '核实发布记录创建状态失败'), '核实发布记录创建状态失败');
  const publishingId = Number((payload as { publishingId?: unknown } | null)?.publishingId);
  if (!Number.isSafeInteger(publishingId) || publishingId <= 0) throw new Error('发布创建状态与请求编号不一致');
  return { status: 'created', publishingId };
}

export interface PublishingUpdatePayload {
  platform?: string;
  url?: string;
  status?: string;
  publish_time?: string;
  views?: number | null;
  likes?: number | null;
  shares?: number | null;
  comments?: number | null;
}

export interface PublishingUpdateSnapshot extends PublishingUpdatePayload {
  id: number;
  topic_id: number;
}

export type PublishingUpdateVerification =
  | { status: 'missing' }
  | { status: 'applied' | 'unchanged' | 'changed'; current: PublishingUpdateSnapshot };

function normalizePublishingUpdateValue(field: keyof PublishingUpdatePayload, value: unknown) {
  if (field === 'views' || field === 'likes' || field === 'shares' || field === 'comments') {
    return value == null || value === '' ? null : Number(value);
  }
  if (field === 'publish_time') return String(value ?? '').replace('T', ' ').slice(0, 10);
  return String(value ?? '');
}

export async function getPublishingUpdateStatus(
  id: number,
  expected: PublishingUpdatePayload,
  original: PublishingUpdatePayload,
): Promise<PublishingUpdateVerification> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return { status: 'missing' };
  if (!response.ok) throw new Error('获取发布记录更新状态失败');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || Number((payload as { id?: unknown }).id) !== id) {
    throw new Error('发布详情与待核实记录不一致');
  }
  const row = payload as Record<string, unknown>;
  const current: PublishingUpdateSnapshot = {
    id,
    topic_id: Number(row.topic_id),
    platform: String(row.publishing_platform ?? row.platform ?? ''),
    url: String(row.url ?? ''),
    status: String(row.publishing_status ?? row.status ?? ''),
    publish_time: String(row.publishing_publish_time ?? row.publish_time ?? ''),
    views: row.manual_views == null ? null : Number(row.manual_views),
    likes: row.manual_likes == null ? null : Number(row.manual_likes),
    shares: row.manual_shares == null ? null : Number(row.manual_shares),
    comments: row.manual_comments == null ? null : Number(row.manual_comments),
  };
  if (!Number.isInteger(current.topic_id) || current.topic_id <= 0) {
    throw new Error('发布详情缺少有效选题编号');
  }
  const fields = Object.keys(expected).filter((field) => expected[field as keyof PublishingUpdatePayload] !== undefined) as Array<keyof PublishingUpdatePayload>;
  const matches = (values: PublishingUpdatePayload) => fields.every((field) => (
    normalizePublishingUpdateValue(field, current[field]) === normalizePublishingUpdateValue(field, values[field])
  ));
  const matchesExpected = matches(expected);
  const matchesOriginal = matches(original);
  if (matchesExpected && !matchesOriginal) return { status: 'applied', current };
  if (matchesOriginal) return { status: 'unchanged', current };
  if (matchesExpected) return { status: 'applied', current };
  return { status: 'changed', current };
}

export async function createPublishing(data: { 
  topic_id: number; 
  platform?: string; 
  url?: string; 
  status?: string; 
  publish_time?: string;
  views?: number | null;
  likes?: number | null;
  shares?: number | null;
  comments?: number | null;
}, clientRequestId?: string): Promise<{ message: string; publishingId: number; idempotent_replay?: boolean }> {
  const response = await fetch(`${BASE_URL}/workflow/publishing`, {
    method: 'POST',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(clientRequestId ? { ...data, client_request_id: clientRequestId } : data)
  });
  return readWorkflowMutation(response, '添加发布记录失败');
}

export async function updatePublishing(id: number, data: PublishingUpdatePayload & {
  script_content?: string;
  script_source_production_id?: number;
  script_source_version?: string;
  version_action?: 'minor' | 'major' | 'none';
  expected_content?: string;
  expected_source_production_id?: number | null;
  expected_source_version?: string | null;
}): Promise<{ message: string; archiveSync?: PublishedArchiveSyncState }> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readWorkflowMutation(response, '更新发布记录失败');
}

export async function getPublishingScriptVersions(id: number) {
  return getWorkflowDocumentVersions(`/workflow/publishing/${id}/versions`);
}

export async function syncPublishingPublishedArchive(id: number): Promise<{ message: string; archiveSync: Exclude<PublishedArchiveSyncState, 'pending' | 'not_required'> }> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}/archive-sync`, {
    method: 'POST',
    headers: getAuthHeader(),
  });
  return readWorkflowMutation(response, '同步发布归档失败');
}

export async function deletePublishing(id: number): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    method: 'DELETE',
    headers: getAuthHeader()
  });
  return readWorkflowMutation(response, '删除发布记录失败');
}

export type PublishingDouyinCandidate = {
  id: number;
  account_id: number;
  title: string;
  publish_time?: string | null;
  play_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
  linked_publishing_id?: number | null;
  match_method: 'exact' | 'containment' | 'fuzzy';
  match_score: number;
};

export async function reconcilePublishingDouyin(): Promise<{
  message: string;
  linked: number;
  reviewed: number;
  ambiguous: number;
  unmatched: number;
  archiveSyncPending: number;
}> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/douyin/reconcile`, {
    method: 'POST',
    headers: getAuthHeader(),
  });
  return readWorkflowMutation(response, '刷新抖音作品关联失败');
}

export async function getPublishingDouyinCandidates(id: number, query?: string): Promise<{
  publishing: { id: number; title: string };
  candidates: PublishingDouyinCandidate[];
}> {
  const search = new URLSearchParams();
  if (query?.trim()) search.set('query', query.trim());
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}/douyin-candidates?${search}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  return unwrapApiResponse(await readApiPayload(response, '获取抖音作品候选失败'), '获取抖音作品候选失败') as {
    publishing: { id: number; title: string };
    candidates: PublishingDouyinCandidate[];
  };
}

export async function updatePublishingDouyinLink(id: number, douyinWorkId: number | null): Promise<{ message: string }> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}/douyin-link`, {
    method: 'PUT',
    headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ douyin_work_id: douyinWorkId }),
  });
  return readWorkflowMutation(response, '更新抖音作品关联失败');
}

export type PublishingDouyinLinkState =
  | { status: 'missing' }
  | { status: 'exists'; publishingId: number; douyinWorkId: number | null };

export async function getPublishingDouyinLinkState(id: number): Promise<PublishingDouyinLinkState> {
  const response = await fetch(`${BASE_URL}/workflow/publishing/${id}`, {
    headers: getAuthHeader(),
    cache: 'no-store',
  });
  if (response.status === 404) return { status: 'missing' };
  const payload = unwrapApiResponse<unknown>(await readApiPayload(response, '获取发布记录抖音关联状态失败'), '获取发布记录抖音关联状态失败');
  if (!payload || typeof payload !== 'object') throw new Error('发布记录抖音关联状态无效');
  const row = payload as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(row, 'douyin_work_id')) {
    throw new Error('发布记录缺少抖音关联状态');
  }
  const publishingId = Number(row.id);
  const rawDouyinWorkId = row.douyin_work_id;
  const douyinWorkId = rawDouyinWorkId == null ? null : Number(rawDouyinWorkId);
  if (publishingId !== id || (douyinWorkId !== null && (!Number.isSafeInteger(douyinWorkId) || douyinWorkId <= 0))) {
    throw new Error('发布记录抖音关联状态与待核实记录不一致');
  }
  return { status: 'exists', publishingId, douyinWorkId };
}
