import { useCallback, useRef, useState } from 'react';
import { exportRetrospective as requestRetroExport } from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';

type ExportType = 'markdown' | 'html';
type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };
type ExportState = { scopeKey: string; generation: number; exporting: boolean };
type ActiveExport = { scopeKey: string; generation: number; requestToken: object };

type Props = {
  actorId: number;
  retroId: number;
  addNotification: (notification: Notification) => void;
};

function downloadTextFile(filename: string, content: string, contentType: string) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    try {
      anchor.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    }
  }
}

function openHtmlForPrinting(content: string, contentType: string, addNotification: Props['addNotification']) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const printWindow = window.open(url, '_blank');
  if (!printWindow) {
    URL.revokeObjectURL(url);
    addNotification({ title: '未能打开打印页', message: '浏览器阻止了新窗口。请允许此站点打开弹出窗口后重试。', type: 'warning' });
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  try {
    printWindow.opener = null;
  } catch {
    // The blob URL is still revoked on schedule if the browser protects this window property.
  }
  addNotification({ title: '复盘导出已生成', message: '已请求打开 HTML 打印页。', type: 'success' });
}

export function useRetroExportWorkflow({ actorId, retroId, addNotification }: Props) {
  const scopeKey = `${actorId}:${retroId}`;
  const activeExportRef = useRef<ActiveExport | null>(null);
  const scopeRef = useRef({ scopeKey, generation: 0 });
  if (scopeRef.current.scopeKey !== scopeKey) {
    scopeRef.current = { scopeKey, generation: scopeRef.current.generation + 1 };
    activeExportRef.current = null;
  }
  const generation = scopeRef.current.generation;
  const [exportState, setExportState] = useState<ExportState>({ scopeKey, generation, exporting: false });
  const exporting = exportState.scopeKey === scopeKey
    && exportState.generation === generation
    && exportState.exporting;

  const isCurrentScope = useCallback((requestActorId: number, requestRetroId: number, requestGeneration: number) => (
    scopeRef.current.scopeKey === `${requestActorId}:${requestRetroId}`
    && scopeRef.current.generation === requestGeneration
    && Number(useAuthStore.getState().user?.id || 0) === requestActorId
  ), []);

  const setScopedExporting = useCallback((requestScopeKey: string, requestGeneration: number, next: boolean) => {
    if (scopeRef.current.scopeKey !== requestScopeKey || scopeRef.current.generation !== requestGeneration) return;
    setExportState({ scopeKey: requestScopeKey, generation: requestGeneration, exporting: next });
  }, []);

  const handleExport = useCallback(async (type: ExportType) => {
    if (!Number.isSafeInteger(actorId) || actorId <= 0 || !Number.isSafeInteger(retroId) || retroId <= 0) return;
    if (activeExportRef.current?.scopeKey === scopeKey && activeExportRef.current.generation === generation) return;

    const requestGeneration = generation;
    const requestToken = {};
    activeExportRef.current = { scopeKey, generation: requestGeneration, requestToken };
    setScopedExporting(scopeKey, requestGeneration, true);
    try {
      const result = await requestRetroExport(retroId, type);
      if (!isCurrentScope(actorId, retroId, requestGeneration)
        || activeExportRef.current?.requestToken !== requestToken) return;
      if (type === 'html') {
        openHtmlForPrinting(result.content, result.contentType, addNotification);
      } else {
        downloadTextFile(result.filename, result.content, result.contentType);
        addNotification({ title: '复盘导出已生成', message: '已请求下载 Markdown 文件。浏览器可能需要确认保存位置。', type: 'success' });
      }
    } catch (error) {
      if (isCurrentScope(actorId, retroId, requestGeneration)
        && activeExportRef.current?.requestToken === requestToken) {
        addNotification({ title: '导出复盘失败', message: toFriendlyRetroError(error), type: 'error' });
      }
    } finally {
      if (activeExportRef.current?.requestToken === requestToken) {
        activeExportRef.current = null;
        setScopedExporting(scopeKey, requestGeneration, false);
      }
    }
  }, [actorId, addNotification, generation, isCurrentScope, retroId, scopeKey, setScopedExporting]);

  return { exporting, handleExport };
}
