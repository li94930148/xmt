import { createAsyncRouter } from '../../middleware/async-router';
import { authenticate } from '../../middleware/auth';
import { noStoreResponse } from '../../middleware/no-store';
import { requireAllPermissions, requirePermission } from '../../middleware/permissions';
import { beijingNow, queryAll, queryOne, runInTransaction, type TransactionContext } from '../../database/utils';
import { resourceScopeArgs, resourceScopePredicate } from '../../services/resourceCenter';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess } from '../../utils/response';

const router = createAsyncRouter();
router.use(noStoreResponse);

const referenceKinds = {
  character: new Set(['portrait', 'three_view', 'costume']),
  scene: new Set(['angle']),
  prop: new Set(['reference', 'three_view']),
};
type AssetKind = keyof typeof referenceKinds;
type Reference = { kind: string; url: string; caption: string };
type Query = Pick<TransactionContext, 'queryOne'>;

function idOf(value: unknown) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function textOf(value: unknown, max: number, required = false): string | null {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) return null;
  return value.trim();
}
function urlOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function referencesOf(value: unknown, kind: AssetKind): Reference[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 20) return null;
  const result: Reference[] = [];
  for (const item of value) {
    const url = urlOf(item?.url);
    const caption = textOf(item?.caption ?? '', 240);
    if (!url || caption === null || !referenceKinds[kind].has(item?.kind)) return null;
    result.push({ kind: item.kind, url, caption });
  }
  return result;
}
async function projectAccess(db: Query, projectId: number, userId: number) {
  return db.queryOne<{ status: string; can_direct: number; can_art: number; can_deliver: number }>(
    `SELECT p.status,
       (p.created_by=? OR EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director'))) AS can_direct,
       (p.created_by=? OR EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director','art'))) AS can_art,
       (p.created_by=? OR EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=? AND m.project_role IN ('producer','director','art','post'))) AS can_deliver
     FROM drama_projects p WHERE p.id=? AND EXISTS(SELECT 1 FROM drama_project_members m WHERE m.project_id=p.id AND m.user_id=?)`,
    [userId,userId,userId,userId,userId,userId,projectId,userId],
  );
}
async function shotProject(db: Query, shotId: number) {
  return db.queryOne<{ project_id: number; scene_id: number; revision: number; episode_status: string }>(
    `SELECT e.project_id,sh.scene_id,sh.revision,e.status AS episode_status FROM drama_shots sh
     JOIN drama_scenes s ON s.id=sh.scene_id JOIN drama_episodes e ON e.id=s.episode_id WHERE sh.id=?`, [shotId],
  );
}
function fail(res: Parameters<typeof sendCompatibleApiError>[0], kind: string) {
  if (kind === 'missing') return sendCompatibleApiError(res, '记录不存在或当前账号不是项目成员', 404, 'RESOURCE_NOT_FOUND');
  if (kind === 'forbidden') return sendCompatibleApiError(res, '当前项目角色无权执行此操作', 403, 'PERMISSION_DENIED');
  return sendCompatibleApiError(res, '记录已变化、已归档或版本名称已存在，请刷新后核对。', 409, 'CONFLICT');
}
const directQuery = { queryOne };

router.get('/projects/:projectId/assets', authenticate, requirePermission('production:view'), async (req, res) => {
  const projectId = idOf(req.params.projectId);
  if (!projectId) return sendCompatibleApiError(res, '剧目编号无效', 400, 'VALIDATION_ERROR');
  try {
    const access = await projectAccess(directQuery, projectId, req.user!.id);
    if (!access) return fail(res, 'missing');
    const rows = await queryAll<{ references_json: string }>(
      'SELECT * FROM drama_asset_versions WHERE project_id=? ORDER BY resource_title,id DESC', [projectId],
    );
    return sendSuccess(res, rows.map(({ references_json, ...row }) => ({ ...row, references: JSON.parse(references_json) })));
  } catch (error) { return sendSafeServerError(res, '读取剧目资料版本失败', 'drama.assets.list', error); }
});

