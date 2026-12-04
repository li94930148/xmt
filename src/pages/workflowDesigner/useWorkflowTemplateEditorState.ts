import { useCallback, useState } from 'react';
import type { WorkflowTemplateCreatePayload } from '../workflowTemplateCreateRecovery';
import type { WorkflowNode, WorkflowTemplate, WorkflowTemplateDetail } from './useWorkflowTemplateData';

export interface WorkflowTemplateEditorStateOptions {
  initialEditingTemplate: WorkflowTemplate | null;
  initialFormData: WorkflowTemplateCreatePayload;
}

export function emptyWorkflowTemplateFormData(): WorkflowTemplateCreatePayload {
  return { name: '', description: '', nodes: [] };
}

export function useWorkflowTemplateEditorState({
  initialEditingTemplate,
  initialFormData,
}: WorkflowTemplateEditorStateOptions) {
  const [editingTemplate, setEditingTemplate] = useState<WorkflowTemplate | null>(initialEditingTemplate);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formData, setFormData] = useState<WorkflowTemplateCreatePayload>(initialFormData);

  const startCreate = useCallback(() => {
    setShowCreateForm(true);
    setFormData(emptyWorkflowTemplateFormData());
  }, []);

  const selectTemplate = useCallback((detail: WorkflowTemplateDetail) => {
    setEditingTemplate(detail);
    setFormData({
      name: detail.name,
      description: detail.description || '',
      nodes: detail.nodes.map((node) => ({ ...node, is_required: Boolean(node.is_required) })),
    });
  }, []);

  const restoreUpdate = useCallback((template: WorkflowTemplate, payload: WorkflowTemplateCreatePayload) => {
    setEditingTemplate(template);
    setShowCreateForm(false);
    setFormData(payload);
  }, []);

  const restoreCreate = useCallback((payload: WorkflowTemplateCreatePayload | null, invalid: boolean) => {
    setEditingTemplate(null);
    setShowCreateForm(Boolean(payload) && !invalid);
    setFormData(payload ?? emptyWorkflowTemplateFormData());
  }, []);

  const resetAfterCreate = useCallback(() => {
    setShowCreateForm(false);
    setEditingTemplate(null);
    setFormData(emptyWorkflowTemplateFormData());
  }, []);

  const resetEditor = useCallback(() => {
    setShowCreateForm(false);
    setEditingTemplate(null);
  }, []);

  const setName = useCallback((name: string) => {
    setFormData((previous) => ({ ...previous, name }));
  }, []);

  const setDescription = useCallback((description: string) => {
    setFormData((previous) => ({ ...previous, description }));
  }, []);

  const addNode = useCallback(() => {
    setFormData((previous) => ({
      ...previous,
      nodes: [...previous.nodes, {
        name: '',
        node_order: previous.nodes.length + 1,
        status_from: 'pending',
        status_to: 'approved',
        approver_type: 'role',
        approver_value: 'director',
        is_required: true,
      }],
    }));
  }, []);

  const updateNode = useCallback((index: number, field: keyof WorkflowNode, value: unknown) => {
    setFormData((previous) => ({
      ...previous,
      nodes: previous.nodes.map((node, currentIndex) => (
        currentIndex === index ? { ...node, [field]: value } : node
      )),
    }));
  }, []);

  const removeNode = useCallback((index: number) => {
    setFormData((previous) => ({
      ...previous,
      nodes: previous.nodes.filter((_, currentIndex) => currentIndex !== index),
    }));
  }, []);

  return {
    editingTemplate,
    setEditingTemplate,
    showCreateForm,
    setShowCreateForm,
    formData,
    setFormData,
    startCreate,
    selectTemplate,
    restoreUpdate,
    restoreCreate,
    resetAfterCreate,
    resetEditor,
    setName,
    setDescription,
    addNode,
    updateNode,
    removeNode,
  };
}
