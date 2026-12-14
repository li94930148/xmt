export type ContentRecordScope = 'all' | 'related';

export type ContentAccessScope = {
  view: ContentRecordScope;
  edit: ContentRecordScope;
};

const GLOBAL_EDIT_ROLES = new Set([
  'admin',
  'editor',
  'copywriter',
  'post_production',
  'camera',
]);

const GLOBAL_VIEW_ROLES = new Set([
  ...GLOBAL_EDIT_ROLES,
  'director',
  'member',
]);

/** Describes the current content scope of a user's primary role. */
export function getPrimaryRoleContentAccessScope(roleCode: unknown): ContentAccessScope {
  const normalizedRole = typeof roleCode === 'string' ? roleCode : '';

  return {
    view: GLOBAL_VIEW_ROLES.has(normalizedRole) ? 'all' : 'related',
    edit: GLOBAL_EDIT_ROLES.has(normalizedRole) ? 'all' : 'related',
  };
}

export function isGlobalContentEditRole(roleCode: unknown): boolean {
  return typeof roleCode === 'string' && GLOBAL_EDIT_ROLES.has(roleCode);
}

export function getContentRecordScopeLabel(scope: ContentRecordScope): string {
  return scope === 'all' ? '所有内容记录' : '本人创建、负责人或参与的记录';
}