router.post('/projects/:projectId/assets', authenticate, requireAllPermissions('production:view','production:update','resource:view'), async (req, res) => {
  const projectId = idOf(req.params.projectId);
  const resourceId = idOf(req.body?.resource_id);
  const kind = req.body?.kind as AssetKind;
  const version = textOf(req.body?.version_label, 80, true);
  const references = kind && Object.prototype.hasOwnProperty.call(referenceKinds, kind) ? referencesOf(req.body?.references, kind) : null;
  if (!projectId || !resourceId || !version || !references) return sendCompatibleApiError(res, '资料版本或参考链接格式无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const access = await projectAccess(tx, projectId, req.user!.id);
      if (!access) return { kind: 'missing' } as const;
      if (!access.can_art) return { kind: 'forbidden' } as const;
      if (access.status !== 'active') return { kind: 'conflict' } as const;
      const manage = await tx.queryOne(`SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id
        JOIN permissions p ON p.id=rp.permission_id WHERE ur.user_id=? AND p.code='resource:manage' LIMIT 1`, [req.user!.id]);
      const resource = await tx.queryOne<{ id: number; title: string; visibility: string; owner_id: number; created_by: number; uploader_id: number }>(
        `SELECT r.id,COALESCE(NULLIF(r.title,''),r.name) AS title,r.visibility,r.owner_id,r.created_by,r.uploader_id
         FROM resources r WHERE r.id=? AND COALESCE(r.status,'published')='published' AND r.deleted_at IS NULL
         AND ${resourceScopePredicate('r')}`, [resourceId,...resourceScopeArgs(req.user!.id, Boolean(manage))],
      );
      // Linking shares the snapshot with the project. Private or project-scoped
      // resources can only be shared by their owner or a resource manager.
      if (!resource || !resource.title || (!['team','company'].includes(resource.visibility) && !manage
        && ![resource.owner_id,resource.created_by,resource.uploader_id].some((id) => Number(id) === req.user!.id))) return { kind: 'forbidden' } as const;
      const existing = await tx.queryOne<{ kind: string; version_label: string }>(
        'SELECT kind,version_label FROM drama_asset_versions WHERE project_id=? AND resource_id=? ORDER BY id LIMIT 1', [projectId,resourceId],
      );
      const duplicate = await tx.queryOne('SELECT id FROM drama_asset_versions WHERE project_id=? AND resource_id=? AND version_label=?', [projectId,resourceId,version]);
      if (duplicate || (existing && existing.kind !== kind)) return { kind: 'conflict' } as const;
      const id = await tx.executeInsert(`INSERT INTO drama_asset_versions
        (project_id,resource_id,resource_title,kind,version_label,references_json,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)`,
        [projectId,resourceId,resource.title,kind,version,JSON.stringify(references),req.user!.id,beijingNow()]);
      return { kind: 'ok', id } as const;
    });
    return result.kind === 'ok' ? sendSuccess(res, { id: result.id }, '资料版本已保存') : fail(res, result.kind);
  } catch (error) { return sendSafeServerError(res, '保存资料版本失败', 'drama.assets.create', error); }
});

router.get('/shots/:shotId/deliveries', authenticate, requirePermission('production:view'), async (req, res) => {
  const shotId = idOf(req.params.shotId);
  if (!shotId) return sendCompatibleApiError(res, '镜头编号无效', 400, 'VALIDATION_ERROR');
  try {
    const shot = await shotProject(directQuery, shotId);
    if (!shot || !await projectAccess(directQuery, Number(shot.project_id), req.user!.id)) return fail(res, 'missing');
    const assets = await queryAll<{ references_json: string }>(`SELECT a.* FROM drama_asset_versions a
      JOIN drama_shot_asset_versions l ON l.asset_version_id=a.id WHERE l.shot_id=? ORDER BY a.resource_title,a.id`, [shotId]);
    const deliveries = await queryAll<Record<string, unknown> & { asset_snapshot_json: string }>(`SELECT d.*,u.name AS submitter_name,r.decision,r.notes AS review_notes,
      r.reviewed_by,r.reviewed_at,reviewer.name AS reviewer_name,
      CASE WHEN r.decision='accepted' AND r.id=(SELECT MAX(r2.id) FROM drama_delivery_reviews r2
        JOIN drama_shot_deliveries d2 ON d2.id=r2.delivery_id WHERE d2.shot_id=d.shot_id AND r2.decision='accepted')
        THEN 1 ELSE 0 END AS is_adopted
      FROM drama_shot_deliveries d LEFT JOIN users u ON u.id=d.submitted_by
      LEFT JOIN drama_delivery_reviews r ON r.delivery_id=d.id LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by
      WHERE d.shot_id=? ORDER BY d.id DESC`, [shotId]);
    const historicalAssets = await queryAll<Record<string, unknown> & { id: number; references_json: string }>(
      `SELECT DISTINCT a.* FROM drama_shot_deliveries d JOIN json_each(d.asset_snapshot_json) j
       JOIN drama_asset_versions a ON a.id=j.value WHERE d.shot_id=? AND a.project_id=?`, [shotId,shot.project_id]);
    const byId = new Map(historicalAssets.map(({ references_json, ...row }) =>
      [row.id, { ...row, references: JSON.parse(references_json) }]));
    return sendSuccess(res, { project_id: shot.project_id, revision: shot.revision,
      assets: assets.map(({ references_json, ...row }) => ({ ...row, references: JSON.parse(references_json) })),
      deliveries: deliveries.map(({ asset_snapshot_json, ...row }) => ({ ...row,
        asset_versions: (JSON.parse(asset_snapshot_json) as number[]).map((id) => byId.get(id)).filter(Boolean) })) });
  } catch (error) { return sendSafeServerError(res, '读取镜头资料与交付失败', 'drama.deliveries.read', error); }
});

