import type { Retrospective, RetrospectivePermissions } from '../../api/retrospectives';
import { RetroPermissionStatePanel } from './RetroDetailOverviewPanels';
import RetroPublishPanel from './RetroPublishPanel';

type Props = {
  retrospective: Retrospective;
  permissions: RetrospectivePermissions;
  loading: boolean;
  onPublish: () => void;
  onArchive: () => void;
};

export default function RetroDetailStatusPanels({ retrospective, permissions, loading, onPublish, onArchive }: Props) {
  return (
    <div className="min-w-0 space-y-5">
      <RetroPublishPanel
        retrospective={retrospective}
        permissions={permissions}
        loading={loading}
        onPublish={onPublish}
        onArchive={onArchive}
      />
      <RetroPermissionStatePanel permissions={permissions} />
    </div>
  );
}
