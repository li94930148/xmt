import { useCallback, useEffect, useRef, useState } from 'react';
import { requestWorkflowTemplateDetail } from '../../api/workflowTemplateDetails';
import { readApiResponse, unwrapApiResponse } from '../../api/response';
import type { WorkflowTemplateRefreshFailure } from '../../components/workflow/WorkflowTemplateRecoveryNotices';
import { emitClientLog, safeClientErrorClass } from '../../observability/client-logger';
import { useAuthStore } from '../../store';

export interface WorkflowTemplate {
  id: number;
  name: string;
  description: string;
  is_default: boolean;
  node_count: number;
  topic_count: number;
  creator_name: string;
  base_fingerprint?: string;
  nodes?: WorkflowNode[];
}

export type WorkflowTemplateDetail = WorkflowTemplate & { nodes: WorkflowNode[] };

export interface WorkflowNode {
  id?: number;
  name: string;
  node_order: number;
  status_from: string;
  status_to: string;
  approver_type: 'role' | 'user' | 'creator';
  approver_value: string;
  is_required: boolean;
}

export interface WorkflowShadowLog {
  id: number;
  topic_id?: number | null;
  node_id?: number | null;
  from_state?: string | null;
  to_state?: string | null;
  user_id?: number | null;
  action?: string | null;
  reason?: string | null;
  created_at: string;
}

export function isWorkflowTemplateDetail(value: unknown, templateId: number): value is WorkflowTemplateDetail {
  if (!value || typeof value !== 'object') return false;
  const detail = value as Record<string, unknown>;
  return detail.id === templateId
    && typeof detail.name === 'string'
    && typeof detail.base_fingerprint === 'string'
    && /^[0-9a-f]{64}$/i.test(detail.base_fingerprint)
    && Array.isArray(detail.nodes)
    && detail.nodes.every((node) => (
      Boolean(node)
      && typeof node === 'object'
      && typeof (node as Record<string, unknown>).name === 'string'
      && typeof (node as Record<string, unknown>).node_order === 'number'
      && typeof (node as Record<string, unknown>).status_from === 'string'
      && typeof (node as Record<string, unknown>).status_to === 'string'
      && ['role', 'user', 'creator'].includes(String((node as Record<string, unknown>).approver_type))
      && typeof (node as Record<string, unknown>).approver_value === 'string'
      && [true, false, 0, 1].includes((node as Record<string, unknown>).is_required as boolean | number)
    ));
}

interface UseWorkflowTemplateDataOptions {
  currentUserId: number | null;
  token: string | null;
}

