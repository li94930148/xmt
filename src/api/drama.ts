import { useAuthStore } from '../store';
import { readApiPayload, readApiResponse } from './response';

const BASE_URL = '/api/drama';

export type DramaProjectRole = 'producer' | 'writer' | 'director' | 'art' | 'post';
export type DramaProjectStatus = 'active' | 'archived';

export type DramaProject = {
  id: number;
  title: string;
  description: string;
  status: DramaProjectStatus;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  episode_count?: number;
};

export type DramaProjectMember = {
  user_id: number;
  name: string | null;
  username?: string | null;
  project_role: DramaProjectRole;
  created_at: string;
};

export type DramaEpisode = {
  id: number;
  project_id: number;
  episode_no: number;
  title: string;
  topic_id: number;
  topic_title?: string;
  owner_user_id: number | null;
  owner_name?: string | null;
  status: DramaProjectStatus;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  final_snapshot_count?: number;
  finalized_at?: string | null;
};

export type DramaProjectDetail = DramaProject & {
  members: DramaProjectMember[];
  episodes: DramaEpisode[];
};

export type EligibleDramaMember = {
  id: number;
  name: string;
  username: string;
  role: string;
};

export type DramaScriptSnapshot = {
  id: number;
  episode_id: number;
  source_production_id: number;
  source_topic_id: number;
  source_topic_title: string;
  source_version: string;
  content: string;
  content_markdown: string | null;
  content_json: string | null;
  content_sha256: string;
  captured_by: number | null;
  captured_by_name?: string | null;
  captured_at: string;
};

export type DramaShotStatus = 'todo' | 'in_progress' | 'blocked' | 'completed';

export type DramaShotComment = {
  id: number;
  shot_id: number;
  body: string;
  created_by: number | null;
  author_name: string | null;
  created_at: string;
};

export type DramaShot = {
  id: number;
  scene_id: number;
  sort_order: number;
  action: string;
  shot_size: string;
  camera_move: string;
  dialogue_sound: string;
  target_seconds: number | null;
  owner_user_id: number | null;
  owner_name: string | null;
  status: DramaShotStatus;
  revision: number;
  created_at: string;
  updated_at: string;
  comment_count?: number;
};

export type DramaStoryboardScene = {
  id: number;
  episode_id: number;
  scene_no: number;
  title: string;
  location: string;
  time_of_day: 'day' | 'night' | 'dawn' | 'dusk' | 'unspecified';
  notes: string;
  layout_revision: number;
  shots: DramaShot[];
};

export type DramaStoryboard = {
  episode: Pick<DramaEpisode, 'id' | 'episode_no' | 'title' | 'project_id' | 'status'> & { project_status: DramaProjectStatus };
  scenes: DramaStoryboardScene[];
  total_shots: number;
};

function getAuthHeader(): Record<string, string> {
  const token = useAuthStore.getState().token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export class DramaApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'DramaApiError';
  }
}

async function request<T>(path: string, fallback: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    cache: 'no-store',
    headers: {
      ...getAuthHeader(),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    return await readApiResponse<T>(response, fallback);
  } catch (error) {
    if (!response.ok) throw new DramaApiError(error instanceof Error ? error.message : fallback, response.status);
    throw error;
  }
}

export async function getDramaProjects(page = 1, limit = 50) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  const response = await fetch(`${BASE_URL}/projects?${query}`, { cache: 'no-store', headers: getAuthHeader() });
  const payload = await readApiPayload(response, '读取剧目列表失败') as {
    data?: unknown;
    pagination?: { page?: unknown; limit?: unknown; total?: unknown };
  };
  if (!Array.isArray(payload.data) || !payload.pagination) throw new Error('剧目列表响应格式无效');
  return {
    data: payload.data as DramaProject[],
    page: Number(payload.pagination.page) || page,
    limit: Number(payload.pagination.limit) || limit,
    total: Number(payload.pagination.total) || 0,
  };
}

export function createDramaProject(input: { title: string; description?: string }) {
  return request<DramaProject>('/projects', '创建剧目失败', 'POST', input);
}

export function getDramaProject(projectId: number) {
  return request<DramaProjectDetail>(`/projects/${projectId}`, '读取剧目详情失败');
}

