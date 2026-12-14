export function getTopicAssociationPermissionMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as { status?: unknown; message?: unknown };
  if (record.status !== 403 || typeof record.message !== 'string' || !record.message.includes('无权限操作该选题')) return null;
  return '当前账号无权在此选题下创建该环节记录。记录没有创建；请返回选择器更换选题，或联系管理员检查权限。';
}
