import { lazy, Suspense } from 'react';

const ConfirmModal = lazy(() => import('../common/ConfirmModal'));

export type RetroDetailConfirmationKind = 'replace-snapshot' | 'publish' | 'archive' | 'use-saved-summary' | 'leave';

type Props = {
  kind: RetroDetailConfirmationKind | null;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

const confirmationCopy: Record<RetroDetailConfirmationKind, {
  title: string;
  description: string;
  confirmText: string;
  cancelText: string;
  variant: 'default' | 'warning';
}> = {
  leave: {
    title: '存在未保存的复盘结论',
    description: '离开后本页未保存的结论可能无法恢复。请先复制保留需要的文字，再确认放弃修改并离开。',
    confirmText: '放弃修改并离开',
    cancelText: '继续编辑',
    variant: 'warning',
  },
  'replace-snapshot': {
    title: '替换指标快照？',
    description: '刷新会替换当前复盘的旧指标快照。',
    confirmText: '替换快照',
    cancelText: '取消',
    variant: 'default',
  },
  publish: {
    title: '发布复盘？',
    description: '发布后基础信息和指标快照将进入只读状态。',
    confirmText: '发布复盘',
    cancelText: '取消',
    variant: 'default',
  },
  archive: {
    title: '归档复盘？',
    description: '归档后复盘进入只读状态，不能再新增行动项。',
    confirmText: '归档复盘',
    cancelText: '取消',
    variant: 'warning',
  },
  'use-saved-summary': {
    title: '使用已保存结论？',
    description: '这会替换本页尚未保存的结论修改。请先复制保留需要的文字。',
    confirmText: '使用已保存结论',
    cancelText: '取消',
    variant: 'default',
  },
};

export default function RetroDetailConfirmationDialog({ kind, loading, onCancel, onConfirm }: Props) {
  if (!kind) return null;
  const copy = confirmationCopy[kind];
  return (
    <Suspense fallback={null}>
      <ConfirmModal
        open
        title={copy.title}
        description={copy.description}
        confirmText={copy.confirmText}
        cancelText={copy.cancelText}
        variant={copy.variant}
        loading={loading}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </Suspense>
  );
}