export function updateDramaProject(projectId: number, input: Partial<Pick<DramaProject, 'title' | 'description' | 'status'>>) {
  return request<DramaProject>(`/projects/${projectId}`, '更新剧目信息失败', 'PATCH', input);
}

export function getEligibleDramaMembers(projectId: number) {
  return request<EligibleDramaMember[]>(`/projects/${projectId}/eligible-members`, '读取可分配成员失败');
}

export function addDramaProjectMember(projectId: number, input: { user_id: number; project_role: DramaProjectRole }) {
  return request<{ project_id: number; user_id: number; project_role: DramaProjectRole }>(`/projects/${projectId}/members`, '添加项目分工失败', 'PUT', input);
}

export function removeDramaProjectMember(projectId: number, userId: number, projectRole: DramaProjectRole) {
  return request<{ project_id: number; user_id: number; project_role: DramaProjectRole }>(`/projects/${projectId}/members/${userId}/${projectRole}`, '移除项目分工失败', 'DELETE');
}

export function createDramaEpisode(projectId: number, input: { episode_no: number; title: string; topic_id: number; owner_user_id?: number | null }) {
  return request<DramaEpisode>(`/projects/${projectId}/episodes`, '创建剧集失败', 'POST', input);
}

export function updateDramaEpisode(episodeId: number, input: Partial<Pick<DramaEpisode, 'episode_no' | 'title' | 'owner_user_id' | 'status'>>) {
  return request<DramaEpisode>(`/episodes/${episodeId}`, '更新剧集失败', 'PATCH', input);
}

export function getDramaEpisodeSnapshots(episodeId: number) {
  return request<DramaScriptSnapshot[]>(`/episodes/${episodeId}/final-snapshots`, '读取定稿版本失败');
}

export function createDramaEpisodeSnapshot(episodeId: number, productionId: number) {
  return request<DramaScriptSnapshot>(`/episodes/${episodeId}/final-snapshots`, '保存定稿快照失败', 'POST', { production_id: productionId });
}

export function getDramaStoryboard(episodeId: number, filters: { mine?: boolean; scene_id?: number; owner_user_id?: number; status?: DramaShotStatus } = {}) {
  const query = new URLSearchParams();
  if (filters.mine) query.set('mine', 'true');
  if (filters.scene_id) query.set('scene_id', String(filters.scene_id));
  if (filters.owner_user_id) query.set('owner_user_id', String(filters.owner_user_id));
  if (filters.status) query.set('status', filters.status);
  return request<DramaStoryboard>(`/episodes/${episodeId}/storyboard${query.size ? `?${query}` : ''}`, '读取分镜表失败');
}

export function createDramaScene(episodeId: number, input: { scene_no: number; title: string; location?: string; time_of_day?: DramaStoryboardScene['time_of_day']; notes?: string }) {
  return request<Omit<DramaStoryboardScene, 'shots'>>(`/episodes/${episodeId}/scenes`, '创建场次失败', 'POST', input);
}

export function createDramaShot(sceneId: number, input: {
  expected_layout_revision: number;
  before_shot_id?: number | null;
  action?: string;
  shot_size?: string;
  camera_move?: string;
  dialogue_sound?: string;
  target_seconds?: number | null;
  owner_user_id?: number | null;
}) {
  return request<{ shot: DramaShot; layout_revision: number }>(`/scenes/${sceneId}/shots`, '添加镜头失败', 'POST', input);
}

export function updateDramaShot(shotId: number, input: Partial<Pick<DramaShot, 'action' | 'shot_size' | 'camera_move' | 'dialogue_sound' | 'target_seconds' | 'owner_user_id' | 'status'>> & { expected_revision: number }) {
  return request<DramaShot>(`/shots/${shotId}`, '更新镜头失败', 'PATCH', input);
}

export function batchAssignDramaShots(sceneId: number, input: { expected_layout_revision: number; shot_ids: number[]; owner_user_id: number | null }) {
  return request<{ scene_id: number; shot_ids: number[]; owner_user_id: number | null }>(`/scenes/${sceneId}/shots/batch-assign`, '批量分派镜头失败', 'POST', input);
}

