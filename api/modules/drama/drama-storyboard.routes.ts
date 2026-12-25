import { createAsyncRouter } from '../../middleware/async-router';
import { authenticate } from '../../middleware/auth';
import { noStoreResponse } from '../../middleware/no-store';
import { requireAllPermissions, requirePermission } from '../../middleware/permissions';
import { beijingNow, queryAll, queryOne, runInTransaction, type TransactionContext } from '../../database/utils';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess } from '../../utils/response';

type SceneRow = {
  id: number; episode_id: number; scene_no: number; title: string; location: string;
  time_of_day: string; notes: string; layout_revision: number;
};
type ShotRow = {
  id: number; scene_id: number; sort_order: number; action: string; shot_size: string;
  camera_move: string; dialogue_sound: string; target_seconds: number | null;
  owner_user_id: number | null; owner_name: string | null; status: string; revision: number;
  created_at: string; updated_at: string; comment_count?: number;
};
type ShotCommentRow = {
  id: number; shot_id: number; body: string; created_by: number | null;
  author_name: string | null; created_at: string;
};

const router = createAsyncRouter();
const timeOfDayValues = new Set(['day', 'night', 'dawn', 'dusk', 'unspecified']);
const shotStatuses = new Set(['todo', 'in_progress', 'blocked', 'completed']);

router.use(noStoreResponse);

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function boundedText(value: unknown, maxLength: number, allowEmpty = true): value is string {
  return typeof value === 'string' && value.length <= maxLength && (allowEmpty || value.trim().length > 0);
}

