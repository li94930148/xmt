import ContentEditor from '../../components/ContentEditor';
import { sanitizeHtml } from '../../utils/sanitizeHtml';

export default function ProductionSourceSnapshotEditor({ content, version }: { content: string; version: string }) {
  return (
    <ContentEditor
      value={sanitizeHtml(content)}
      readOnly
      mode="readonly"
      collaborationEnabled={false}
      ariaLabel={`创作来源版本 ${version} 正文`}
      minHeight={420}
      toolbarVariant="basic"
    />
  );
}