export function reorderDramaShot(sceneId: number, input: { expected_layout_revision: number; shot_id: number; direction: 'up' | 'down' }) {
  return request<{ layout_revision: number }>(`/scenes/${sceneId}/shots/reorder`, '调整镜头顺序失败', 'POST', input);
}

export function getDramaShotComments(shotId: number) {
  return request<DramaShotComment[]>(`/shots/${shotId}/comments`, '读取镜头批注失败');
}

export function addDramaShotComment(shotId: number, body: string) {
  return request<DramaShotComment>(`/shots/${shotId}/comments`, '添加镜头批注失败', 'POST', { body });
}

export async function downloadDramaStoryboardCsv(episodeId: number, filters: { mine?: boolean; scene_id?: number; owner_user_id?: number; status?: DramaShotStatus } = {}) {
  const query = new URLSearchParams();
  if (filters.mine) query.set('mine', 'true');
  if (filters.scene_id) query.set('scene_id', String(filters.scene_id));
  if (filters.owner_user_id) query.set('owner_user_id', String(filters.owner_user_id));
  if (filters.status) query.set('status', filters.status);
  const response = await fetch(`${BASE_URL}/episodes/${episodeId}/storyboard.csv${query.size ? `?${query}` : ''}`, {
    cache: 'no-store', headers: getAuthHeader(),
  });
  if (!response.ok) {
    await readApiResponse(response, '导出分镜表失败');
    throw new Error('导出分镜表失败');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `drama-episode-${episodeId}-storyboard.csv`;
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type DramaAssetKind = 'character' | 'scene' | 'prop';
export type DramaAssetReference = { kind: string; url: string; caption: string };
export type DramaAssetVersion = {
  id: number; project_id: number; resource_id: number; resource_title: string;
  kind: DramaAssetKind; version_label: string; references: DramaAssetReference[];
  created_by: number; created_at: string;
};
export type DramaDelivery = {
  id: number; shot_id: number; version_label: string; external_url: string; notes: string;
  submitted_by: number; submitter_name: string | null; submitted_at: string;
  decision: 'accepted' | 'rejected' | null; review_notes: string | null;
  reviewed_at: string | null; reviewer_name: string | null; is_adopted: number;
  asset_versions: DramaAssetVersion[];
};
export type DramaShotDeliveries = {
  project_id: number; revision: number; assets: DramaAssetVersion[]; deliveries: DramaDelivery[];
};
export function getDramaAssets(projectId: number) {
  return request<DramaAssetVersion[]>(`/projects/${projectId}/assets`, '读取剧目资料失败');
}
export function createDramaAsset(projectId: number, input: {
  resource_id: number; kind: DramaAssetKind; version_label: string; references: DramaAssetReference[];
}) {
  return request<{ id: number }>(`/projects/${projectId}/assets`, '保存资料版本失败', 'POST', input);
}
export function getDramaShotDeliveries(shotId: number) {
  return request<DramaShotDeliveries>(`/shots/${shotId}/deliveries`, '读取镜头资料和交付失败');
}
export function setDramaShotAssets(shotId: number, revision: number, ids: number[]) {
  return request<{ revision: number }>(`/shots/${shotId}/assets`, '保存镜头资料失败', 'PUT',
    { expected_revision: revision, asset_version_ids: ids });
}
export function submitDramaDelivery(shotId: number, input: { version_label: string; external_url: string; notes: string }) {
  return request<{ id: number }>(`/shots/${shotId}/deliveries`, '提交交付失败', 'POST', input);
}
export function reviewDramaDelivery(deliveryId: number, decision: 'accepted' | 'rejected', notes: string) {
  return request<{ decision: string }>(`/deliveries/${deliveryId}/review`, '保存审核结果失败', 'POST', { decision, notes });
}
export async function downloadDramaDeliveriesCsv(episodeId: number) {
  const response = await fetch(`${BASE_URL}/episodes/${episodeId}/deliveries.csv`, { cache: 'no-store', headers: getAuthHeader() });
  if (!response.ok) {
    await readApiResponse(response, '导出采用版本失败');
    throw new Error('导出采用版本失败');
  }
  const url = URL.createObjectURL(await response.blob());
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `drama-episode-${episodeId}-deliveries.csv`;
    anchor.click();
  } finally { URL.revokeObjectURL(url); }
}
