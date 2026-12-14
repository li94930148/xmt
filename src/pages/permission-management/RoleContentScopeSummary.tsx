import {
  getContentRecordScopeLabel,
  getPrimaryRoleContentAccessScope,
} from '@shared/content-access-scope';

type Props = {
  roleCode: string;
  className?: string;
};

export default function RoleContentScopeSummary({ roleCode, className = '' }: Props) {
  const scope = getPrimaryRoleContentAccessScope(roleCode);

  return (
    <div
      aria-label="内容记录范围"
      data-testid={`role-content-scope-${roleCode}`}
      className={`mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs ${className}`.trim()}
    >
      <span>查看：{getContentRecordScopeLabel(scope.view)}</span>
      <span>编辑：{getContentRecordScopeLabel(scope.edit)}</span>
    </div>
  );
}
