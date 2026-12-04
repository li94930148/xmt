import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useAppStore, useAuthStore } from '../store';
import { ErrorState, LoadingState } from '../components/common';
import {
  getAchievements, getMyAchievements, getAchievementProgress,
  getAchievementStats, getLeaderboard, getRecentAchievements,
  checkAchievements, seedAchievements
} from '../api';
import { AchievementApiError, type Achievement, type AchievementStats, type AchievementProgress, type LeaderboardEntry, type RecentAchievement } from '../api/achievements';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { usePermission } from '../hooks/usePermission';
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_RARITIES, ACHIEVEMENT_LEVELS } from '../constants';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { RefreshCw, Sparkles, TrendingUp, Zap } from 'lucide-react';
import { AchievementReadViews, AchievementSummaryCards } from './achievements/AchievementReadViews';

type TabKey = 'all' | 'earned' | 'locked';
type ViewMode = 'grid' | 'leaderboard' | 'feed';
type SeedRecovery = {
  actorId: number;
  kind: 'unknown' | 'not_found';
  message: string;
};

const transientSeedStatuses = new Set([408, 425, 429]);

function isDefinitiveSeedRejection(error: unknown): error is AchievementApiError {
  return error instanceof AchievementApiError
    && error.status >= 400
    && error.status < 500
    && !transientSeedStatuses.has(error.status);
}

