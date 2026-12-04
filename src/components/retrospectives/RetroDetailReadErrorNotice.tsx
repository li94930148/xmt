import { ActionButton } from '../studio';

type Props = {
  message: string;
  hasExistingDetail: boolean;
  loading: boolean;
  working: boolean;
  onReload: () => void;
  onReturn: () => void;
};

export default function RetroDetailReadErrorNotice({
  message,
  hasExistingDetail,
  loading,
  working,
  onReload,
  onReturn,
}: Props) {
  if (!hasExistingDetail) {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-studio-text-primary">复盘详情暂不可用：{message}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <ActionButton variant="primary" onClick={onReload}>重新加载详情</ActionButton>
          <ActionButton onClick={onReturn}>返回复盘列表</ActionButton>
        </div>
      </div>
    );
  }

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-panel border border-studio-border-soft bg-studio-surface-soft p-4 text-sm text-studio-text-primary sm:flex-row sm:items-center sm:justify-between">
      <p>详情刷新失败，仍显示最近一次成功读取的内容：{message}</p>
      <ActionButton variant="ghost" onClick={onReload} disabled={loading || working}>重新加载详情</ActionButton>
    </div>
  );
}
