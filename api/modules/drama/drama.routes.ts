import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { createAsyncRouter } from '../../middleware/async-router';
import { authenticate } from '../../middleware/auth';
import { noStoreResponse } from '../../middleware/no-store';
import { requireAllPermissions, requirePermission } from '../../middleware/permissions';
import { beijingNow, queryAll, queryOne, runInTransaction, type TransactionContext } from '../../database/utils';
import { canAccessTopic } from '../../utils/access';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess, sendSuccessWithPagination } from '../../utils/response';
import dramaStoryboardRoutes from './drama-storyboard.routes';

type ProjectRow = {
  id: number;
  title: string;
  description: string;
  status: 'active' | 'archived';
  created_by: number | null;
  created_at: string;
  updated_at: string;
};

type EpisodeRow = {
  id: number;
  project_id: number;
  episode_no: number;
  title: string;
  topic_id: number;
  owner_user_id: number | null;
  status: 'active' | 'archived';
  created_by: number | null;
  created_at: string;
  updated_at: string;
  topic_title?: string;
  owner_name?: string | null;
};

type ProjectRole = 'producer' | 'writer' | 'director' | 'art' | 'post';
const PROJECT_ROLES = new Set<ProjectRole>(['producer', 'writer', 'director', 'art', 'post']);
const router = createAsyncRouter();

router.use(noStoreResponse);

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function pagination(query: Request['query']) {
  const pageValue = query.page === undefined ? 1 : Number(query.page);
  const limitValue = query.limit === undefined ? 50 : Number(query.limit);
  if (!Number.isSafeInteger(pageValue) || pageValue < 1 || !Number.isSafeInteger(limitValue) || limitValue < 1 || limitValue > 100) return null;
  return { page: pageValue, limit: limitValue, offset: (pageValue - 1) * limitValue };
}

function isText(value: unknown, maxLength: number, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= maxLength && (allowEmpty || value.trim().length > 0);
}