async function shotForMember(shotId: number, userId: number, tx?: Pick<TransactionContext, 'queryOne'>) {
  const query = tx ? tx.queryOne.bind(tx) : queryOne;
  return query<ShotRow & {
    project_id: number; project_status: string; episode_status: string; episode_id: number; layout_revision: number;
  }>(
    `SELECT sh.id,sh.scene_id,sh.sort_order,sh.action,sh.shot_size,sh.camera_move,sh.dialogue_sound,
       sh.target_seconds,sh.owner_user_id,COALESCE(u.name,u.username) AS owner_name,sh.status,sh.revision,
       sh.created_at,sh.updated_at,e.project_id,p.status AS project_status,e.status AS episode_status,
       e.id AS episode_id,s.layout_revision
     FROM drama_shots sh JOIN drama_scenes s ON s.id=sh.scene_id
     JOIN drama_episodes e ON e.id=s.episode_id JOIN drama_projects p ON p.id=e.project_id
     LEFT JOIN users u ON u.id=sh.owner_user_id
     WHERE sh.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
    [shotId, userId],
  );
}

async function canManageProject(tx: Pick<TransactionContext, 'queryOne'>, projectId: number, userId: number) {
  const row = await tx.queryOne<{ allowed: number }>(
    `SELECT 1 AS allowed FROM drama_projects p WHERE p.id=? AND (p.created_by=? OR EXISTS (
       SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director')
     ))`,
    [projectId, userId, userId],
  );
  return Boolean(row);
}

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

async function scopedShots(episodeId: number, userId: number, filters: { sceneId?: number; ownerId?: number; status?: string }) {
  const clauses = ['s.episode_id=?', 'EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)'];
  const params: Array<number | string> = [episodeId, userId];
  if (filters.sceneId) { clauses.push('s.id=?'); params.push(filters.sceneId); }
  if (filters.ownerId) { clauses.push('sh.owner_user_id=?'); params.push(filters.ownerId); }
  if (filters.status) { clauses.push('sh.status=?'); params.push(filters.status); }
  return queryAll<ShotRow & { scene_no: number; scene_title: string }>(
    `SELECT sh.id,sh.scene_id,sh.sort_order,sh.action,sh.shot_size,sh.camera_move,sh.dialogue_sound,
       sh.target_seconds,sh.owner_user_id,COALESCE(u.name,u.username) AS owner_name,sh.status,sh.revision,
       sh.created_at,sh.updated_at,s.scene_no,s.title AS scene_title,
       (SELECT COUNT(*) FROM drama_shot_comments c WHERE c.shot_id=sh.id) AS comment_count
     FROM drama_shots sh JOIN drama_scenes s ON s.id=sh.scene_id
     JOIN drama_episodes e ON e.id=s.episode_id LEFT JOIN users u ON u.id=sh.owner_user_id
     WHERE ${clauses.join(' AND ')} ORDER BY s.scene_no,sh.sort_order,sh.id`,
    params,
  );
}

router.get('/episodes/:episodeId/storyboard', authenticate, requirePermission('production:view'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  const sceneId = req.query.scene_id === undefined ? undefined : positiveId(req.query.scene_id);
  const requestedOwner = req.query.owner_user_id === undefined ? undefined : positiveId(req.query.owner_user_id);
  const mineOnly = req.query.mine === 'true' || req.query.mine === '1';
  const status = req.query.status === undefined || req.query.status === '' ? undefined : String(req.query.status);
  if (!episodeId || (req.query.scene_id !== undefined && !sceneId)
    || (req.query.owner_user_id !== undefined && !requestedOwner)
    || (status !== undefined && !shotStatuses.has(status))) {
    return sendCompatibleApiError(res, '分镜筛选参数无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const episode = await queryOne<{ id: number; episode_no: number; title: string; project_id: number; status: string; project_status: string }>(
      `SELECT e.id,e.episode_no,e.title,e.project_id,e.status,p.status AS project_status
       FROM drama_episodes e JOIN drama_projects p ON p.id=e.project_id
       WHERE e.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
      [episodeId, req.user!.id],
    );
    if (!episode) return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    const ownerId = mineOnly ? req.user!.id : requestedOwner;
    const allScenes = await queryAll<SceneRow>(
      `SELECT s.id,s.episode_id,s.scene_no,s.title,s.location,s.time_of_day,s.notes,s.layout_revision
       FROM drama_scenes s WHERE s.episode_id=?
       ORDER BY s.scene_no,s.id`,
      [episodeId],
    );
    const scenes = sceneId ? allScenes.filter((scene) => Number(scene.id) === sceneId) : allScenes;
    const shots = await scopedShots(episodeId, req.user!.id, { sceneId: sceneId ?? undefined, ownerId: ownerId ?? undefined, status });
    const grouped = scenes.map((scene) => ({
      ...scene,
      shots: shots.filter((shot) => Number(shot.scene_id) === Number(scene.id)),
    }));
    const sceneOptions = allScenes.map(({ id, scene_no, title }) => ({ id, scene_no, title }));
    return sendSuccess(res, { episode, scenes: grouped, scene_options: sceneOptions, total_shots: shots.length });
  } catch (error) {
    return sendSafeServerError(res, '读取分镜表失败', 'drama.storyboard.read', error);
  }
});

