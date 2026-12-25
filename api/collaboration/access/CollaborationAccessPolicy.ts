import { canEditProduction, canViewProduction, getTopicScopeByProductionId, getTopicScopeByShootingId } from '../../utils/access.js';
import type { User } from '../../types/index.js';
import { queryOne } from '../../database/utils.js';

export type CollaborationDocument = { kind: 'production' | 'shooting'; id: number; roomId: string; version?: string };

export function parseCollaborationRoom(roomId: unknown): CollaborationDocument | null {
  const match = typeof roomId === 'string' ? /^(production|shooting):(\d+)(?:@(v\d+\.\d+))?$/.exec(roomId) : null;
  if (!match) return null;
  if (match[1] !== 'production' && match[3]) return null;
  const id = Number(match[2]);
  return Number.isSafeInteger(id) && id > 0 ? { kind: match[1] as CollaborationDocument['kind'], id, roomId: String(roomId), ...(match[3] ? { version: match[3] } : {}) } : null;
}

export class CollaborationAccessPolicy {
  // Socket identities can outlive a role change. Read current grants for each
  // production authorization, including delivery to already joined sockets.
  private async currentProductionAccess(user: User) {
    const current = await queryOne<{ role: User['role']; can_view: number; can_edit: number }>(`
      SELECT u.role,
        EXISTS(SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
          JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = u.id AND p.code = 'production:view') AS can_view,
        EXISTS(SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
          JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = u.id AND p.code = 'production:update') AS can_edit
      FROM users u WHERE u.id = ? AND u.enabled = 1
    `, [user.id]);
    return current && { user: { ...user, role: current.role }, canView: Boolean(current.can_view), canEdit: Boolean(current.can_edit) };
  }

  private async scope(roomId: unknown) {
    const document = parseCollaborationRoom(roomId);
    if (!document) return null;
    const scope = document.kind === 'production' ? await getTopicScopeByProductionId(document.id) : await getTopicScopeByShootingId(document.id);
    if (document.version) {
      const current = await queryOne<{ version: string }>('SELECT version FROM production WHERE id = ?', [document.id]);
      if (current?.version !== document.version) return null;
    }
    return scope ? { document, scope } : null;
  }

  private hasViewScope(user: User, scope: { creator_id: number | null; assignee_id: number | null; participant_id?: number | null }) {
    return user.role === 'admin' || user.role === 'director' || Number(scope.creator_id) === user.id || Number(scope.assignee_id) === user.id || Number(scope.participant_id) === user.id;
  }

  private hasEditScope(user: User, scope: { creator_id: number | null; assignee_id: number | null }) {
    return user.role === 'admin' || user.role === 'director' || Number(scope.creator_id) === user.id || Number(scope.assignee_id) === user.id;
  }

  async canViewDocument(user: User | undefined, roomId: unknown): Promise<boolean> {
    if (!user || user.enabled === false) return false;
    const resolved = await this.scope(roomId);
    if (resolved?.document.kind === 'production') {
      const access = await this.currentProductionAccess(user);
      return Boolean(access?.canView && canViewProduction(access.user, resolved.scope));
    }
    return Boolean(resolved && this.hasViewScope(user, resolved.scope));
  }

  async canEditDocument(user: User | undefined, roomId: unknown): Promise<boolean> {
    if (!user || user.enabled === false) return false;
    const resolved = await this.scope(roomId);
    if (!resolved) return false;
    if (resolved.document.kind === 'production') {
      const access = await this.currentProductionAccess(user);
      return Boolean(access?.canView && access.canEdit && canEditProduction(access.user, resolved.scope));
    }
    return this.hasEditScope(user, resolved.scope);
  }

  async canManageDocument(user: User | undefined, roomId: unknown): Promise<boolean> {
    if (!user || user.enabled === false) return false;
    const resolved = await this.scope(roomId);
    if (!resolved) return false;
    if (resolved.document.kind === 'production') {
      const access = await this.currentProductionAccess(user);
      return Boolean(access?.canView && (access.user.role === 'admin' || access.user.role === 'director')
        && canViewProduction(access.user, resolved.scope));
    }
    return user.role === 'admin' || user.role === 'director';
  }
}

export const collaborationAccessPolicy = new CollaborationAccessPolicy();
