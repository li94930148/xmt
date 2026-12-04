import { ArrowLeft, Download, FileText, RefreshCw } from 'lucide-react';
import { ActionButton, PageHeader } from '../studio';

type ExportType = 'markdown' | 'html';

type Props = {
  title: string;
  loading: boolean;
  working: boolean;
  exporting: boolean;
  onReturnToList: () => void;
  onExport: (type: ExportType) => void;
  onRefresh: () => void;
};

export default function RetroDetailHeader({
  title,
  loading,
  working,
  exporting,
  onReturnToList,
  onExport,
  onRefresh,
}: Props) {
  return (
    <PageHeader
      title={title}
      description="结论 + 快照 + 行动项的复盘闭环页。"
      actions={(
        <div className="flex flex-wrap gap-3">
          <ActionButton variant="ghost" onClick={onReturnToList} disabled={working}><ArrowLeft className="h-4 w-4" />返回列表</ActionButton>
          <ActionButton onClick={() => onExport('markdown')} disabled={exporting}>
            <Download className="h-4 w-4" />
            导出 Markdown
          </ActionButton>
          <ActionButton onClick={() => onExport('html')} disabled={exporting}>
            <FileText className="h-4 w-4" />
            打印页
          </ActionButton>
          <ActionButton onClick={onRefresh} disabled={loading || working}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </ActionButton>
        </div>
      )}
    />
  );
}