router.post('/episodes/:episodeId/scenes', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  const sceneNo = Number(req.body?.scene_no);
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const location = req.body?.location ?? '';
  const timeOfDay = req.body?.time_of_day ?? 'unspecified';
  const notes = req.body?.notes ?? '';
  if (!episodeId || !Number.isSafeInteger(sceneNo) || sceneNo < 1 || sceneNo > 999
    || !boundedText(title, 160, false) || !boundedText(location, 240)
    || typeof timeOfDay !== 'string' || !timeOfDayValues.has(timeOfDay) || !boundedText(notes, 4000)) {
    return sendCompatibleApiError(res, '场次信息格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const episode = await tx.queryOne<{ id: number; project_id: number; status: string; project_status: string }>(
        `SELECT e.id,e.project_id,e.status,p.status AS project_status FROM drama_episodes e
         JOIN drama_projects p ON p.id=e.project_id WHERE e.id=? AND EXISTS(
           SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?
         )`, [episodeId, req.user!.id],
      );
      if (!episode) return { kind: 'missing' as const };
      if (episode.status !== 'active' || episode.project_status !== 'active') return { kind: 'archived' as const };
      if (!await canManageProject(tx, Number(episode.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      const duplicate = await tx.queryOne<{ id: number }>('SELECT id FROM drama_scenes WHERE episode_id=? AND scene_no=?', [episodeId, sceneNo]);
      if (duplicate) return { kind: 'duplicate' as const };
      const id = await tx.executeInsert(
        `INSERT INTO drama_scenes(episode_id,scene_no,title,location,time_of_day,notes,created_by)
         VALUES(?,?,?,?,?,?,?)`, [episodeId, sceneNo, title, location, timeOfDay, notes, req.user!.id],
      );
      return { kind: 'ok' as const, scene: await tx.queryOne<SceneRow>(
        'SELECT id,episode_id,scene_no,title,location,time_of_day,notes,layout_revision FROM drama_scenes WHERE id=?', [id],
      ) };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的剧集不能修改分镜', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅制片负责人或导演可管理场次', 403, 'PERMISSION_DENIED');
    if (result.kind === 'duplicate') return sendCompatibleApiError(res, '该集已存在相同场次号', 409, 'CONFLICT');
    return sendSuccess(res, result.scene, '场次已创建', 201);
  } catch (error) {
    return sendSafeServerError(res, '创建场次失败', 'drama.storyboard.scene.create', error);
  }
});

router.post('/scenes/:sceneId/shots', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const sceneId = positiveId(req.params.sceneId);
  const expectedLayoutRevision = Number(req.body?.expected_layout_revision);
  const beforeShotId = req.body?.before_shot_id == null ? null : positiveId(req.body.before_shot_id);
  const action = req.body?.action ?? '';
  const shotSize = req.body?.shot_size ?? '';
  const cameraMove = req.body?.camera_move ?? '';
  const dialogueSound = req.body?.dialogue_sound ?? '';
  const targetSeconds = req.body?.target_seconds == null || req.body?.target_seconds === '' ? null : Number(req.body.target_seconds);
  const ownerUserId = req.body?.owner_user_id == null || req.body?.owner_user_id === '' ? null : positiveId(req.body.owner_user_id);
  if (!sceneId || !Number.isSafeInteger(expectedLayoutRevision) || expectedLayoutRevision < 1
    || (req.body?.before_shot_id != null && !beforeShotId)
    || !boundedText(action, 6000) || !boundedText(shotSize, 80) || !boundedText(cameraMove, 240)
    || !boundedText(dialogueSound, 4000) || (targetSeconds !== null && (!Number.isFinite(targetSeconds) || targetSeconds < 0 || targetSeconds > 3600))
    || (req.body?.owner_user_id != null && req.body?.owner_user_id !== '' && !ownerUserId)) {
    return sendCompatibleApiError(res, '镜头信息或排序版本格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const scene = await tx.queryOne<SceneRow & { project_id: number; project_status: string; episode_status: string }>(
        `SELECT s.id,s.episode_id,s.scene_no,s.title,s.location,s.time_of_day,s.notes,s.layout_revision,
           e.project_id,p.status AS project_status,e.status AS episode_status
         FROM drama_scenes s JOIN drama_episodes e ON e.id=s.episode_id JOIN drama_projects p ON p.id=e.project_id
         WHERE s.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
        [sceneId, req.user!.id],
      );
      if (!scene) return { kind: 'missing' as const };
      if (scene.project_status !== 'active' || scene.episode_status !== 'active') return { kind: 'archived' as const };
      if (!await canManageProject(tx, Number(scene.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      if (Number(scene.layout_revision) !== expectedLayoutRevision) return { kind: 'conflict' as const };
      if (beforeShotId) {
        const before = await tx.queryOne<{ id: number }>('SELECT id FROM drama_shots WHERE id=? AND scene_id=?', [beforeShotId, sceneId]);
        if (!before) return { kind: 'before_missing' as const };
      }
      if (ownerUserId) {
        const owner = await tx.queryOne<{ id: number }>(
          'SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? LIMIT 1', [scene.project_id, ownerUserId],
        );
        if (!owner) return { kind: 'owner_not_member' as const };
      }
      const existing = await tx.queryAll<{ id: number; sort_order: number }>(
        'SELECT id,sort_order FROM drama_shots WHERE scene_id=? ORDER BY sort_order,id', [sceneId],
      );
      const insertIndex = beforeShotId ? existing.findIndex((shot) => Number(shot.id) === beforeShotId) : existing.length;
      for (const shot of existing) await tx.execute('UPDATE drama_shots SET sort_order=? WHERE id=?', [-Number(shot.id), shot.id]);
      let displayOrder = 1;
      for (let index = 0; index <= existing.length; index += 1) {
        if (index === insertIndex) displayOrder += 1;
        if (index < existing.length) {
          await tx.execute('UPDATE drama_shots SET sort_order=? WHERE id=?', [displayOrder, existing[index]!.id]);
          displayOrder += 1;
        }
      }
      const finalOrder = insertIndex + 1;
      const nextLayoutRevision = expectedLayoutRevision + 1;
      const changedScene = await tx.execute(
        'UPDATE drama_scenes SET layout_revision=?,updated_at=? WHERE id=? AND layout_revision=?',
        [nextLayoutRevision, beijingNow(), sceneId, expectedLayoutRevision],
      );
      if (!changedScene) return { kind: 'conflict' as const };
      const now = beijingNow();
      const shotId = await tx.executeInsert(
        `INSERT INTO drama_shots(scene_id,sort_order,action,shot_size,camera_move,dialogue_sound,target_seconds,owner_user_id,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        [sceneId, finalOrder, action, shotSize, cameraMove, dialogueSound, targetSeconds, ownerUserId, req.user!.id, now, now],
      );
      const shot = await tx.queryOne<ShotRow>(
        `SELECT sh.id,sh.scene_id,sh.sort_order,sh.action,sh.shot_size,sh.camera_move,sh.dialogue_sound,sh.target_seconds,
           sh.owner_user_id,COALESCE(u.name,u.username) AS owner_name,sh.status,sh.revision,sh.created_at,sh.updated_at
         FROM drama_shots sh LEFT JOIN users u ON u.id=sh.owner_user_id WHERE sh.id=?`, [shotId],
      );
      return { kind: 'ok' as const, shot, layout_revision: nextLayoutRevision };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '场次不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的剧集不能新增镜头', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅制片负责人或导演可新增镜头', 403, 'PERMISSION_DENIED');
    if (result.kind === 'conflict') return sendCompatibleApiError(res, '分镜顺序已被他人更新，请刷新后重试。', 409, 'CONFLICT');
    if (result.kind === 'before_missing') return sendCompatibleApiError(res, '目标镜头已不在当前场次，请刷新后重试。', 409, 'CONFLICT');
    if (result.kind === 'owner_not_member') return sendCompatibleApiError(res, '镜头负责人必须先加入当前剧目', 409, 'CONFLICT');
    return sendSuccess(res, result, '镜头已添加', 201);
  } catch (error) {
    return sendSafeServerError(res, '新增镜头失败', 'drama.storyboard.shot.create', error);
  }
});

router.post('/scenes/:sceneId/shots/reorder', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const sceneId = positiveId(req.params.sceneId);
  const shotId = positiveId(req.body?.shot_id);
  const revision = Number(req.body?.expected_layout_revision);
  const direction = req.body?.direction;
  if (!sceneId || !shotId || !Number.isSafeInteger(revision) || revision < 1 || !['up', 'down'].includes(direction)) {
    return sendCompatibleApiError(res, '镜头排序参数无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const scene = await tx.queryOne<SceneRow & { project_id: number; project_status: string; episode_status: string }>(
        `SELECT s.id,s.episode_id,s.scene_no,s.title,s.location,s.time_of_day,s.notes,s.layout_revision,
           e.project_id,p.status AS project_status,e.status AS episode_status
         FROM drama_scenes s JOIN drama_episodes e ON e.id=s.episode_id JOIN drama_projects p ON p.id=e.project_id
         WHERE s.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
        [sceneId, req.user!.id],
      );
      if (!scene) return { kind: 'missing' as const };
      if (scene.project_status !== 'active' || scene.episode_status !== 'active') return { kind: 'archived' as const };
      if (!await canManageProject(tx, Number(scene.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      if (Number(scene.layout_revision) !== revision) return { kind: 'conflict' as const };
      const shots = await tx.queryAll<{ id: number; sort_order: number }>(
        'SELECT id,sort_order FROM drama_shots WHERE scene_id=? ORDER BY sort_order,id', [sceneId],
      );
      const index = shots.findIndex((shot) => Number(shot.id) === shotId);
      const neighbor = index < 0 ? undefined : shots[index + (direction === 'up' ? -1 : 1)];
      const shot = shots[index];
      if (!shot || !neighbor) return { kind: 'position' as const };
      const changed = await tx.execute(
        'UPDATE drama_scenes SET layout_revision=layout_revision+1,updated_at=? WHERE id=? AND layout_revision=?',
        [beijingNow(), sceneId, revision],
      );
      if (!changed) return { kind: 'conflict' as const };
      await tx.execute('UPDATE drama_shots SET sort_order=? WHERE id=?', [-Number(shot.id), shot.id]);
      await tx.execute('UPDATE drama_shots SET sort_order=? WHERE id=?', [shot.sort_order, neighbor.id]);
      await tx.execute('UPDATE drama_shots SET sort_order=? WHERE id=?', [neighbor.sort_order, shot.id]);
      return { kind: 'ok' as const, layout_revision: revision + 1 };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '场次不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的剧集不能调整镜头顺序', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅制片负责人或导演可调整镜头顺序', 403, 'PERMISSION_DENIED');
    if (result.kind === 'conflict') return sendCompatibleApiError(res, '分镜顺序已被他人更新，请刷新后重试。', 409, 'CONFLICT');
    if (result.kind === 'position') return sendCompatibleApiError(res, '镜头不存在或已位于场次边界', 409, 'CONFLICT');
    return sendSuccess(res, result, '镜头顺序已更新');
  } catch (error) {
    return sendSafeServerError(res, '调整镜头顺序失败', 'drama.storyboard.shots.reorder', error);
  }
});

router.patch('/shots/:shotId', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const shotId = positiveId(req.params.shotId);
  const expectedRevision = Number(req.body?.expected_revision);
  const hasOwner = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'owner_user_id');
  const ownerUserId = hasOwner ? (req.body.owner_user_id == null || req.body.owner_user_id === '' ? null : positiveId(req.body.owner_user_id)) : undefined;
  const fields = ['action','shot_size','camera_move','dialogue_sound','target_seconds','status'];
  const changedFields = fields.filter((field) => Object.prototype.hasOwnProperty.call(req.body ?? {}, field));
  if (!shotId || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || (hasOwner && ownerUserId === undefined)
    || changedFields.length === 0 && !hasOwner
    || ('action' in (req.body ?? {}) && !boundedText(req.body.action, 6000))
    || ('shot_size' in (req.body ?? {}) && !boundedText(req.body.shot_size, 80))
    || ('camera_move' in (req.body ?? {}) && !boundedText(req.body.camera_move, 240))
    || ('dialogue_sound' in (req.body ?? {}) && !boundedText(req.body.dialogue_sound, 4000))
    || ('target_seconds' in (req.body ?? {}) && req.body.target_seconds != null
      && (!Number.isFinite(Number(req.body.target_seconds)) || Number(req.body.target_seconds) < 0 || Number(req.body.target_seconds) > 3600))
    || ('status' in (req.body ?? {}) && (typeof req.body.status !== 'string' || !shotStatuses.has(req.body.status)))) {
    return sendCompatibleApiError(res, '镜头内容或版本号格式无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const shot = await shotForMember(shotId, req.user!.id, tx);
      if (!shot) return { kind: 'missing' as const };
      if (shot.project_status !== 'active' || shot.episode_status !== 'active') return { kind: 'archived' as const };
      const manager = await canManageProject(tx, Number(shot.project_id), req.user!.id);
      if (!manager && Number(shot.owner_user_id) !== Number(req.user!.id)) return { kind: 'forbidden' as const };
      if (Number(shot.revision) !== expectedRevision) return { kind: 'conflict' as const };
      if (hasOwner && !manager) return { kind: 'forbidden' as const };
      if (hasOwner && ownerUserId) {
        const owner = await tx.queryOne<{ id: number }>(
          'SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? LIMIT 1', [shot.project_id, ownerUserId],
        );
        if (!owner) return { kind: 'owner_not_member' as const };
      }
      const values: unknown[] = [];
      const updates: string[] = [];
      for (const field of changedFields) {
        const value = field === 'target_seconds' && req.body[field] != null ? Number(req.body[field]) : req.body[field];
        updates.push(`${field}=?`); values.push(value);
      }
      if (hasOwner) { updates.push('owner_user_id=?'); values.push(ownerUserId); }
      const now = beijingNow();
      updates.push('revision=revision+1','updated_at=?'); values.push(now, shotId, expectedRevision);
      const updated = await tx.execute(`UPDATE drama_shots SET ${updates.join(',')} WHERE id=? AND revision=?`, values);
      if (!updated) return { kind: 'conflict' as const };
      await tx.execute('UPDATE drama_scenes SET layout_revision=layout_revision+1,updated_at=? WHERE id=?', [now, shot.scene_id]);
      return { kind: 'ok' as const, shot: await shotForMember(shotId, req.user!.id, tx) };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '镜头不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的镜头不能修改', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '只能修改自己负责的镜头；负责人变更由制片负责人或导演操作', 403, 'PERMISSION_DENIED');
    if (result.kind === 'conflict') return sendCompatibleApiError(res, '镜头已被其他成员更新，请刷新后再提交。', 409, 'CONFLICT');
    if (result.kind === 'owner_not_member') return sendCompatibleApiError(res, '镜头负责人必须先加入当前剧目', 409, 'CONFLICT');
    return sendSuccess(res, result.shot, '镜头已更新');
  } catch (error) {
    return sendSafeServerError(res, '更新镜头失败', 'drama.storyboard.shot.update', error);
  }
});

router.post('/scenes/:sceneId/shots/batch-assign', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const sceneId = positiveId(req.params.sceneId);
  const expectedLayoutRevision = Number(req.body?.expected_layout_revision);
  const ownerUserId = req.body?.owner_user_id == null || req.body?.owner_user_id === '' ? null : positiveId(req.body.owner_user_id);
  const shotIds: Array<number | null> = Array.isArray(req.body?.shot_ids) ? (req.body.shot_ids as unknown[]).map(positiveId) : [];
  if (!sceneId || !Number.isSafeInteger(expectedLayoutRevision) || expectedLayoutRevision < 1
    || shotIds.length < 1 || shotIds.some((id) => !id) || new Set(shotIds).size !== shotIds.length
    || (req.body?.owner_user_id != null && req.body?.owner_user_id !== '' && !ownerUserId)) {
    return sendCompatibleApiError(res, '批量分派参数无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const result = await runInTransaction(async (tx) => {
      const scene = await tx.queryOne<SceneRow & { project_id: number; project_status: string; episode_status: string }>(
        `SELECT s.id,s.episode_id,s.scene_no,s.title,s.location,s.time_of_day,s.notes,s.layout_revision,
           e.project_id,p.status AS project_status,e.status AS episode_status FROM drama_scenes s
         JOIN drama_episodes e ON e.id=s.episode_id JOIN drama_projects p ON p.id=e.project_id
         WHERE s.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
        [sceneId, req.user!.id],
      );
      if (!scene) return { kind: 'missing' as const };
      if (scene.project_status !== 'active' || scene.episode_status !== 'active') return { kind: 'archived' as const };
      if (!await canManageProject(tx, Number(scene.project_id), req.user!.id)) return { kind: 'forbidden' as const };
      if (Number(scene.layout_revision) !== expectedLayoutRevision) return { kind: 'conflict' as const };
      if (ownerUserId) {
        const owner = await tx.queryOne<{ id: number }>(
          'SELECT id FROM drama_project_members WHERE project_id=? AND user_id=? LIMIT 1', [scene.project_id, ownerUserId],
        );
        if (!owner) return { kind: 'owner_not_member' as const };
      }
      const validShotIds = shotIds as number[];
      const placeholders = validShotIds.map(() => '?').join(',');
      const actual = await tx.queryAll<{ id: number }>(
        `SELECT id FROM drama_shots WHERE scene_id=? AND id IN (${placeholders})`, [sceneId, ...validShotIds],
      );
      if (actual.length !== validShotIds.length) return { kind: 'shot_scope' as const };
      const now = beijingNow();
      const updateArgs = [ownerUserId, now, ...validShotIds, sceneId];
      await tx.execute(
        `UPDATE drama_shots SET owner_user_id=?,revision=revision+1,updated_at=? WHERE id IN (${placeholders}) AND scene_id=?`, updateArgs,
      );
      const changedScene = await tx.execute(
        'UPDATE drama_scenes SET layout_revision=layout_revision+1,updated_at=? WHERE id=? AND layout_revision=?',
        [now, sceneId, expectedLayoutRevision],
      );
      if (!changedScene) return { kind: 'conflict' as const };
      return { kind: 'ok' as const, shot_ids: validShotIds };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '场次不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的分镜不能分派', 409, 'CONFLICT');
    if (result.kind === 'forbidden') return sendCompatibleApiError(res, '仅制片负责人或导演可批量分派镜头', 403, 'PERMISSION_DENIED');
    if (result.kind === 'conflict') return sendCompatibleApiError(res, '分镜顺序或分派已被更新，请刷新后重试。', 409, 'CONFLICT');
    if (result.kind === 'owner_not_member') return sendCompatibleApiError(res, '负责人必须先加入当前剧目', 409, 'CONFLICT');
    if (result.kind === 'shot_scope') return sendCompatibleApiError(res, '所选镜头不属于当前场次', 404, 'RESOURCE_NOT_FOUND');
    return sendSuccess(res, { scene_id: sceneId, shot_ids: result.shot_ids, owner_user_id: ownerUserId }, '镜头已批量分派');
  } catch (error) {
    return sendSafeServerError(res, '批量分派镜头失败', 'drama.storyboard.shots.assign', error);
  }
});