export default function Achievements() {
  const [allAchievements, setAllAchievements] = useState<Achievement[]>([]);
  const [myAchievements, setMyAchievements] = useState<Achievement[]>([]);
  const [progress, setProgress] = useState<Record<number, AchievementProgress>>({});
  const [stats, setStats] = useState<AchievementStats | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [recentAchievements, setRecentAchievements] = useState<RecentAchievement[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [checking, setChecking] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedRecovery, setSeedRecovery] = useState<SeedRecovery | null>(null);
  const [seedVerificationBusy, setSeedVerificationBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [rarityFilter, setRarityFilter] = useState('all');
  const appStore = useAppStore();
  const styles = useThemeStyles();
  const { hasPermission } = usePermission();
  const canManageAchievements = hasPermission('system:achievement');
  const seedMutationLockRef = useRef(false);
  const seedVerificationLockRef = useRef(false);

  const fetchData = useCallback(async ({ background = false }: { background?: boolean } = {}) => {
    if (background) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setLoadError(false);
    }
    setRefreshError(false);
    try {
      const [allRes, myRes, progressRes, statsRes, leaderboardRes, recentRes] = await Promise.all([
        getAchievements(),
        getMyAchievements(),
        getAchievementProgress(),
        getAchievementStats(),
        getLeaderboard(),
        getRecentAchievements(10),
      ]);
      setAllAchievements(Array.isArray(allRes) ? allRes : []);
      setMyAchievements(Array.isArray(myRes) ? myRes : []);
      setProgress(progressRes || {});
      setStats(statsRes);
      setLeaderboard(Array.isArray(leaderboardRes) ? leaderboardRes : []);
      setRecentAchievements(Array.isArray(recentRes) ? recentRes : []);
      setLoadError(false);
    } catch {
      if (background) setRefreshError(true);
      else setLoadError(true);
    } finally {
      if (background) setRefreshing(false);
      else setLoading(false);
    }
  }, []);

  useEffect(() => { void fetchData(); }, [fetchData]);

  // 已获得的 ID 集合
  const earnedIds = useMemo(() => new Set(myAchievements.filter(a => a.earned).map(a => a.id)), [myAchievements]);

  // 根据 tab 和筛选条件过滤
  const filteredAchievements = useMemo(() => {
    let list = allAchievements;
    if (activeTab === 'earned') list = list.filter(a => earnedIds.has(a.id));
    if (activeTab === 'locked') list = list.filter(a => !earnedIds.has(a.id));
    if (categoryFilter !== 'all') list = list.filter(a => a.category === categoryFilter);
    if (rarityFilter !== 'all') list = list.filter(a => a.rarity === rarityFilter);
    return list;
  }, [allAchievements, activeTab, categoryFilter, rarityFilter, earnedIds]);

  // 当前用户等级
  const currentLevel = useMemo(() => {
    const points = stats?.totalPoints || 0;
    const level = [...ACHIEVEMENT_LEVELS].reverse().find(l => points >= l.minPoints);
    return level || ACHIEVEMENT_LEVELS[0];
  }, [stats]);

  // 下一级所需积分
  const nextLevel = useMemo(() => {
    const points = stats?.totalPoints || 0;
    return ACHIEVEMENT_LEVELS.find(l => l.minPoints > points);
  }, [stats]);

  const handleCheck = async () => {
    setChecking(true);
    try {
      const result = await checkAchievements();
      if (result.newAchievements && result.newAchievements.length > 0) {
        appStore.addNotification({
          title: '🎉 新成就解锁！',
          message: `恭喜获得 ${result.newAchievements.map(a => a.name).join('、')}`,
          type: 'success',
        });
      } else {
        appStore.addNotification({ title: '检查完成', message: '暂无新成就解锁', type: 'info' });
      }
      void fetchData({ background: true });
    } catch (error) {
      appStore.addNotification({
        title: '检查失败',
        message: getUserFacingErrorMessage(error, '检查新成就暂时失败，请稍后重试。'),
        type: 'error',
      });
    } finally {
      setChecking(false);
    }
  };

  async function verifySeedRecovery(recovery: SeedRecovery) {
    if (seedVerificationLockRef.current) return;
    if (Number(useAuthStore.getState().user?.id) !== recovery.actorId) {
      setSeedRecovery({
        ...recovery,
        kind: 'unknown',
        message: '登录账号已变化；请切回发起初始化的账号后再只读核实。',
      });
      return;
    }

    seedVerificationLockRef.current = true;
    setSeedVerificationBusy(true);
    setSeedRecovery({
      ...recovery,
      kind: 'unknown',
      message: '正在只读核实预设成就初始化结果；核实期间不会再次提交。',
    });
    try {
      const definitions = await getAchievements(undefined, undefined, { cache: 'no-store' });
      if (!Array.isArray(definitions)) throw new Error('成就列表格式异常');
      if (Number(useAuthStore.getState().user?.id) !== recovery.actorId) {
        setSeedRecovery({
          ...recovery,
          kind: 'unknown',
          message: '登录账号已变化；请切回发起初始化的账号后再只读核实。',
        });
        return;
      }

      if (definitions.length > 0) {
        setAllAchievements(definitions);
        setSeedRecovery(null);
        appStore.addNotification({
          title: '初始化结果已核实',
          message: '只读核实确认服务器当前已有预设成就内容，页面已同步；未重复提交。',
          type: 'success',
        });
        return;
      }

      setSeedRecovery({
        actorId: recovery.actorId,
        kind: 'not_found',
        message: '只读核实确认服务器当前成就列表为空；确认后可显式重试初始化。',
      });
    } catch {
      setSeedRecovery({
        actorId: recovery.actorId,
        kind: 'unknown',
        message: '暂时无法核实预设成就初始化结果；写入已锁定，请只读重新核实。',
      });
    } finally {
      seedVerificationLockRef.current = false;
      setSeedVerificationBusy(false);
    }
  }

  const handleSeed = async () => {
    if (seedMutationLockRef.current || (seedRecovery && seedRecovery.kind !== 'not_found')) return;
    const actorId = Number(useAuthStore.getState().user?.id);
    if (!Number.isSafeInteger(actorId) || actorId <= 0) {
      appStore.addNotification({ title: '初始化失败', message: '登录状态尚未确认，请重新登录后重试。', type: 'error' });
      return;
    }

    seedMutationLockRef.current = true;
    setSeeding(true);
    setSeedRecovery(null);
    try {
      const result = await seedAchievements();
      appStore.addNotification({ title: '初始化完成', message: result.message, type: 'success' });
      await fetchData({ background: true });
    } catch (error) {
      if (!isDefinitiveSeedRejection(error)) {
        const recovery: SeedRecovery = {
          actorId,
          kind: 'unknown',
          message: '预设成就初始化结果尚未确认，正在只读核实；核实前不会再次提交。',
        };
        setSeedRecovery(recovery);
        await verifySeedRecovery(recovery);
        return;
      }
      appStore.addNotification({
        title: '初始化失败',
        message: getUserFacingErrorMessage(error, '启用预设成就暂时失败，请稍后重试。'),
        type: 'error',
      });
    } finally {
      seedMutationLockRef.current = false;
      setSeeding(false);
    }
  };

  const earnedCount = myAchievements.filter(a => a.earned).length;
  const totalCount = allAchievements.length;

  if (loading) {
    return <LoadingState type="inline" text="正在加载成就数据…" className="flex h-64 w-full justify-center" />;
  }

  if (loadError) {
    return (
      <ErrorState
        title="成就数据加载失败"
        description="暂时无法获取完整成就信息，请检查网络后重试。"
        actionText="重试加载"
        onRetry={() => void fetchData()}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* 头部 */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <PageHeading className={styles.pageTitle}>成就系统</PageHeading>
          <p className={`${styles.subtitle} mt-1`}>完成任务解锁成就，展示你的工作成果</p>
        </div>
        <div className="flex items-center gap-2">
          {canManageAchievements && allAchievements.length === 0 && !seedRecovery && (
            <button
              onClick={handleSeed}
              disabled={seeding}
              className={`flex items-center gap-2 px-4 py-2.5 ${styles.buttonSecondary} rounded-xl transition-all duration-200 disabled:opacity-50`}
            >
              {seeding ? (
                <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              <span className="font-medium text-sm">启用预设成就</span>
            </button>
          )}
          {allAchievements.length > 0 && (
            <button
              onClick={handleCheck}
              disabled={checking || refreshing}
              className={`flex items-center gap-2 px-5 py-2.5 ${styles.buttonPrimary} rounded-xl transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50`}
            >
              {checking || refreshing ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              <span className="font-medium text-sm">{checking ? '正在检查…' : refreshing ? '正在刷新…' : '检查新成就'}</span>
            </button>
          )}
        </div>
      </div>

      {seedRecovery ? (
        <div
          data-testid="achievement-seed-recovery"
          role={seedRecovery.kind === 'unknown' ? 'alert' : 'status'}
          className={`flex flex-col gap-3 rounded-xl border p-4 ${styles.border} ${styles.card}`}
        >
          <p className={styles.textSecondary}>{seedRecovery.message}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void verifySeedRecovery(seedRecovery)}
              disabled={seedVerificationBusy || seeding}
              className={`px-4 py-2 ${styles.buttonSecondary} rounded-xl disabled:opacity-50`}
            >
              {seedVerificationBusy ? '正在只读核实…' : '只读重新核实'}
            </button>
            {seedRecovery.kind === 'not_found' ? (
              <button
                type="button"
                onClick={() => void handleSeed()}
                disabled={seeding || seedVerificationBusy}
                className={`px-4 py-2 ${styles.buttonPrimary} rounded-xl disabled:opacity-50`}
              >
                {seeding ? '正在初始化…' : '明确重试初始化'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {refreshError ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/25 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <span>成就检查或初始化已确认，但页面数据刷新失败；当前已确认结果仍保留。请只重试读取，不会重新提交写入。</span>
          <button
            type="button"
            onClick={() => void fetchData({ background: true })}
            disabled={refreshing}
            className={`shrink-0 px-4 py-2 ${styles.buttonSecondary} rounded-xl disabled:opacity-50`}
          >
            {refreshing ? '正在重新读取…' : '只重新读取成就数据'}
          </button>
        </div>
      ) : null}

      <AchievementSummaryCards
        stats={stats}
        currentLevel={currentLevel}
        nextLevel={nextLevel}
        earnedCount={earnedCount}
        totalCount={totalCount}
      />

      {/* 视图切换 + 筛选 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Tab 切换 */}
        <div role="group" aria-label="按成就状态筛选" className={`flex items-center gap-1 p-1 rounded-xl ${styles.bgTertiary}`}>
          {[
            { key: 'all', label: '全部', count: totalCount },
            { key: 'earned', label: '已获得', count: earnedCount },
            { key: 'locked', label: '未解锁', count: totalCount - earnedCount },
          ].map(tab => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key as TabKey)}
              aria-pressed={activeTab === tab.key}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                activeTab === tab.key
                  ? `${styles.bgCard} ${styles.textPrimary} shadow-sm`
                  : `${styles.textSecondary} hover:${styles.textPrimary}`
              }`}
            >
              {tab.label} <span data-testid="achievement-filter-count" className="ml-1 text-xs text-studio-text-secondary">({tab.count})</span>
            </button>
          ))}
        </div>

        {/* 筛选 & 视图 */}
        <div className="flex items-center gap-2">
          <select
            id="achievement-category-filter"
            name="achievementCategory"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="按成就类别筛选"
            className={`px-3 py-2 text-sm rounded-lg ${styles.input}`}
          >
            <option value="all">全部分类</option>
            {ACHIEVEMENT_CATEGORIES.map(c => (
              <option key={c.value} value={c.value}>{c.icon} {c.label}</option>
            ))}
          </select>
          <select
            id="achievement-rarity-filter"
            name="achievementRarity"
            value={rarityFilter}
            onChange={(e) => setRarityFilter(e.target.value)}
            aria-label="按成就稀有度筛选"
            className={`px-3 py-2 text-sm rounded-lg ${styles.input}`}
          >
            <option value="all">全部稀有度</option>
            {ACHIEVEMENT_RARITIES.map(r => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
          <div role="group" aria-label="成就视图" className={`flex items-center gap-1 p-1 rounded-lg ${styles.bgTertiary}`}>
            <button
              onClick={() => setViewMode('grid')}
              className={`min-h-10 min-w-10 p-2 rounded-md transition-colors ${viewMode === 'grid' ? `${styles.bgCard} ${styles.textPrimary}` : styles.textMuted}`}
              aria-label="卡片视图"
              aria-pressed={viewMode === 'grid'}
              title="卡片视图"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" /></svg>
            </button>
            <button
              onClick={() => setViewMode('leaderboard')}
              className={`min-h-10 min-w-10 p-2 rounded-md transition-colors ${viewMode === 'leaderboard' ? `${styles.bgCard} ${styles.textPrimary}` : styles.textMuted}`}
              aria-label="排行榜"
              aria-pressed={viewMode === 'leaderboard'}
              title="排行榜"
            >
              <TrendingUp className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('feed')}
              className={`min-h-10 min-w-10 p-2 rounded-md transition-colors ${viewMode === 'feed' ? `${styles.bgCard} ${styles.textPrimary}` : styles.textMuted}`}
              aria-label="动态"
              aria-pressed={viewMode === 'feed'}
              title="动态"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <AchievementReadViews
        viewMode={viewMode}
        allAchievements={allAchievements}
        filteredAchievements={filteredAchievements}
        earnedIds={earnedIds}
        progress={progress}
        canManageAchievements={canManageAchievements}
        leaderboard={leaderboard}
        stats={stats}
        recentAchievements={recentAchievements}
      />
    </div>
  );
}