router.put('/shots/:shotId/assets', authenticate, requireAllPermissions('production:view','production:update'), async (req, res) => {
  const shotId = idOf(req.params.shotId);
  const revision = idOf(req.body?.expected_revision);
  const raw = req.body?.asset_version_ids;
  const ids = Array.isArray(raw) ? raw.map(idOf) : null;
  if (!shotId || !revision || !ids || ids.length > 50 || ids.some((id) => !id) || new Set(ids).size !== ids.length)
    return sendCompatibleApiError(res, '资料版本或镜头修订号无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const shot = await shotProject(tx, shotId);
      const access = shot && await projectAccess(tx, Number(shot.project_id), req.user!.id);
      if (!shot || !access) return 'missing';
      if (!access.can_art) return 'forbidden';
      if (access.status !== 'active' || shot.episode_status !== 'active' || Number(shot.revision) !== revision) return 'conflict';
      for (const id of ids) {
        if (!await tx.queryOne('SELECT id FROM drama_asset_versions WHERE id=? AND project_id=?', [id,shot.project_id])) return 'conflict';
      }
      await tx.execute('DELETE FROM drama_shot_asset_versions WHERE shot_id=?', [shotId]);
      for (const id of ids) await tx.execute('INSERT INTO drama_shot_asset_versions(shot_id,asset_version_id) VALUES(?,?)', [shotId,id]);
      await tx.execute('UPDATE drama_shots SET revision=revision+1,updated_at=? WHERE id=?', [beijingNow(),shotId]);
      await tx.execute('UPDATE drama_scenes SET layout_revision=layout_revision+1,updated_at=? WHERE id=?', [beijingNow(),shot.scene_id]);
      return 'ok';
    });
    return result === 'ok' ? sendSuccess(res, { revision: revision + 1 }, '镜头资料引用已保存') : fail(res, result);
  } catch (error) { return sendSafeServerError(res, '保存镜头资料引用失败', 'drama.assets.link', error); }
});

router.post('/shots/:shotId/deliveries', authenticate, requireAllPermissions('production:view','production:update'), async (req, res) => {
  const shotId = idOf(req.params.shotId);
  const version = textOf(req.body?.version_label, 80, true);
  const url = urlOf(req.body?.external_url);
  const notes = textOf(req.body?.notes ?? '', 4000);
  if (!shotId || !version || !url || notes === null) return sendCompatibleApiError(res, '交付版本、链接或备注无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const shot = await shotProject(tx, shotId);
      const access = shot && await projectAccess(tx, Number(shot.project_id), req.user!.id);
      if (!shot || !access) return { kind: 'missing' } as const;
      if (!access.can_deliver) return { kind: 'forbidden' } as const;
      if (access.status !== 'active' || shot.episode_status !== 'active'
        || await tx.queryOne('SELECT id FROM drama_shot_deliveries WHERE shot_id=? AND version_label=?', [shotId,version])) return { kind: 'conflict' } as const;
      const linked = await tx.queryAll<{ asset_version_id: number }>(
        'SELECT asset_version_id FROM drama_shot_asset_versions WHERE shot_id=? ORDER BY asset_version_id', [shotId]);
      const id = await tx.executeInsert(`INSERT INTO drama_shot_deliveries(shot_id,version_label,external_url,asset_snapshot_json,notes,submitted_by,submitted_at)
        VALUES(?,?,?,?,?,?,?)`, [shotId,version,url,JSON.stringify(linked.map((a) => a.asset_version_id)),notes,req.user!.id,beijingNow()]);
      return { kind: 'ok', id } as const;
    });
    return result.kind === 'ok' ? sendSuccess(res, { id: result.id }, '交付版本已提交') : fail(res, result.kind);
  } catch (error) { return sendSafeServerError(res, '提交镜头交付失败', 'drama.deliveries.create', error); }
});