router.get('/shots/:shotId/comments', authenticate, requirePermission('production:view'), async (req, res) => {
  const shotId = positiveId(req.params.shotId);
  if (!shotId) return sendCompatibleApiError(res, '镜头编号无效', 400, 'VALIDATION_ERROR');
  try {
    const shot = await shotForMember(shotId, req.user!.id);
    if (!shot) return sendCompatibleApiError(res, '镜头不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    const comments = await queryAll<ShotCommentRow>(
      `SELECT c.id,c.shot_id,c.body,c.created_by,COALESCE(u.name,u.username) AS author_name,c.created_at
       FROM drama_shot_comments c LEFT JOIN users u ON u.id=c.created_by WHERE c.shot_id=? ORDER BY c.created_at,c.id`,
      [shotId],
    );
    return sendSuccess(res, comments);
  } catch (error) {
    return sendSafeServerError(res, '读取镜头批注失败', 'drama.storyboard.comments.read', error);
  }
});

router.post('/shots/:shotId/comments', authenticate, requireAllPermissions('production:view', 'production:update'), async (req, res) => {
  const shotId = positiveId(req.params.shotId);
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!shotId || !boundedText(body, 4000, false)) return sendCompatibleApiError(res, '批注内容无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const shot = await shotForMember(shotId, req.user!.id, tx);
      if (!shot) return { kind: 'missing' as const };
      if (shot.project_status !== 'active' || shot.episode_status !== 'active') return { kind: 'archived' as const };
      const id = await tx.executeInsert(
        'INSERT INTO drama_shot_comments(shot_id,body,created_by) VALUES(?,?,?)', [shotId, body, req.user!.id],
      );
      return { kind: 'ok' as const, comment: await tx.queryOne<ShotCommentRow>(
        `SELECT c.id,c.shot_id,c.body,c.created_by,COALESCE(u.name,u.username) AS author_name,c.created_at
         FROM drama_shot_comments c LEFT JOIN users u ON u.id=c.created_by WHERE c.id=?`, [id],
      ) };
    });
    if (result.kind === 'missing') return sendCompatibleApiError(res, '镜头不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    if (result.kind === 'archived') return sendCompatibleApiError(res, '已归档的镜头不能新增批注', 409, 'CONFLICT');
    return sendSuccess(res, result.comment, '批注已添加', 201);
  } catch (error) {
    return sendSafeServerError(res, '添加镜头批注失败', 'drama.storyboard.comments.create', error);
  }
});