function sendProjectMissing(res: Response) {
  return sendCompatibleApiError(res, '剧目不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
}

async function projectForMember(projectId: number, userId: number) {
  return queryOne<ProjectRow>(
    `SELECT p.id,p.title,p.description,p.status,p.created_by,p.created_at,p.updated_at
     FROM drama_projects p
     WHERE p.id=? AND EXISTS (
       SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?
     )`,
    [projectId, userId],
  );
}

async function isProjectManagerInTransaction(tx: Pick<TransactionContext, 'queryOne'>, projectId: number, userId: number) {
  const manager = await tx.queryOne<{ allowed: number }>(
    `SELECT 1 AS allowed FROM drama_projects p
     WHERE p.id=? AND (p.created_by=? OR EXISTS (
       SELECT 1 FROM drama_project_members m
       WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director')
     ))`,
    [projectId, userId, userId],
  );
  return Boolean(manager);
}

async function canCaptureProjectScriptInTransaction(tx: Pick<TransactionContext, 'queryOne'>, projectId: number, userId: number) {
  if (await isProjectManagerInTransaction(tx, projectId, userId)) return true;
  return Boolean(await tx.queryOne(
    "SELECT 1 FROM drama_project_members WHERE project_id=? AND user_id=? AND project_role='writer'",
    [projectId, userId],
  ));
}

router.get('/projects', authenticate, requirePermission('production:view'), async (req, res) => {
  const page = pagination(req.query);
  if (!page) return sendCompatibleApiError(res, '分页参数无效', 400, 'VALIDATION_ERROR');
  try {
    const params = [req.user!.id];
    const count = await queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM drama_projects p
       WHERE EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)`,
      params,
    );
    const projects = await queryAll<ProjectRow & { episode_count: number }>(
      `SELECT p.id,p.title,p.description,p.status,p.created_by,p.created_at,p.updated_at,
         (SELECT COUNT(*) FROM drama_episodes e WHERE e.project_id=p.id) AS episode_count
       FROM drama_projects p
       WHERE EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)
       ORDER BY p.updated_at DESC,p.id DESC LIMIT ? OFFSET ?`,
      [...params, page.limit, page.offset],
    );
    return sendSuccessWithPagination(res, projects, Number(count?.total || 0), page.page, page.limit);
  } catch (error) {
    return sendSafeServerError(res, '读取剧目列表失败', 'drama.projects.list', error);
  }
});

router.post('/projects', authenticate, requirePermission('production:update'), async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  if (!isText(title, 120) || !isText(description, 2000, true)) {
    return sendCompatibleApiError(res, '剧目名称或简介格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const created = await runInTransaction(async (tx) => {
      const now = beijingNow();
      const projectId = await tx.executeInsert(
        `INSERT INTO drama_projects(title,description,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?)`,
        [title, description, req.user!.id, now, now],
      );
      await tx.execute(
        `INSERT INTO drama_project_members(project_id,user_id,project_role,added_by,created_at,updated_at)
         VALUES(?,?,'producer',?,?,?)`,
        [projectId, req.user!.id, req.user!.id, now, now],
      );
      return tx.queryOne<ProjectRow>(
        `SELECT id,title,description,status,created_by,created_at,updated_at FROM drama_projects WHERE id=?`,
        [projectId],
      );
    });
    return sendSuccess(res, created, '剧目创建成功', 201);
  } catch (error) {
    return sendSafeServerError(res, '创建剧目失败', 'drama.projects.create', error);
  }
});

router.get('/projects/:projectId', authenticate, requirePermission('production:view'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  if (!projectId) return sendCompatibleApiError(res, '剧目编号无效', 400, 'VALIDATION_ERROR');
  try {
    const project = await projectForMember(projectId, req.user!.id);
    if (!project) return sendProjectMissing(res);
    const [members, episodes] = await Promise.all([
      queryAll(`SELECT m.user_id,u.name,u.username,m.project_role,m.created_at
        FROM drama_project_members m LEFT JOIN users u ON u.id=m.user_id
        WHERE m.project_id=? AND m.user_id IS NOT NULL ORDER BY m.project_role,m.id`, [projectId]),
      queryAll(`SELECT e.id,e.project_id,e.episode_no,e.title,e.topic_id,t.title AS topic_title,
          e.owner_user_id,COALESCE(u.name,u.username) AS owner_name,e.status,e.created_by,e.created_at,e.updated_at,
          (SELECT COUNT(*) FROM drama_script_snapshots s WHERE s.episode_id=e.id) AS final_snapshot_count,
          (SELECT MAX(s.captured_at) FROM drama_script_snapshots s WHERE s.episode_id=e.id) AS finalized_at
        FROM drama_episodes e JOIN topics t ON t.id=e.topic_id
        LEFT JOIN users u ON u.id=e.owner_user_id
        WHERE e.project_id=? ORDER BY e.episode_no,e.id`, [projectId]),
    ]);
    return sendSuccess(res, { ...project, members, episodes });
  } catch (error) {
    return sendSafeServerError(res, '读取剧目详情失败', 'drama.projects.detail', error);
  }
});

router.get('/projects/:projectId/eligible-members', authenticate, requirePermission('production:update'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  if (!projectId) return sendCompatibleApiError(res, '剧目编号无效', 400, 'VALIDATION_ERROR');
  try {
    const access = await queryOne<{ status: string; is_member: number; is_manager: number }>(
      `SELECT p.status,
        EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?) AS is_member,
        (p.created_by=? OR EXISTS(
          SELECT 1 FROM drama_project_members m
          WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director')
        )) AS is_manager
       FROM drama_projects p WHERE p.id=?`,
      [req.user!.id, req.user!.id, req.user!.id, projectId],
    );
    if (!access || Number(access.is_member) !== 1) return sendProjectMissing(res);
    if (Number(access.is_manager) !== 1) {
      return sendCompatibleApiError(res, '仅剧目负责人或导演可读取可选成员名单', 403, 'PERMISSION_DENIED');
    }
    if (access.status !== 'active') return sendCompatibleApiError(res, '已归档剧目不能调整成员', 409, 'CONFLICT');
    const members = await queryAll<{ id: number; name: string; username: string; role: string }>(
      `SELECT id,COALESCE(NULLIF(TRIM(name),''),username) AS name,username,role
       FROM users WHERE enabled=1 ORDER BY name COLLATE NOCASE,username COLLATE NOCASE,id`,
    );
    return sendSuccess(res, members);
  } catch (error) {
    return sendSafeServerError(res, '读取可选成员名单失败', 'drama.project_members.eligible', error);
  }
});

router.patch('/projects/:projectId', authenticate, requirePermission('production:update'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  if (!projectId) return sendCompatibleApiError(res, '剧目编号无效', 400, 'VALIDATION_ERROR');
  const { title, description, status } = req.body ?? {};
  if (title === undefined && description === undefined && status === undefined) {
    return sendCompatibleApiError(res, '没有可更新的剧目信息', 400, 'VALIDATION_ERROR');
  }
  if ((title !== undefined && !isText(title, 120))
    || (description !== undefined && !isText(description, 2000, true))
    || (status !== undefined && status !== 'active' && status !== 'archived')) {
    return sendCompatibleApiError(res, '剧目信息格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const updated = await runInTransaction(async (tx) => {
      const project = await tx.queryOne<ProjectRow>(
        `SELECT id,title,description,status,created_by,created_at,updated_at
         FROM drama_projects WHERE id=? AND EXISTS (
           SELECT 1 FROM drama_project_members m WHERE m.project_id=drama_projects.id AND m.user_id=?
         )`,
        [projectId, req.user!.id],
      );
      if (!project) return { kind: 'missing' as const };
      if (!await isProjectManagerInTransaction(tx, projectId, req.user!.id)) return { kind: 'forbidden' as const };
      const nextTitle = title === undefined ? project.title : String(title).trim();
      const nextDescription = description === undefined ? project.description : String(description);
      const nextStatus = status === undefined ? project.status : status as 'active' | 'archived';
      await tx.execute(
        'UPDATE drama_projects SET title=?,description=?,status=?,updated_at=? WHERE id=?',
        [nextTitle, nextDescription, nextStatus, beijingNow(), projectId],
      );
      return { kind: 'ok' as const, project: await tx.queryOne<ProjectRow>(
        'SELECT id,title,description,status,created_by,created_at,updated_at FROM drama_projects WHERE id=?', [projectId],
      ) };
    });
    if (updated.kind === 'missing') return sendProjectMissing(res);
    if (updated.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人或导演可管理剧目信息', 403, 'PERMISSION_DENIED');
    return sendSuccess(res, updated.project, '剧目信息已更新');
  } catch (error) {
    return sendSafeServerError(res, '更新剧目信息失败', 'drama.projects.update', error);
  }
});

router.put('/projects/:projectId/members', authenticate, requirePermission('production:update'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  const userId = positiveId(req.body?.user_id);
  const projectRole = req.body?.project_role as ProjectRole;
  if (!projectId || !userId || !PROJECT_ROLES.has(projectRole)) {
    return sendCompatibleApiError(res, '项目成员或分工格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const project = await tx.queryOne<{ id: number; status: string }>(
        `SELECT p.id,p.status FROM drama_projects p
         WHERE p.id=? AND EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)`,
        [projectId, req.user!.id],
      );
      if (!project) return { kind: 'missing' as const };
      if (project.status !== 'active') return { kind: 'archived' as const };
      if (!await isProjectManagerInTransaction(tx, projectId, req.user!.id)) return { kind: 'forbidden' as const };
      const user = await tx.queryOne<{ id: number }>('SELECT id FROM users WHERE id=? AND enabled=1', [userId]);
      if (!user) return { kind: 'user_missing' as const };
      const now = beijingNow();
      await tx.execute(
        `INSERT INTO drama_project_members(project_id,user_id,project_role,added_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,user_id,project_role)
         DO UPDATE SET added_by=excluded.added_by,updated_at=excluded.updated_at`,
        [projectId, userId, projectRole, req.user!.id, now, now],
      );
      return { kind: 'ok' as const };
    });
    if (result.kind === 'missing') return sendProjectMissing(res);
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档剧目不能调整成员', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人或导演可管理项目成员', 403, 'PERMISSION_DENIED');
    if (result.kind === 'user_missing') return sendCompatibleApiError(res, '成员不存在或已停用', 404, 'RESOURCE_NOT_FOUND');
    return sendSuccess(res, { project_id: projectId, user_id: userId, project_role: projectRole }, '项目分工已保存');
  } catch (error) {
    return sendSafeServerError(res, '保存项目成员失败', 'drama.project_members.upsert', error);
  }
});

router.delete('/projects/:projectId/members/:userId/:projectRole', authenticate, requirePermission('production:update'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  const userId = positiveId(req.params.userId);
  const projectRole = req.params.projectRole as ProjectRole;
  if (!projectId || !userId || !PROJECT_ROLES.has(projectRole)) {
    return sendCompatibleApiError(res, '项目成员编号或分工无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const project = await tx.queryOne<{ id: number; status: string }>(
        `SELECT p.id,p.status FROM drama_projects p
         WHERE p.id=? AND EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)`,
        [projectId, req.user!.id],
      );
      if (!project) return { kind: 'missing' as const };
      if (project.status !== 'active') return { kind: 'archived' as const };
      if (!await isProjectManagerInTransaction(tx, projectId, req.user!.id)) return { kind: 'forbidden' as const };
      const member = await tx.queryOne<{ id: number }>(
        'SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? AND project_role=?',
        [projectId, userId, projectRole],
      );
      if (!member) return { kind: 'member_missing' as const };
      const assignments = await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*) AS count FROM drama_episodes e
         WHERE e.project_id=? AND e.owner_user_id=?
           AND NOT EXISTS (SELECT 1 FROM drama_project_members m
             WHERE m.project_id=e.project_id AND m.user_id=e.owner_user_id AND m.id<>?)`,
        [projectId, userId, member.id],
      );
      if (Number(assignments?.count || 0) > 0) return { kind: 'assigned' as const };
      const shotAssignments = await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*) AS count FROM drama_shots sh
         JOIN drama_scenes s ON s.id=sh.scene_id JOIN drama_episodes e ON e.id=s.episode_id
         WHERE e.project_id=? AND sh.owner_user_id=?
           AND NOT EXISTS (SELECT 1 FROM drama_project_members m
             WHERE m.project_id=e.project_id AND m.user_id=sh.owner_user_id AND m.id<>?)`,
        [projectId, userId, member.id],
      );
      if (Number(shotAssignments?.count || 0) > 0) return { kind: 'assigned_shots' as const };
      await tx.execute('DELETE FROM drama_project_members WHERE id=?', [member.id]);
      return { kind: 'ok' as const };
    });
    if (result.kind === 'missing') return sendProjectMissing(res);
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档剧目不能调整成员', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人或导演可管理项目成员', 403, 'PERMISSION_DENIED');
    if (result.kind === 'member_missing') return sendCompatibleApiError(res, '项目成员分工不存在', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'assigned') return sendCompatibleApiError(res, '该成员仍负责剧集，请先调整剧集负责人', 409, 'CONFLICT');
    if (result.kind === 'assigned_shots') return sendCompatibleApiError(res, '该成员仍负责分镜，请先调整镜头负责人', 409, 'CONFLICT');
    return sendSuccess(res, { project_id: projectId, user_id: userId, project_role: projectRole }, '项目分工已移除');
  } catch (error) {
    return sendSafeServerError(res, '移除项目成员失败', 'drama.project_members.remove', error);
  }
});

router.post('/projects/:projectId/episodes', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  const episodeNo = Number(req.body?.episode_no);
  const topicId = positiveId(req.body?.topic_id);
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const ownerUserId = req.body?.owner_user_id == null ? null : positiveId(req.body.owner_user_id);
  if (!projectId || !Number.isSafeInteger(episodeNo) || episodeNo < 1 || episodeNo > 999
    || !topicId || !isText(title, 120) || (req.body?.owner_user_id != null && !ownerUserId)) {
    return sendCompatibleApiError(res, '剧集编号、标题、选题或负责人格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const project = await tx.queryOne<{ id: number; status: string }>(
        `SELECT p.id,p.status FROM drama_projects p
         WHERE p.id=? AND EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)`,
        [projectId, req.user!.id],
      );
      if (!project) return { kind: 'missing' as const };
      if (project.status !== 'active') return { kind: 'archived' as const };
      if (!await isProjectManagerInTransaction(tx, projectId, req.user!.id)) return { kind: 'forbidden' as const };
      const topic = await tx.queryOne<{ id: number; title: string; creator_id: number | null; assignee_id: number | null; participant_id: number | null }>(
        `SELECT t.id,t.title,t.creator_id,t.assignee_id,p.operator_id AS participant_id
         FROM topics t LEFT JOIN production p ON p.topic_id=t.id AND p.status='approved'
         WHERE t.id=? ORDER BY p.id DESC LIMIT 1`, [topicId],
      );
      if (!topic || !canAccessTopic(req.user, topic)) return { kind: 'topic_forbidden' as const };
      if (ownerUserId) {
        const owner = await tx.queryOne<{ id: number }>(
          'SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? LIMIT 1', [projectId, ownerUserId],
        );
        if (!owner) return { kind: 'owner_not_member' as const };
      }
      const duplicateNo = await tx.queryOne<{ id: number }>('SELECT id FROM drama_episodes WHERE project_id=? AND episode_no=?', [projectId, episodeNo]);
      if (duplicateNo) return { kind: 'number_conflict' as const };
      const duplicateTopic = await tx.queryOne<{ id: number }>('SELECT id FROM drama_episodes WHERE project_id=? AND topic_id=?', [projectId, topicId]);
      if (duplicateTopic) return { kind: 'topic_conflict' as const };
      const now = beijingNow();
      const episodeId = await tx.executeInsert(
        `INSERT INTO drama_episodes(project_id,episode_no,title,topic_id,owner_user_id,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?)`,
        [projectId, episodeNo, title, topicId, ownerUserId, req.user!.id, now, now],
      );
      return { kind: 'ok' as const, episode: await tx.queryOne<EpisodeRow>(
        `SELECT e.id,e.project_id,e.episode_no,e.title,e.topic_id,t.title AS topic_title,e.owner_user_id,
          COALESCE(u.name,u.username) AS owner_name,e.status,e.created_by,e.created_at,e.updated_at
         FROM drama_episodes e JOIN topics t ON t.id=e.topic_id LEFT JOIN users u ON u.id=e.owner_user_id WHERE e.id=?`,
        [episodeId],
      ) };
    });
    if (result.kind === 'missing') return sendProjectMissing(res);
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档剧目不能新增剧集', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人或导演可新增剧集', 403, 'PERMISSION_DENIED');
    if (result.kind === 'topic_forbidden') return sendCompatibleApiError(res, '选题不存在或当前账号无权查看', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'owner_not_member') return sendCompatibleApiError(res, '剧集负责人必须先加入当前剧目', 409, 'CONFLICT');
    if (result.kind === 'number_conflict') return sendCompatibleApiError(res, '同一剧目不能重复使用集号', 409, 'CONFLICT');
    if (result.kind === 'topic_conflict') return sendCompatibleApiError(res, '该选题已关联到当前剧目的其他剧集', 409, 'CONFLICT');
    return sendSuccess(res, result.episode, '剧集创建成功', 201);
  } catch (error) {
    return sendSafeServerError(res, '创建剧集失败', 'drama.episodes.create', error);
  }
});

router.get('/projects/:projectId/episodes', authenticate, requirePermission('production:view'), async (req, res) => {
  const projectId = positiveId(req.params.projectId);
  const page = pagination(req.query);
  if (!projectId) return sendCompatibleApiError(res, '剧目编号无效', 400, 'VALIDATION_ERROR');
  if (!page) return sendCompatibleApiError(res, '分页参数无效', 400, 'VALIDATION_ERROR');
  try {
    if (!await projectForMember(projectId, req.user!.id)) return sendProjectMissing(res);
    const total = await queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM drama_episodes WHERE project_id=?', [projectId]);
    const episodes = await queryAll<EpisodeRow & { final_snapshot_count: number; finalized_at: string | null }>(
      `SELECT e.id,e.project_id,e.episode_no,e.title,e.topic_id,t.title AS topic_title,e.owner_user_id,
        COALESCE(u.name,u.username) AS owner_name,e.status,e.created_by,e.created_at,e.updated_at,
        (SELECT COUNT(*) FROM drama_script_snapshots s WHERE s.episode_id=e.id) AS final_snapshot_count,
        (SELECT MAX(s.captured_at) FROM drama_script_snapshots s WHERE s.episode_id=e.id) AS finalized_at
       FROM drama_episodes e JOIN topics t ON t.id=e.topic_id LEFT JOIN users u ON u.id=e.owner_user_id
       WHERE e.project_id=? ORDER BY e.episode_no,e.id LIMIT ? OFFSET ?`,
      [projectId, page.limit, page.offset],
    );
    return sendSuccessWithPagination(res, episodes, Number(total?.total || 0), page.page, page.limit);
  } catch (error) {
    return sendSafeServerError(res, '读取剧集列表失败', 'drama.episodes.list', error);
  }
});

router.patch('/episodes/:episodeId', authenticate, requirePermission('production:update'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  const { episode_no: episodeNoRaw, title, owner_user_id: ownerRaw, status } = req.body ?? {};
  if (!episodeId || (episodeNoRaw === undefined && title === undefined && ownerRaw === undefined && status === undefined)) {
    return sendCompatibleApiError(res, '剧集编号无效或没有可更新内容', 400, 'VALIDATION_ERROR');
  }
  const episodeNo = episodeNoRaw === undefined ? undefined : Number(episodeNoRaw);
  const ownerUserId = ownerRaw === undefined || ownerRaw === null ? ownerRaw : positiveId(ownerRaw);
  if ((episodeNo !== undefined && (!Number.isSafeInteger(episodeNo) || episodeNo < 1 || episodeNo > 999))
    || (title !== undefined && !isText(title, 120))
    || (ownerRaw !== undefined && ownerRaw !== null && !ownerUserId)
    || (status !== undefined && status !== 'active' && status !== 'archived')) {
    return sendCompatibleApiError(res, '剧集信息格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const episode = await tx.queryOne<EpisodeRow>(
        `SELECT e.id,e.project_id,e.episode_no,e.title,e.topic_id,e.owner_user_id,e.status,e.created_by,e.created_at,e.updated_at
         FROM drama_episodes e WHERE e.id=? AND EXISTS (
           SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?
         )`, [episodeId, req.user!.id],
      );
      if (!episode) return { kind: 'missing' as const };
      if (!await isProjectManagerInTransaction(tx, Number(episode.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      if (episode.status === 'archived' && status !== 'active' && (episodeNo !== undefined || title !== undefined || ownerRaw !== undefined)) {
        return { kind: 'archived' as const };
      }
      const project = await tx.queryOne<{ status: string }>('SELECT status FROM drama_projects WHERE id=?', [episode.project_id]);
      if (project?.status !== 'active') return { kind: 'archived' as const };
      if (ownerUserId) {
        const owner = await tx.queryOne<{ id: number }>('SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? LIMIT 1', [episode.project_id, ownerUserId]);
        if (!owner) return { kind: 'owner_not_member' as const };
      }
      const nextNo = episodeNo ?? Number(episode.episode_no);
      const duplicate = await tx.queryOne<{ id: number }>('SELECT id FROM drama_episodes WHERE project_id=? AND episode_no=? AND id<>?', [episode.project_id, nextNo, episodeId]);
      if (duplicate) return { kind: 'number_conflict' as const };
      await tx.execute(
        `UPDATE drama_episodes SET episode_no=?,title=?,owner_user_id=?,status=?,updated_at=? WHERE id=?`,
        [nextNo, title === undefined ? episode.title : String(title).trim(), ownerRaw === undefined ? episode.owner_user_id : ownerUserId,
          status === undefined ? episode.status : status, beijingNow(), episodeId],
      );
      return { kind: 'ok' as const, episode: await tx.queryOne<EpisodeRow>(
        `SELECT e.id,e.project_id,e.episode_no,e.title,e.topic_id,t.title AS topic_title,e.owner_user_id,
          COALESCE(u.name,u.username) AS owner_name,e.status,e.created_by,e.created_at,e.updated_at
         FROM drama_episodes e JOIN topics t ON t.id=e.topic_id LEFT JOIN users u ON u.id=e.owner_user_id WHERE e.id=?`, [episodeId],
      ) };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人或导演可调整剧集信息', 403, 'PERMISSION_DENIED');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档剧目或剧集不能修改', 409, 'CONFLICT');
    if (result.kind === 'owner_not_member') return sendCompatibleApiError(res, '剧集负责人必须先加入当前剧目', 409, 'CONFLICT');
    if (result.kind === 'number_conflict') return sendCompatibleApiError(res, '同一剧目不能重复使用集号', 409, 'CONFLICT');
    return sendSuccess(res, result.episode, '剧集信息已更新');
  } catch (error) {
    return sendSafeServerError(res, '更新剧集失败', 'drama.episodes.update', error);
  }
});

router.get('/episodes/:episodeId/final-snapshots', authenticate, requirePermission('production:view'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  if (!episodeId) return sendCompatibleApiError(res, '剧集编号无效', 400, 'VALIDATION_ERROR');
  try {
    const episode = await queryOne<{ project_id: number }>(
      `SELECT e.project_id FROM drama_episodes e WHERE e.id=? AND EXISTS (
        SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?
      )`, [episodeId, req.user!.id],
    );
    if (!episode) return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    const snapshots = await queryAll(
      `SELECT s.id,s.episode_id,s.source_production_id,s.source_topic_id,s.source_topic_title,s.source_version,
        s.content,s.content_markdown,s.content_json,s.content_sha256,s.captured_by,COALESCE(u.name,u.username) AS captured_by_name,s.captured_at
       FROM drama_script_snapshots s LEFT JOIN users u ON u.id=s.captured_by
       WHERE s.episode_id=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 100`, [episodeId],
    );
    return sendSuccess(res, snapshots);
  } catch (error) {
    return sendSafeServerError(res, '读取定稿快照失败', 'drama.script_snapshots.list', error);
  }
});

router.post('/episodes/:episodeId/final-snapshots', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  const productionId = positiveId(req.body?.production_id);
  if (!episodeId || !productionId) return sendCompatibleApiError(res, '剧集或创作记录编号无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const episode = await tx.queryOne<{ id: number; project_id: number; topic_id: number; title: string; status: string }>(
        `SELECT e.id,e.project_id,e.topic_id,e.title,e.status FROM drama_episodes e
         WHERE e.id=? AND EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
        [episodeId, req.user!.id],
      );
      if (!episode) return { kind: 'missing' as const };
      const project = await tx.queryOne<{ status: string }>('SELECT status FROM drama_projects WHERE id=?', [episode.project_id]);
      if (project?.status !== 'active' || episode.status !== 'active') return { kind: 'archived' as const };
      if (!await canCaptureProjectScriptInTransaction(tx, Number(episode.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      const source = await tx.queryOne<{
        id: number; topic_id: number; version: string | null; status: string; content: string | null;
        content_markdown: string | null; content_json: string | null; topic_title: string;
        creator_id: number | null; assignee_id: number | null; participant_id: number | null;
      }>(
        `SELECT p.id,p.topic_id,p.version,p.status,p.content,p.content_markdown,p.content_json,t.title AS topic_title,
          t.creator_id,t.assignee_id,p.operator_id AS participant_id
         FROM production p JOIN topics t ON t.id=p.topic_id WHERE p.id=?`, [productionId],
      );
      if (!source || source.status !== 'approved') return { kind: 'source_unavailable' as const };
      if (Number(source.topic_id) !== Number(episode.topic_id)) return { kind: 'source_mismatch' as const };
      if (!canAccessTopic(req.user, source)) return { kind: 'source_forbidden' as const };
      const version = String(source.version || 'v1.0');
      const content = String(source.content ?? '');
      const contentMarkdown = source.content_markdown == null ? null : String(source.content_markdown);
      const contentJson = source.content_json == null ? null : String(source.content_json);
      const contentSha256 = createHash('sha256').update(JSON.stringify([content, contentMarkdown, contentJson])).digest('hex');
      const now = beijingNow();
      await tx.execute(
        `INSERT INTO drama_script_snapshots(
          episode_id,source_production_id,source_topic_id,source_topic_title,source_version,content,
          content_markdown,content_json,content_sha256,captured_by,captured_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(episode_id,source_production_id,source_version,content_sha256) DO NOTHING`,
        [episodeId, productionId, source.topic_id, source.topic_title, version, content, contentMarkdown, contentJson,
          contentSha256, req.user!.id, now],
      );
      const snapshot = await tx.queryOne(
        `SELECT id,episode_id,source_production_id,source_topic_id,source_topic_title,source_version,content,
          content_markdown,content_json,content_sha256,captured_by,captured_at
         FROM drama_script_snapshots WHERE episode_id=? AND source_production_id=? AND source_version=? AND content_sha256=?`,
        [episodeId, productionId, version, contentSha256],
      );
      return { kind: 'ok' as const, snapshot };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的剧目或剧集不能新增定稿', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅剧目负责人、导演或编剧可保存定稿', 403, 'PERMISSION_DENIED');
    if (result.kind === 'source_unavailable') return sendCompatibleApiError(res, '只能将已审核通过的创作稿定为当前剧集稿件', 409, 'CONFLICT');
    if (result.kind === 'source_mismatch') return sendCompatibleApiError(res, '创作稿关联的选题与当前剧集不一致', 409, 'CONFLICT');
    if (result.kind === 'source_forbidden') return sendCompatibleApiError(res, '当前账号无权读取该创作稿', 403, 'PERMISSION_DENIED');
    return sendSuccess(res, result.snapshot, '定稿快照已保存');
  } catch (error) {
    return sendSafeServerError(res, '保存定稿快照失败', 'drama.script_snapshots.create', error);
  }
});

router.get('/final-snapshots/:snapshotId', authenticate, requirePermission('production:view'), async (req, res) => {
  const snapshotId = positiveId(req.params.snapshotId);
  if (!snapshotId) return sendCompatibleApiError(res, '定稿快照编号无效', 400, 'VALIDATION_ERROR');
  try {
    const snapshot = await queryOne(
      `SELECT s.id,s.episode_id,s.source_production_id,s.source_topic_id,s.source_topic_title,s.source_version,
        s.content,s.content_markdown,s.content_json,s.content_sha256,s.captured_by,s.captured_at
       FROM drama_script_snapshots s JOIN drama_episodes e ON e.id=s.episode_id
       WHERE s.id=? AND EXISTS (SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
      [snapshotId, req.user!.id],
    );
    if (!snapshot) return sendCompatibleApiError(res, '定稿快照不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    return sendSuccess(res, snapshot);
  } catch (error) {
    return sendSafeServerError(res, '读取定稿快照失败', 'drama.script_snapshots.detail', error);
  }
});

router.use(dramaStoryboardRoutes);

export default router;