export function useWorkflowTemplateData({ currentUserId, token }: UseWorkflowTemplateDataOptions) {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [templateListLoadFailed, setTemplateListLoadFailed] = useState(false);
  const [templateListRefreshing, setTemplateListRefreshing] = useState(false);
  const [confirmedTemplateRefreshFailure, setConfirmedTemplateRefreshFailure] = useState<WorkflowTemplateRefreshFailure>(null);
  const [shadowLogs, setShadowLogs] = useState<WorkflowShadowLog[]>([]);
  const templateListReadInFlight = useRef<Promise<boolean> | null>(null);
  const templateListRequestSequenceRef = useRef(0);
  const activeTemplateListActorRef = useRef<number | null>(currentUserId);
  const shadowLogsRequestSequenceRef = useRef(0);

  const fetchTemplates = useCallback((initialLoad = false): Promise<boolean> => {
    if (templateListReadInFlight.current) return templateListReadInFlight.current;

    const requestActorId = useAuthStore.getState().user?.id ?? null;
    const requestToken = useAuthStore.getState().token || '';
    const requestSequence = ++templateListRequestSequenceRef.current;

    if (initialLoad) setLoading(true);
    else setTemplateListRefreshing(true);

    const request = (async () => {
      try {
        const response = await fetch('/api/workflow-templates', {
          headers: { Authorization: `Bearer ${requestToken}` },
        });

        if (!response.ok) throw new Error('Workflow template list request failed');

        const payload: unknown = await response.json();
        const data = unwrapApiResponse<unknown>(payload, '审批流模板列表读取结果无效');
        if (!Array.isArray(data)) throw new Error('Workflow template list response was invalid');
        if (useAuthStore.getState().user?.id !== requestActorId
          || templateListRequestSequenceRef.current !== requestSequence) return false;

        setTemplates(data as WorkflowTemplate[]);
        setTemplateListLoadFailed(false);
        setConfirmedTemplateRefreshFailure(null);
        return true;
      } catch (error) {
        if (useAuthStore.getState().user?.id !== requestActorId
          || templateListRequestSequenceRef.current !== requestSequence) return false;
        emitClientLog({ event: 'workflow.templates_load_failed', level: 'error', fields: { errorClass: safeClientErrorClass(error) } });
        setTemplateListLoadFailed(true);
        return false;
      } finally {
        if (useAuthStore.getState().user?.id === requestActorId
          && templateListRequestSequenceRef.current === requestSequence) {
          setLoading(false);
          setTemplateListRefreshing(false);
        }
      }
    })();
    const trackedRequest = request.finally(() => {
      if (templateListReadInFlight.current === trackedRequest) {
        templateListReadInFlight.current = null;
      }
    });
    templateListReadInFlight.current = trackedRequest;
    return trackedRequest;
  }, []);

  const fetchTemplateDetail = useCallback(async (
    id: number,
    authToken = useAuthStore.getState().token || token || '',
    cache?: RequestCache,
  ): Promise<WorkflowTemplateDetail | null> => {
    const requestActorId = useAuthStore.getState().user?.id ?? null;
    try {
      const response = await requestWorkflowTemplateDetail(id, authToken, cache);

      if (!response.ok) throw new Error('Workflow template detail request failed');

      const payload: unknown = await response.json();
      const data = unwrapApiResponse<unknown>(payload, '审批流模板详情读取结果无效');
      if (!isWorkflowTemplateDetail(data, id)) throw new Error('Workflow template detail response was invalid');
      if (useAuthStore.getState().user?.id !== requestActorId) return null;
      return {
        ...data,
        nodes: data.nodes.map((node) => ({
          ...node,
          is_required: Boolean(node.is_required),
        })),
      };
    } catch (error) {
      if (useAuthStore.getState().user?.id === requestActorId) {
        emitClientLog({ event: 'workflow.template_detail_load_failed', level: 'error', fields: { errorClass: safeClientErrorClass(error) } });
      }
      return null;
    }
  }, [token]);

  const fetchShadowLogs = useCallback(async () => {
    const store = useAuthStore.getState();
    const requestActorId = store.user?.id ?? null;
    const requestToken = store.token || token || '';
    const requestSequence = ++shadowLogsRequestSequenceRef.current;
    try {
      const response = await fetch('/api/workflow/shadow-logs', {
        headers: { Authorization: `Bearer ${requestToken}` },
      });
      const data = await readApiResponse<unknown>(response, '工作流日志读取失败');
      if (!Array.isArray(data)) throw new Error('工作流日志读取结果无效');
      if (useAuthStore.getState().user?.id !== requestActorId
        || shadowLogsRequestSequenceRef.current !== requestSequence) return;
      setShadowLogs(data as WorkflowShadowLog[]);
    } catch (error) {
      if (useAuthStore.getState().user?.id === requestActorId
        && shadowLogsRequestSequenceRef.current === requestSequence) {
        emitClientLog({ event: 'workflow.shadow_logs_load_failed', level: 'error', fields: { errorClass: safeClientErrorClass(error) } });
      }
    }
  }, [token]);

  useEffect(() => {
    if (activeTemplateListActorRef.current !== currentUserId) {
      activeTemplateListActorRef.current = currentUserId;
      templateListRequestSequenceRef.current += 1;
      templateListReadInFlight.current = null;
      shadowLogsRequestSequenceRef.current += 1;
      setTemplates([]);
      setShadowLogs([]);
      setTemplateListLoadFailed(false);
      setTemplateListRefreshing(false);
      setConfirmedTemplateRefreshFailure(null);
      setLoading(true);
    }
    void fetchTemplates(true);
    void fetchShadowLogs();
  }, [currentUserId, fetchShadowLogs, fetchTemplates]);

  const isCurrentActorData = activeTemplateListActorRef.current === currentUserId;

  return {
    templates: isCurrentActorData ? templates : [],
    loading: !isCurrentActorData || loading,
    templateListLoadFailed: isCurrentActorData && templateListLoadFailed,
    templateListRefreshing: isCurrentActorData && templateListRefreshing,
    confirmedTemplateRefreshFailure: isCurrentActorData ? confirmedTemplateRefreshFailure : null,
    setConfirmedTemplateRefreshFailure,
    shadowLogs: isCurrentActorData ? shadowLogs : [],
    fetchTemplates,
    fetchTemplateDetail,
    removeTemplateFromList: (templateId: number) => {
      setTemplates((current) => current.filter((template) => template.id !== templateId));
    },
    templateListReadInFlight,
  };
}
