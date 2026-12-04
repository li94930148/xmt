import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  RetroActionCreateRecoveryNotice,
  RetroSnapshotRecoveryNotice,
  RetroTransitionRecoveryNotice,
} from '../../src/components/retrospectives/RetrospectiveDetailRecoveryNotices';

describe('retrospective detail recovery notices', () => {
  it('keeps transition retry explicit after a read confirms the original status', () => {
    const onRetry = vi.fn();
    const markup = renderToStaticMarkup(createElement(RetroTransitionRecoveryNotice, {
      recovery: {
        marker: null,
        operation: 'publish',
        retroId: 17,
        originalStatus: 'draft',
        state: 'unchanged',
      },
      currentRetroId: 17,
      busy: false,
      onRereadStorage: vi.fn(),
      onRetry,
      onVerify: vi.fn(),
    }));

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('只读回读确认仍为草稿');
    expect(markup).toContain('重新确认发布');
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('does not show transition recovery for a different retrospective', () => {
    const markup = renderToStaticMarkup(createElement(RetroTransitionRecoveryNotice, {
      recovery: {
        marker: null,
        operation: 'archive',
        retroId: 17,
        state: 'unknown',
      },
      currentRetroId: 18,
      busy: false,
      onRereadStorage: vi.fn(),
      onRetry: vi.fn(),
      onVerify: vi.fn(),
    }));

    expect(markup).toBe('');
  });

  it('offers only same-request retry when action creation was not found', () => {
    const markup = renderToStaticMarkup(createElement(RetroActionCreateRecoveryNotice, {
      state: 'not_found',
      pending: true,
      busy: false,
      onRetry: vi.fn(),
      onVerify: vi.fn(),
      onRefresh: vi.fn(),
    }));

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('使用原请求编号重试');
    expect(markup).not.toContain('只读刷新行动项');
  });

  it('keeps snapshot recovery announcement live and makes verification opt-in', () => {
    const markup = renderToStaticMarkup(createElement(RetroSnapshotRecoveryNotice, {
      state: 'unknown',
      message: '快照生成结果暂未确认。',
      canVerify: true,
      onVerify: vi.fn(),
    }));

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain('快照生成结果暂未确认。');
    expect(markup).toContain('只读核实快照状态');
  });
});
