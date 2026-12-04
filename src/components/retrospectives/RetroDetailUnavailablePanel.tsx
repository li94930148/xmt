import { ActionButton, GlassPanel } from '../studio';
import RetroDetailReadErrorNotice from './RetroDetailReadErrorNotice';

type Props = {
  message: string | null;
  loading: boolean;
  working: boolean;
  onReload: () => void;
  onReturn: () => void;
};

export default function RetroDetailUnavailablePanel({ message, loading, working, onReload, onReturn }: Props) {
  return (
    <GlassPanel className="p-8 text-center">
      {message ? (
        <RetroDetailReadErrorNotice
          message={message}
          hasExistingDetail={false}
          loading={loading}
          working={working}
          onReload={onReload}
          onReturn={onReturn}
        />
      ) : (
        <>
          <p className="text-studio-text-primary">复盘不存在或当前账号不可访问。</p>
          <ActionButton className="mt-4" onClick={onReturn}>返回列表</ActionButton>
        </>
      )}
    </GlassPanel>
  );
}
