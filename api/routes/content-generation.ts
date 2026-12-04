import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { getEventStream } from '../collaboration/protocol/eventStream';
import {
  generateStructureSuggestion,
  generateSummary,
  generateTitle,
} from '../../src/content/generation/contentGenerationEngine';
import {
  detectWeakSections,
  suggestImprovements,
} from '../../src/content/generation/contentSuggestionEngine';
import { sendSafeServerError, sendSuccess } from '../utils/response';

const router = createAsyncRouter();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function timelineSources(docId: string) {
  return {
    yjsEvents: getEventStream(docId),
  };
}

router.get('/summary/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      summary: generateSummary(docId, timelineSources(docId)),
    });
  } catch (error) {
    return sendSafeServerError(res, '生成内容摘要失败', 'content_generation.summary', error);
  }
});

router.get('/title/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      title: generateTitle(docId, timelineSources(docId)),
    });
  } catch (error) {
    return sendSafeServerError(res, '生成内容标题失败', 'content_generation.title', error);
  }
});

router.get('/structure/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      structure: generateStructureSuggestion(docId, timelineSources(docId)),
    });
  } catch (error) {
    return sendSafeServerError(res, '生成内容结构建议失败', 'content_generation.structure', error);
  }
});

router.get('/suggestions/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    const sources = timelineSources(docId);
    return sendSuccess(res, {
      docId,
      suggestions: suggestImprovements(docId, sources),
      weakSections: detectWeakSections(docId, sources),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取内容优化建议失败', 'content_generation.suggestions', error);
  }
});

export default router;
