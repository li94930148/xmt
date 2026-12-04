import {
  Award,
  CheckCircle,
  Crown,
  Lock,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { RarityBadge, PointBadge } from '@/components/Badge';
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_LEVELS, ACHIEVEMENT_RARITIES } from '@/constants';
import { formatBeijingDate } from '@/lib/utils';
import { useThemeStyles } from '@/hooks/useThemeStyles';
import type { Achievement, AchievementProgress, AchievementStats, LeaderboardEntry, RecentAchievement } from '@/api/achievements';

type AchievementLevel = (typeof ACHIEVEMENT_LEVELS)[number];
type AchievementViewMode = 'grid' | 'leaderboard' | 'feed';

interface AchievementSummaryCardsProps {
  stats: AchievementStats | null;
  currentLevel: AchievementLevel;
  nextLevel: AchievementLevel | undefined;
  earnedCount: number;
  totalCount: number;
}

export function AchievementSummaryCards({
  stats,
  currentLevel,
  nextLevel,
  earnedCount,
  totalCount,
}: AchievementSummaryCardsProps) {
  const styles = useThemeStyles();
  const totalPoints = stats?.totalPoints || 0;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div className={`${styles.card} p-5 relative overflow-hidden`}>
        <div className="absolute top-2 right-2 text-4xl opacity-20">{currentLevel.icon}</div>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-studio-amber/20 to-studio-amber/20 flex items-center justify-center">
            <Crown className="w-6 h-6 text-studio-amber" />
          </div>
          <div>
            <p className={`text-2xl font-bold ${styles.textPrimary}`}>
              Lv.{currentLevel.level} {currentLevel.name}
            </p>
            <p className={`text-xs ${styles.textSecondary}`}>
              {totalPoints} 积分
              {nextLevel && ` · 距下一级还需 ${nextLevel.minPoints - totalPoints}`}
            </p>
          </div>
        </div>
        {nextLevel && (
          <div className="mt-3">
            <div className={`h-1.5 rounded-full ${styles.progressBg}`}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-studio-amber to-studio-amber transition-all duration-500"
                style={{ width: `${Math.min(100, (totalPoints - currentLevel.minPoints) / (nextLevel.minPoints - currentLevel.minPoints) * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className={`${styles.card} p-5`}>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-studio-primary/15 flex items-center justify-center">
            <Trophy className="w-6 h-6 text-studio-primary" />
          </div>
          <div>
            <p className={`text-2xl font-bold ${styles.textPrimary}`}>
              {earnedCount}<span className={`text-sm font-normal ${styles.textSecondary}`}>/{totalCount}</span>
            </p>
            <p className={`text-xs ${styles.textSecondary}`}>已解锁成就</p>
          </div>
        </div>
      </div>

      <div className={`${styles.card} p-5`}>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-studio-amber/15 flex items-center justify-center">
            <Star className="w-6 h-6 text-studio-amber" />
          </div>
          <div>
            <p className={`text-2xl font-bold ${styles.textPrimary}`}>{totalPoints}</p>
            <p className={`text-xs ${styles.textSecondary}`}>总积分</p>
          </div>
        </div>
      </div>

      <div className={`${styles.card} p-5`}>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-studio-success/15 flex items-center justify-center">
            <Award className="w-6 h-6 text-studio-success" />
          </div>
          <div>
            <p className={`text-2xl font-bold ${styles.textPrimary}`}>
              {totalCount > 0 ? Math.round((earnedCount / totalCount) * 100) : 0}%
            </p>
            <p className={`text-xs ${styles.textSecondary}`}>完成度</p>
          </div>
        </div>
      </div>
    </div>
  );
}

interface AchievementReadViewsProps {
  viewMode: AchievementViewMode;
  allAchievements: Achievement[];
  filteredAchievements: Achievement[];
  earnedIds: Set<number>;
  progress: Record<number, AchievementProgress>;
  canManageAchievements: boolean;
  leaderboard: LeaderboardEntry[];
  stats: AchievementStats | null;
  recentAchievements: RecentAchievement[];
}

export function AchievementReadViews({
  viewMode,
  allAchievements,
  filteredAchievements,
  earnedIds,
  progress,
  canManageAchievements,
  leaderboard,
  stats,
  recentAchievements,
}: AchievementReadViewsProps) {
  const styles = useThemeStyles();

  return (
    <>
      {viewMode === 'grid' && (
        <>
          <h2 className="sr-only">成就列表</h2>
          {filteredAchievements.length === 0 ? (
            <div className={`${styles.card} p-12 text-center`}>
              <Trophy className={`w-12 h-12 ${styles.textMuted} mx-auto mb-4`} />
              <h3 className={`text-lg font-medium ${styles.textPrimary} mb-2`}>
                {allAchievements.length === 0 ? '暂无可查看的成就' : '没有匹配的成就'}
              </h3>
              <p className={styles.textSecondary}>
                {allAchievements.length === 0
                  ? canManageAchievements
                    ? '启用预设成就后，成员即可查看并解锁。'
                    : '当前还没有可查看的成就，请联系管理员启用成就内容。'
                  : '尝试调整筛选条件'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredAchievements.map(achievement => {
                const isEarned = earnedIds.has(achievement.id);
                const prog = progress[achievement.id];
                const rarityConfig = ACHIEVEMENT_RARITIES.find(r => r.value === achievement.rarity) || ACHIEVEMENT_RARITIES[0];

                return (
                  <div
                    key={achievement.id}
                    className={`${styles.card} p-5 transition-all duration-300 hover:shadow-soft-lg ${
                      isEarned
                        ? `border-[${rarityConfig.value === 'legendary' ? 'var(--xmt-amber)' : 'var(--xmt-primary)'}]/30 hover:-translate-y-0.5`
                        : 'opacity-70 hover:opacity-90'
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      <div className={`w-14 h-14 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform duration-200 ${
                        isEarned
                          ? 'bg-gradient-to-br from-studio-amber/20 to-studio-amber/20'
                          : styles.bgTertiary
                      }`}>
                        {isEarned ? (
                          <span className="text-3xl">{achievement.icon || '🏆'}</span>
                        ) : (
                          <Lock className={`w-6 h-6 ${styles.textMuted}`} />
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className={`text-sm font-semibold ${styles.textPrimary} truncate`}>
                            {achievement.name}
                          </h3>
                          {isEarned && <CheckCircle className="w-4 h-4 text-studio-success flex-shrink-0" />}
                        </div>
                        <p className={`text-xs ${styles.textSecondary} mb-2 line-clamp-2`}>
                          {achievement.description}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap mb-2">
                          <RarityBadge rarity={achievement.rarity} />
                          <PointBadge points={achievement.points || 0} />
                          {achievement.category && (
                            <span className={`text-[10px] px-2 py-0.5 rounded-full ${styles.bgTertiary} ${styles.textSecondary}`}>
                              {ACHIEVEMENT_CATEGORIES.find(c => c.value === achievement.category)?.label || achievement.category}
                            </span>
                          )}
                        </div>
                        {!isEarned && prog && prog.target > 0 && (
                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <span className={`text-[10px] ${styles.textSecondary}`}>
                                {prog.current}/{prog.target}
                              </span>
                              <span className={`text-[10px] ${styles.textSecondary}`}>
                                {prog.percentage}%
                              </span>
                            </div>
                            <div className={`h-1.5 rounded-full ${styles.progressBg}`}>
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-studio-primary to-studio-primary transition-all duration-500"
                                style={{ width: `${prog.percentage}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {isEarned && achievement.earned_at && (
                          <p className={`text-[10px] ${styles.textSecondary} mt-1`}>
                            ✅ {formatBeijingDate(achievement.earned_at)} 获得
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {viewMode === 'leaderboard' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className={`${styles.card} p-6`}>
            <div className="flex items-center gap-2.5 mb-5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-studio-amber/10">
                <Crown className="w-4 h-4 text-studio-amber" />
              </div>
              <h2 className={`text-base font-semibold ${styles.textPrimary}`}>积分排行榜</h2>
            </div>

            {leaderboard.length === 0 ? (
              <div role="status" className={`p-8 text-center ${styles.textSecondary}`}>
                <Users className="w-10 h-10 mx-auto mb-3 opacity-50" />
                <p className={`text-sm font-medium ${styles.textSecondary}`}>当前没有可显示的成员积分排行</p>
                <p className="mt-1 text-xs">启用成员后，这里会显示成就积分排行。</p>
              </div>
            ) : (
              <div className="space-y-2">
                {leaderboard.map((entry, index) => {
                  const isTop3 = index < 3;
                  const medals = ['🥇', '🥈', '🥉'];
                  return (
                    <div
                      key={entry.user_id}
                      className={`flex items-center gap-4 p-3 rounded-xl transition-colors ${
                        isTop3 ? 'bg-studio-amber/5' : styles.hoverBg
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm ${
                        isTop3 ? 'text-lg' : `${styles.bgTertiary} ${styles.textSecondary}`
                      }`}>
                        {isTop3 ? medals[index] : index + 1}
                      </div>
                      <div data-testid="achievement-leaderboard-avatar" className="flex h-9 w-9 items-center justify-center rounded-full bg-studio-primary-button text-sm font-bold text-white">
                        {entry.user_name?.charAt(0) || '?'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm font-medium ${styles.textPrimary} truncate`}>{entry.user_name}</p>
                        <p className={`text-xs ${styles.textSecondary}`}>{entry.achievement_count} 个成就</p>
                      </div>
                      <div className="text-right">
                        <p className={`text-sm font-bold ${styles.textPrimary}`}>{entry.total_points}</p>
                        <p className={`text-[10px] ${styles.textSecondary}`}>积分</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`${styles.card} p-6`}>
            <div className="flex items-center gap-2.5 mb-5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-studio-primary/10">
                <TrendingUp className="w-4 h-4 text-studio-primary" />
              </div>
              <h2 className={`text-base font-semibold ${styles.textPrimary}`}>分类统计</h2>
            </div>

            <div className="space-y-3">
              {ACHIEVEMENT_CATEGORIES.map(cat => {
                const catStats = stats?.byCategory?.find(c => c.category === cat.value);
                const total = catStats?.total || 0;
                const earned = catStats?.earned || 0;
                const pct = total > 0 ? Math.round((earned / total) * 100) : 0;

                return (
                  <div key={cat.value} className={`p-4 rounded-xl ${styles.bgTertiary}`}>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-lg">{cat.icon}</span>
                        <span className={`text-sm font-medium ${styles.textPrimary}`}>{cat.label}</span>
                      </div>
                      <span data-testid="achievement-category-count" className="text-xs text-studio-text-secondary">{earned}/{total}</span>
                    </div>
                    <div className={`h-1.5 rounded-full ${styles.progressBg}`}>
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-studio-primary to-studio-primary transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-6">
              <h3 className={`text-sm font-medium ${styles.textPrimary} mb-3`}>稀有度分布</h3>
              <div className="grid grid-cols-2 gap-2">
                {ACHIEVEMENT_RARITIES.map(rarity => {
                  const rStats = stats?.byRarity?.find(r => r.rarity === rarity.value);
                  return (
                    <div key={rarity.value} className={`flex items-center justify-between p-3 rounded-lg ${styles.bgTertiary}`}>
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${rarity.dot}`} />
                        <span className={`text-xs font-medium ${rarity.color}`}>{rarity.label}</span>
                      </div>
                      <span data-testid="achievement-rarity-count" className="text-xs text-studio-text-secondary">{rStats?.earned || 0}/{rStats?.total || 0}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {viewMode === 'feed' && (
        <div className={`${styles.card} p-6`}>
          <div className="flex items-center gap-2.5 mb-5">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-studio-violet/10">
              <Sparkles className="w-4 h-4 text-studio-violet" />
            </div>
            <h2 className={`text-base font-semibold ${styles.textPrimary}`}>最近获得的成就</h2>
          </div>

          {recentAchievements.length === 0 ? (
            <div className={`p-8 text-center ${styles.textSecondary}`}>
              <Trophy className="w-10 h-10 mx-auto mb-3 opacity-50" />
              <p className="text-sm">暂无人获得成就</p>
            </div>
          ) : (
            <div className="space-y-3">
              {recentAchievements.map((item, index) => (
                <div
                  key={item.id}
                  className={`flex items-center gap-4 p-4 rounded-xl transition-all duration-200 ${styles.hoverBg}`}
                  style={{ animationDelay: `${index * 50}ms` }}
                >
                  <div data-testid="achievement-feed-avatar" className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-studio-primary-button text-sm font-bold text-white">
                    {item.user_name?.charAt(0) || '?'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm ${styles.textPrimary}`}>
                      <span className="font-semibold">{item.user_name}</span>
                      <span className={styles.textSecondary}> 获得了 </span>
                      <span className="font-semibold">{item.achievement_name}</span>
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <RarityBadge rarity={item.rarity} />
                      <PointBadge points={item.points} />
                      <span className={`text-[10px] ${styles.textSecondary}`}>
                        {formatBeijingDate(item.earned_at)}
                      </span>
                    </div>
                  </div>
                  <span className="text-2xl flex-shrink-0">{item.icon || '🏆'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