router.get('/episodes/:episodeId/storyboard.csv', authenticate, requirePermission('production:view'), async (req, res) => {
  const episodeId = positiveId(req.params.episodeId);
  const sceneId = req.query.scene_id === undefined ? undefined : positiveId(req.query.scene_id);
  const requestedOwner = req.query.owner_user_id === undefined ? undefined : positiveId(req.query.owner_user_id);
  const ownerId = req.query.mine === 'true' || req.query.mine === '1' ? req.user!.id : requestedOwner;
  const status = req.query.status === undefined || req.query.status === '' ? undefined : String(req.query.status);
  if (!episodeId || (req.query.scene_id !== undefined && !sceneId)
    || (req.query.owner_user_id !== undefined && !requestedOwner)
    || (status !== undefined && !shotStatuses.has(status))) {
    return sendCompatibleApiError(res, '分镜导出筛选参数无效', 400, 'VALIDATION_ERROR');
  }
  try {
    const episode = await queryOne<{ id: number; episode_no: number; title: string }>(
      `SELECT e.id,e.episode_no,e.title FROM drama_episodes e WHERE e.id=?
       AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=e.project_id AND m.user_id=?)`,
      [episodeId, req.user!.id],
    );
    if (!episode) return sendCompatibleApiError(res, '剧集不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
    const shots = await scopedShots(episodeId, req.user!.id, { sceneId: sceneId ?? undefined, ownerId: ownerId ?? undefined, status });
    const header = ['集号','场次','镜号','画面动作','景别','运镜','台词或声音','目标时长（秒）','负责人','状态','镜头ID'];
    const rows = shots.map((shot) => [episode.episode_no, shot.scene_no, shot.sort_order, shot.action, shot.shot_size,
      shot.camera_move, shot.dialogue_sound, shot.target_seconds, shot.owner_name, shot.status, shot.id]);
    const totalSeconds = shots.reduce((total, shot) => total + (Number(shot.target_seconds) || 0), 0);
    rows.push(['总时长', '', '', '', '', '', '', totalSeconds, '', '', '']);
    const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
    const filename = `drama-episode-${episode.episode_no}-storyboard.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csv);
  } catch (error) {
    return sendSafeServerError(res, '导出分镜表失败', 'drama.storyboard.export', error);
  }
});

export default router;