router.post('/deliveries/:deliveryId/review', authenticate, requireAllPermissions('production:view','production:update'), async (req, res) => {
  const deliveryId = idOf(req.params.deliveryId);
  const decision = req.body?.decision;
  const notes = textOf(req.body?.notes ?? '', 4000);
  if (!deliveryId || !['accepted','rejected'].includes(decision) || notes === null)
    return sendCompatibleApiError(res, '审核结果或备注无效', 400, 'VALIDATION_ERROR');
  try {
    const result = await runInTransaction(async (tx) => {
      const delivery = await tx.queryOne<{ shot_id: number }>('SELECT shot_id FROM drama_shot_deliveries WHERE id=?', [deliveryId]);
      const shot = delivery && await shotProject(tx, Number(delivery.shot_id));
      const access = shot && await projectAccess(tx, Number(shot.project_id), req.user!.id);
      if (!shot || !access) return 'missing';
      if (!access.can_direct) return 'forbidden';
      if (access.status !== 'active' || shot.episode_status !== 'active'
        || await tx.queryOne('SELECT id FROM drama_delivery_reviews WHERE delivery_id=?', [deliveryId])) return 'conflict';
      await tx.executeInsert(`INSERT INTO drama_delivery_reviews(delivery_id,decision,notes,reviewed_by,reviewed_at)
        VALUES(?,?,?,?,?)`, [deliveryId,decision,notes,req.user!.id,beijingNow()]);
      return 'ok';
    });
    return result === 'ok' ? sendSuccess(res, { decision }, '审核结果已保存') : fail(res, result);
  } catch (error) { return sendSafeServerError(res, '保存交付审核失败', 'drama.deliveries.review', error); }
});

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
router.get('/episodes/:episodeId/deliveries.csv', authenticate, requirePermission('production:view'), async (req, res) => {
  const episodeId = idOf(req.params.episodeId);
  if (!episodeId) return sendCompatibleApiError(res, '剧集编号无效', 400, 'VALIDATION_ERROR');
  try {
    const episode = await queryOne<{ project_id: number }>('SELECT project_id FROM drama_episodes WHERE id=?', [episodeId]);
    if (!episode || !await projectAccess(directQuery, Number(episode.project_id), req.user!.id)) return fail(res, 'missing');
    const rows = await queryAll<Record<string, unknown>>(`SELECT s.scene_no,sh.sort_order,sh.id AS shot_id,d.version_label,
      d.external_url,d.notes,r.reviewed_at FROM drama_scenes s JOIN drama_shots sh ON sh.scene_id=s.id
      JOIN drama_shot_deliveries d ON d.shot_id=sh.id JOIN drama_delivery_reviews r ON r.delivery_id=d.id
      WHERE s.episode_id=? AND r.decision='accepted' AND r.id=(
        SELECT MAX(r2.id) FROM drama_delivery_reviews r2 JOIN drama_shot_deliveries d2 ON d2.id=r2.delivery_id
        WHERE d2.shot_id=sh.id AND r2.decision='accepted') ORDER BY s.scene_no,sh.sort_order,sh.id`, [episodeId]);
    const columns = ['scene_no','sort_order','shot_id','version_label','external_url','notes','reviewed_at'];
    const csv = '\uFEFF' + [['场次','镜号','镜头ID','采用版本','交付链接','提交备注','采用时间'].map(csvCell).join(','),
      ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))].join('\r\n') + '\r\n';
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="drama-episode-${episodeId}-deliveries.csv"`);
    return res.send(csv);
  } catch (error) { return sendSafeServerError(res, '导出采用版本失败', 'drama.deliveries.export', error); }
});

export default router;
