import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, X } from 'lucide-react';
import { getTopics, TopicApiError } from '../api/topics';
import type { Topic } from '../types';

export type TopicAssociationStage = 'production' | 'shooting' | 'publishing';

type SelectedTopic = Pick<Topic, 'id' | 'title'>;

interface TopicAssociationPickerProps {
  id: string;
  name: string;
  value: string;
  stage: TopicAssociationStage;
  selectedTopic?: SelectedTopic | null;
  disabled?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
  onTopicSelected: (topic: Topic) => void;
}

const PAGE_SIZE = 20;

function errorState(error: unknown): 'forbidden' | 'unavailable' {
  return error instanceof TopicApiError && error.status === 403 ? 'forbidden' : 'unavailable';
}

export default function TopicAssociationPicker({
  id,
  name,
  value,
  stage,
  selectedTopic,
  disabled = false,
  required = false,
  onChange,
  onTopicSelected,
}: TopicAssociationPickerProps) {
  const resultsId = useId();
  const requestIdRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [editingSearch, setEditingSearch] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [options, setOptions] = useState<Topic[]>([]);
  const [total, setTotal] = useState(0);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'forbidden' | 'unavailable'>('idle');
  const [chosen, setChosen] = useState<SelectedTopic | null>(selectedTopic ?? null);

  useEffect(() => {
    if (selectedTopic && Number(selectedTopic.id) === Number(value)) {
      setChosen(selectedTopic);
    } else if (!value) {
      setChosen(null);
    }
  }, [selectedTopic, value]);

  useEffect(() => {
    if (!open || disabled) return;
    const requestId = ++requestIdRef.current;
    setLoadState('loading');
    const timer = window.setTimeout(() => {
      void getTopics({
        association_stage: stage,
        search,
        page,
        limit: PAGE_SIZE,
      }).then((result) => {
        if (requestId !== requestIdRef.current) return;
        setOptions(result.data);
        setTotal(result.total);
        setPage(result.page);
        setLoadState('ready');
      }).catch((error: unknown) => {
        if (requestId !== requestIdRef.current) return;
        setOptions([]);
        setTotal(0);
        setLoadState(errorState(error));
      });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      requestIdRef.current += 1;
    };
  }, [disabled, open, page, retry, search, stage]);

  const selectedLabel = chosen && Number(chosen.id) === Number(value)
    ? chosen.title
    : selectedTopic && Number(selectedTopic.id) === Number(value)
      ? selectedTopic.title
      : value
        ? `选题 #${value}`
        : '';
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const beginSearch = () => {
    if (disabled) return;
    setOpen(true);
    setEditingSearch(true);
    setSearch('');
    setPage(1);
    setActiveIndex(0);
  };

  const selectTopic = (topic: Topic) => {
    setChosen({ id: Number(topic.id), title: topic.title });
    onTopicSelected(topic);
    onChange(String(topic.id));
    setOpen(false);
    setEditingSearch(false);
    setSearch('');
    setPage(1);
    setActiveIndex(0);
  };

  const closeSearch = () => {
    setOpen(false);
    setEditingSearch(false);
    setSearch('');
    setPage(1);
    setActiveIndex(0);
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-studio-text-secondary">
        关联选题 {required ? <span aria-hidden="true">*</span> : null}
      </label>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            id={id}
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={resultsId}
            aria-activedescendant={open && options[activeIndex] ? `${resultsId}-option-${options[activeIndex].id}` : undefined}
            aria-required={required}
            aria-haspopup="listbox"
            autoComplete="off"
            disabled={disabled}
            value={editingSearch ? search : selectedLabel}
            placeholder={selectedLabel || '搜索可关联选题'}
            onFocus={beginSearch}
            onChange={(event) => {
              setEditingSearch(true);
              setOpen(true);
              setSearch(event.target.value);
              setPage(1);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                event.preventDefault();
                closeSearch();
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (!open) beginSearch();
                else setActiveIndex((current) => Math.min(Math.max(0, options.length - 1), current + 1));
              } else if (event.key === 'ArrowUp' && open) {
                event.preventDefault();
                setActiveIndex((current) => Math.max(0, current - 1));
              } else if (event.key === 'Enter' && open && options[activeIndex]) {
                event.preventDefault();
                selectTopic(options[activeIndex]);
              }
            }}
            className="xmt-field w-full pr-10"
          />
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-studio-text-muted" />
        </div>
        {value && !disabled ? (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setChosen(null);
              setOpen(false);
              setEditingSearch(false);
              setSearch('');
            }}
            className="xmt-btn-secondary min-h-10 shrink-0 px-3"
            aria-label="清除关联选题"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <input type="hidden" name={name} value={value} />
      {editingSearch && selectedLabel ? <p className="text-xs text-studio-text-muted">当前已选：{selectedLabel}</p> : null}

      {open ? (
        <section className="rounded-xl border border-studio-border-soft bg-studio-surface-soft p-3 shadow-card" aria-label="可关联选题搜索结果">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs text-studio-text-muted">按标题或描述搜索；结果已按当前环节和可见范围筛选。</p>
            <button type="button" onClick={closeSearch} className="xmt-btn-secondary min-h-9 px-3 text-xs">收起</button>
          </div>
          <div id={resultsId} role="listbox" aria-label="可关联选题" aria-busy={loadState === 'loading'} className="max-h-56 space-y-1 overflow-y-auto">
            {loadState === 'loading' ? (
              <p role="status" className="flex items-center gap-2 py-4 text-sm text-studio-text-muted">
                <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />正在读取选题目录…
              </p>
            ) : null}
            {loadState === 'ready' && options.length === 0 ? (
              <p role="status" className="py-4 text-sm text-studio-text-muted">没有符合当前环节、可见范围和搜索条件的选题。</p>
            ) : null}
            {loadState === 'forbidden' ? (
              <div role="alert" className="py-3 text-sm text-studio-danger-contrast">
                当前账号无权读取可关联选题目录，请联系管理员检查选题查看权限。
                <button type="button" onClick={() => setRetry((current) => current + 1)} className="xmt-btn-secondary mt-2 min-h-9 px-3">重新读取</button>
              </div>
            ) : null}
            {loadState === 'unavailable' ? (
              <div role="alert" className="py-3 text-sm text-studio-danger-contrast">
                选题目录暂时无法读取，本次不会提交关联。请稍后重试。
                <button type="button" onClick={() => setRetry((current) => current + 1)} className="xmt-btn-secondary mt-2 min-h-9 px-3">
                  <RefreshCw aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />重新读取
                </button>
              </div>
            ) : null}
            {loadState === 'ready' ? options.map((topic) => (
              <button
                type="button"
                role="option"
                aria-selected={Number(topic.id) === Number(value)}
                id={`${resultsId}-option-${topic.id}`}
                key={topic.id}
                onClick={() => selectTopic(topic)}
                onMouseMove={() => setActiveIndex(options.findIndex((option) => Number(option.id) === Number(topic.id)))}
                className={`flex min-h-10 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-studio-text-primary hover:bg-studio-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-primary ${options[activeIndex]?.id === topic.id ? 'bg-studio-surface-elevated' : ''}`}
              >
                <span className="truncate">{topic.title}</span>
                <span className="ml-3 shrink-0 text-xs text-studio-text-muted">{topic.status}</span>
              </button>
            )) : null}
          </div>
          {loadState === 'ready' && total > PAGE_SIZE ? (
            <div className="mt-2 flex items-center justify-between border-t border-studio-border-soft pt-2 text-xs text-studio-text-muted">
              <span>共 {total} 条 · 第 {page} / {pageCount} 页</span>
              <div className="flex gap-1">
                <button type="button" className="xmt-btn-secondary min-h-9 px-2" disabled={page <= 1} aria-label="上一页选题" onClick={() => setPage((current) => Math.max(1, current - 1))}>
                  <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                </button>
                <button type="button" className="xmt-btn-secondary min-h-9 px-2" disabled={page >= pageCount} aria-label="下一页选题" onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
