import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { getEventStream } from '../collaboration/protocol/eventStream';
import { sendSafeServerError, sendSuccess } from '../utils/response';
import {
  analyzeContentEvolution,
  detectContentStability,
} from '../../src/content/intelligence/contentEvolutionAnalyzer';
import {
  analyzeUserImpact,
  detectStructuralEditors,
} from '../../src/content/intelligence/collaborationImpactAnalyzer';
import { calculateQualityTrend } from '../../src/content/intelligence/contentQualityTrend';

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

router.get('/evolution/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    const sources = timelineSources(docId);
    return sendSuccess(res, {
      docId,
      evolution: analyzeContentEvolution(docId, sources),
      stability: detectContentStability(docId, sources),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取内容演化分析失败', 'content_intelligence.evolution', error);
  }
});

router.get('/impact/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    const sources = timelineSources(docId);
    return sendSuccess(res, {
      docId,
      users: analyzeUserImpact(docId, sources),
      structuralEditors: detectStructuralEditors(docId, sources),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取协作影响分析失败', 'content_intelligence.impact', error);
  }
});

router.get('/quality/:docId', authenticate, requirePermission('analytics:view'), (req, res) => {
  const docId = decodeURIComponent(req.params.docId);
  try {
    return sendSuccess(res, {
      docId,
      quality: calculateQualityTrend(docId, timelineSources(docId)),
    });
  } catch (error) {
    return sendSafeServerError(res, '获取内容质量趋势失败', 'content_intelligence.quality', error);
  }
});

export default router;
