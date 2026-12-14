import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Menu, Moon, Search, Settings, Sun, User, LogOut, ChevronRight } from 'lucide-react';
import { getMe, getPublicSystemSettings, getUnreadCount, registerMobileDevice } from '../api';
import { emitClientLog, safeClientErrorClass } from '../observability/client-logger';
import { useAuthStore, useAppStore, useMessageStore } from '../store';
import { buildBreadcrumbs } from '../config/navigation';
import Sidebar from './Sidebar';
import { WritingFocusContext } from './layout/WritingFocusContext';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { usePermission } from '../hooks/usePermission';
import { getRoleDisplayName } from '../lib/roles';
import { applyDocumentBranding } from '@/lib/systemSettings';
import { observeAppHeaderHeight } from '@/lib/app-header-offset';
import AnimatedPage from './studio/AnimatedPage';
import AppShell from './studio/AppShell';
import Topbar from './studio/Topbar';
import { MobileShell } from '@/components/mobile/MobileShell';
import { isAndroid } from '@/platform/runtime';
import { nativeRefreshCredentials, nativeUserProfile } from '@/auth/native/secure-credentials';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import LoadingState from './common/LoadingState';
import PermissionSyncNotice from './PermissionSyncNotice';

declare const __APP_VERSION__: string;

const RealtimeConnection = lazy(() => import('./layout/RealtimeConnection'));
const CommandPalette = lazy(() => import('./CommandPalette'));
const KeyboardHelp = lazy(() => import('./KeyboardHelp'));
const UpdateNotification = lazy(() => import('./UpdateNotification'));
const AnnouncementStrip = lazy(() => import('./AnnouncementStrip'));
const WEB_REALTIME_CONNECT_DELAY_MS = 800;

interface Notification {
  id: number;
  title: string;
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
}

function NotificationItem({ notification }: { notification: Notification }) {
  const removeNotification = useAppStore((state) => state.removeNotification);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      removeNotification(notification.id);
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [notification.id, removeNotification]);

  const typeStyles: Record<Notification['type'], { bg: string; border: string; text: string; icon: string }> = {
    success: { bg: 'bg-studio-success-soft', border: 'border-studio-border-soft', text: 'text-studio-success-contrast', icon: '✓' },
    error: { bg: 'bg-studio-coral-soft', border: 'border-studio-border-soft', text: 'text-studio-coral-contrast', icon: '×' },
    warning: { bg: 'bg-studio-amber-soft', border: 'border-studio-border-soft', text: 'text-studio-amber-contrast', icon: '!' },
    info: { bg: 'bg-studio-primary-soft', border: 'border-studio-border-soft', text: 'text-studio-primary-contrast', icon: 'i' },
  };

  const style = typeStyles[notification.type] || typeStyles.info;

  return (
    <div
      role={notification.type === 'error' ? 'alert' : 'status'}
      aria-live={notification.type === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
      className={`pointer-events-none studio-sheen relative max-w-sm overflow-hidden rounded-card border p-4 shadow-floating backdrop-blur-xl ${style.bg} ${style.border}`}
    >
      <div className="relative z-[1] flex items-start gap-3">
        <div className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${style.bg} ${style.text}`}>
          {style.icon}
        </div>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold tracking-tight ${style.text}`}>{notification.title}</p>
          <p className="mt-1 text-xs leading-relaxed opacity-85 text-studio-text-secondary">
            {notification.message}
          </p>
        </div>
        <button
          type="button"
          onClick={() => removeNotification(notification.id)}
          className="pointer-events-auto xmt-btn xmt-btn-ghost h-10 w-10 min-h-10 min-w-10 shrink-0 !p-0 text-current opacity-40 transition hover:opacity-80"
          aria-label="关闭通知"
        >
          <span className="text-sm">&times;</span>
        </button>
      </div>
    </div>
  );
}

function Breadcrumbs() {
  const location = useLocation();
  const crumbs = useMemo(() => buildBreadcrumbs(location.pathname, location.search), [location.pathname, location.search]);

  return (
    <nav aria-label="面包屑" className="flex flex-wrap items-center gap-1.5 text-[13px] text-studio-text-secondary">
      {crumbs.map((crumb, index) => {
        const isLast = index === crumbs.length - 1;
        return (
          <div key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
            {index > 0 && <ChevronRight className="h-3.5 w-3.5 opacity-40" />}
            {crumb.path && !isLast ? (
              <Link
                to={crumb.path}
                className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md px-2 py-2 text-center transition-colors hover:bg-studio-surface-soft hover:text-studio-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-primary"
              >
                {crumb.label}
              </Link>
            ) : (
              <span className={`px-1 py-0.5 ${isLast ? 'font-medium tracking-tight text-studio-text-primary' : ''}`}>
                {crumb.label}
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export default function Layout({ mobileLayout = isAndroid() }: { mobileLayout?: boolean }) {
  const [loading, setLoading] = useState(true);
  const [showCmdPalette, setShowCmdPalette] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showUpdateNotification, setShowUpdateNotification] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavTriggerRef = useRef<HTMLButtonElement>(null);
  const userMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const desktopScrollContainerRef = useRef<HTMLDivElement>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const isHomeRoute = location.pathname === '/' || location.pathname === '/home' || location.pathname === '/dashboard';
  const [writingFocusPath, setWritingFocusPath] = useState<string | null>(null);
  const writingFocused = writingFocusPath === location.pathname;
  const setWritingFocused = useCallback((focused: boolean) => {
    setWritingFocusPath(focused ? location.pathname : null);
  }, [location.pathname]);
  const writingFocusContext = useMemo(() => ({ focused: writingFocused, setFocused: setWritingFocused }), [setWritingFocused, writingFocused]);

  useLayoutEffect(() => {
    const scrollContainer = desktopScrollContainerRef.current;
    if (!scrollContainer) return;
    return observeAppHeaderHeight(scrollContainer);
  }, [loading, mobileLayout, writingFocused]);

  useEffect(() => {
    setWritingFocusPath(null);
  }, [location.pathname]);

  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const authMode = useAuthStore((state) => state.authMode);
  const loginUser = useAuthStore((state) => state.login);
  const logout = useAuthStore((state) => state.logout);

  const sidebarCollapsed = useAppStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const notifications = useAppStore((state) => state.notifications);
  const addNotification = useAppStore((state) => state.addNotification);
  const theme = useAppStore((state) => state.theme);
  const toggleTheme = useAppStore((state) => state.toggleTheme);
  const fontSize = useAppStore((state) => state.fontSize);
  const setSystemSettings = useAppStore((state) => state.setSystemSettings);
  const handleToggleSidebar = () => {
    if (!toggleSidebar()) addNotification({ title: '设置未保存到本机', message: '导航布局已在当前页面更新，但浏览器未能保存；刷新后可能恢复先前布局。', type: 'warning' });
  };
  const handleToggleTheme = () => {
    if (!toggleTheme()) addNotification({ title: '设置未保存到本机', message: '主题已应用于当前页面，但浏览器未能保存；刷新后可能恢复先前主题。', type: 'warning' });
  };
  const { hasPermission } = usePermission();

  const unreadCount = useMessageStore((state) => state.unreadCount);
  const setUnreadCount = useMessageStore((state) => state.setUnreadCount);
  const [realtimeEnabled, setRealtimeEnabled] = useState(() => isAndroid());

  useEffect(() => {
    if (realtimeEnabled || loading) return;

    // Let the authenticated web shell paint before loading its non-blocking socket transport.
    const timer = window.setTimeout(() => setRealtimeEnabled(true), WEB_REALTIME_CONNECT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [loading, realtimeEnabled]);

  useEffect(() => {
    if (!isAndroid() || !token) return;
    void registerMobileDevice().catch((error) => emitClientLog({
      event: 'runtime.mobile_device_register_failed',
      level: 'warn',
      fields: { errorClass: safeClientErrorClass(error) },
    }));
  }, [token]);

  // The global transport redirects after a 401. Native refresh credentials are
  // intentionally outside WebView storage, so clear them explicitly on the same
  // event to prevent a revoked session from being retried after the next launch.
  useEffect(() => {
    if (!isAndroid()) return;
    const clearNativeSession = () => {
      void nativeRefreshCredentials.clear().catch(() => undefined);
      nativeUserProfile.clear();
    };
    window.addEventListener('xmt-auth-expired', clearNativeSession);
    return () => window.removeEventListener('xmt-auth-expired', clearNativeSession);
  }, []);

  useKeyboardShortcuts({
    onCommandPalette: useCallback(() => setShowCmdPalette((value) => !value), []),
    onShowHelp: useCallback(() => setShowHelp(true), []),
    onEscape: useCallback(() => {
      setWritingFocusPath(null);
      setShowCmdPalette(false);
      setShowHelp(false);
      if (userMenuOpen) userMenuTriggerRef.current?.focus();
      setUserMenuOpen(false);
      setMobileNavOpen(false);
    }, [userMenuOpen]),
  });

  useEffect(() => {
    document.documentElement.style.setProperty('--system-font-size', `${fontSize}px`);
    // Keep the browser root at 16px: Tailwind spacing and React Bits internals
    // use rem units and must not scale with the user's body-text preference.
    document.documentElement.style.fontSize = '';
  }, [fontSize]);

  // Keep Android system bars readable as the shared XMT theme changes. This
  // remains a real-native-only effect so browser and Android UI preview modes
  // never attempt to call a Capacitor plugin.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void StatusBar.setStyle({ style: theme === 'dark' ? Style.Light : Style.Dark });
    void StatusBar.setBackgroundColor({ color: theme === 'dark' ? '#080B12' : '#F4F6FA' });
  }, [theme]);

  useEffect(() => {
    let cancelled = false;

    const hydrateSystemSettings = async () => {
      try {
        const settings = await getPublicSystemSettings();
        if (cancelled) {
          return;
        }

        setSystemSettings(settings);
        applyDocumentBranding(settings);
      } catch {
        // Public branding fetch failure should not block app rendering.
      }
    };

    void hydrateSystemSettings();

    const handleSystemSettingsChanged = () => {
      void hydrateSystemSettings();
    };

    window.addEventListener('xmt-settings-changed', handleSystemSettingsChanged);

    return () => {
      cancelled = true;
      window.removeEventListener('xmt-settings-changed', handleSystemSettingsChanged);
    };
  }, [setSystemSettings]);

  useEffect(() => {
    setMobileNavOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileNavOpen) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    let ignore = false;

    async function hydrateSession() {
      if (!token) {
        setLoading(false);
        return;
      }

      // The v1 login response has already supplied the current user and its
      // access token intentionally has a different contract from /api/auth/me.
      // Calling the legacy endpoint here would reject the valid v1 token and
      // immediately send the user back to the login page.
      if (authMode === 'v1-web') {
        setLoading(false);
        return;
      }

      try {
        const nextUser = await getMe();
        if (ignore) {
          return;
        }

        loginUser(nextUser, token);

        try {
          const unread = await getUnreadCount();
          if (!ignore) {
            setUnreadCount(unread.unreadCount);
          }
        } catch {
          // 消息未读数失败不阻断页面进入
        }

        const lastSeenVersion = localStorage.getItem('xmt_last_version_seen');
        if (!ignore && lastSeenVersion !== __APP_VERSION__) {
          setShowUpdateNotification(true);
        }
      } catch {
        if (ignore) {
          return;
        }

        logout();
        navigate('/login', {
          replace: true,
          state: {
            from: {
              pathname: window.location.pathname,
              search: window.location.search,
              hash: window.location.hash,
            },
          },
        });
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    void hydrateSession();

    return () => {
      ignore = true;
    };
  }, [authMode, loginUser, logout, navigate, setUnreadCount, token]);

  useEffect(() => {
    if (user?.force_change_password && location.pathname !== '/notification-settings') {
      navigate('/notification-settings', {
        replace: true,
        state: {
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        },
      });
    }
  }, [location.hash, location.pathname, location.search, navigate, user?.force_change_password]);

  const handleCloseUpdateNotification = useCallback(() => {
    setShowUpdateNotification(false);
    localStorage.setItem('xmt_last_version_seen', __APP_VERSION__);
  }, []);

  const handleGoToChangelog = useCallback(() => {
    navigate('/notification-settings');
    sessionStorage.setItem('xmt_show_changelog', 'true');
  }, [navigate]);

  const handleLogout = useCallback(() => {
    navigate('/logout', { replace: true });
  }, [navigate]);

  const settingsMenuLabel = hasPermission('system:settings') ? '设置中心' : '个人设置';

  if (loading) {
    return (
      <AppShell className="flex items-center justify-center">
        <LoadingState type="page" text="正在加载协作工作台…" />
      </AppShell>
    );
  }

  const sidebarWidth = sidebarCollapsed ? '72px' : '240px';

  if (mobileLayout) {
    return <WritingFocusContext.Provider value={writingFocusContext}>
      <div className="fixed inset-x-3 top-3 z-notification mx-auto max-w-xl">
        <PermissionSyncNotice />
      </div>
      <MobileShell user={user} unreadCount={unreadCount} onLogout={handleLogout} />
      <div className="pointer-events-none fixed inset-x-4 bottom-28 z-notification space-y-2" role="status" aria-live="polite">
        {notifications.map((notification) => <NotificationItem key={notification.id} notification={notification} />)}
      </div>
    </WritingFocusContext.Provider>;
  }

  return (
    <WritingFocusContext.Provider value={writingFocusContext}>
    <AppShell
      className="md:grid md:h-screen md:overflow-hidden md:transition-[grid-template-columns] md:duration-300"
      style={{ gridTemplateColumns: writingFocused ? 'minmax(0, 1fr)' : `${sidebarWidth} minmax(0, 1fr)` }}
    >
      {!writingFocused && <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={handleToggleSidebar}
        theme={theme}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => {
          setMobileNavOpen(false);
          window.requestAnimationFrame(() => {
            const trigger = mobileNavTriggerRef.current;
            if (trigger?.getClientRects().length) trigger.focus();
          });
        }}
        onOpenCommandPalette={() => {
          setMobileNavOpen(false);
          setShowCmdPalette(true);
        }}
      />}

      <div ref={desktopScrollContainerRef} className="min-h-screen min-w-0 md:h-screen md:min-h-0 md:overflow-y-auto">
        {!writingFocused && <Topbar>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              ref={mobileNavTriggerRef}
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-button text-studio-text-secondary transition-colors hover:bg-studio-surface-soft hover:text-studio-text-primary md:hidden"
              aria-label="打开导航菜单"
            >
              <Menu className="h-5 w-5" />
            </button>

            <button onClick={() => setShowCmdPalette(true)} className="relative hidden min-w-0 items-center md:flex">
              <Search className="absolute left-3 h-4 w-4 text-studio-text-muted" />
              <div className="xmt-field w-[min(18rem,34vw)] min-w-0 cursor-pointer py-2 pl-9 pr-16 text-left text-sm text-studio-text-muted">
                搜索稿件、资料、日报、复盘...
              </div>
              <kbd className="absolute right-3 rounded-md border border-studio-border-soft bg-studio-surface-soft px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-studio-text-secondary">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => navigate('/messages')}
              className="xmt-btn xmt-btn-ghost relative h-10 w-10 shrink-0 !p-0"
              aria-label={`打开消息中心${unreadCount > 0 ? `，未读 ${unreadCount > 9 ? '9+' : unreadCount} 条${unreadCount > 9 ? `，共 ${unreadCount} 条` : ''}` : ''}`}
            >
              <Bell className="h-[18px] w-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-studio-coral-soft px-1 text-[10px] font-bold text-studio-coral-contrast shadow-glow-coral">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            <button
              onClick={handleToggleTheme}
              className="xmt-btn xmt-btn-ghost h-10 w-10 shrink-0 !p-0 hover:!text-studio-amber"
              title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
              aria-label="切换主题"
            >
              {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>

            <div className="relative ml-1 border-l border-studio-border-soft pl-3">
              <button
                ref={userMenuTriggerRef}
                onClick={() => setUserMenuOpen((value) => !value)}
                className="flex items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-studio-surface-soft"
                aria-expanded={userMenuOpen}
                aria-controls={userMenuOpen ? 'desktop-user-menu' : undefined}
                title="打开用户菜单"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-studio-primary to-studio-violet shadow-sm shadow-studio-primary/25 ring-1 ring-inset ring-white/15">
                  <User className="h-4 w-4 text-white" />
                </div>
                <div className="hidden text-right lg:block">
                  <p className="text-sm font-semibold leading-tight tracking-tight text-studio-text-primary">
                    {user?.name}
                  </p>
                  <p className="text-[11px] text-studio-text-muted">
                    {getRoleDisplayName(user?.role)}
                  </p>
                </div>
                <span className="sr-only">打开用户菜单</span>
              </button>

              {userMenuOpen && (
                <div
                  id="desktop-user-menu"
                  role="group"
                  aria-label="用户菜单"
                  className="xmt-modal-enter absolute right-0 top-[calc(100%+10px)] w-52 rounded-card border border-studio-border-soft bg-studio-surface p-2 shadow-floating backdrop-blur-xl"
                >
                  <button
                    onClick={() => {
                      setUserMenuOpen(false);
                      navigate('/notification-settings');
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-studio-text-secondary transition hover:bg-studio-surface-soft hover:text-studio-text-primary"
                  >
                    <Settings className="h-4 w-4" />
                    {settingsMenuLabel}
                  </button>
                  <button
                    onClick={handleLogout}
                    className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-studio-text-secondary transition hover:bg-studio-coral/10 hover:text-studio-coral-contrast"
                  >
                    <LogOut className="h-4 w-4" />
                    退出登录
                  </button>
                </div>
              )}
            </div>
          </div>
        </Topbar>}

        {!writingFocused && isHomeRoute ? <Suspense fallback={null}><AnnouncementStrip /></Suspense> : null}

        {showUpdateNotification && !writingFocused && (
          <div className="px-4 pt-3 sm:px-6">
            <div className="mx-auto max-w-7xl">
              <Suspense fallback={null}>
                <UpdateNotification onClose={handleCloseUpdateNotification} onGoToChangelog={handleGoToChangelog} />
              </Suspense>
            </div>
          </div>
        )}

        <main className={`xmt-business-content ${writingFocused ? 'px-3 py-3 sm:px-6 sm:py-5' : 'px-4 py-4 sm:px-6 sm:py-6'}`} style={{ fontSize: 'var(--system-font-size)' }}>
          <div className={`mx-auto w-full space-y-4 ${writingFocused ? 'max-w-5xl' : 'max-w-7xl'}`}>
            <PermissionSyncNotice />
            {!writingFocused && <Breadcrumbs />}
            <AnimatedPage className="min-h-[calc(100vh-8rem)]">
              <Outlet />
            </AnimatedPage>
          </div>
        </main>
      </div>

      <div className="pointer-events-none fixed bottom-4 right-4 z-notification space-y-2" role="status" aria-live="polite">
        {notifications.map((notification) => (
          <NotificationItem key={notification.id} notification={notification} />
        ))}
      </div>

      {showCmdPalette ? (
        <Suspense fallback={null}>
          <CommandPalette isOpen onClose={() => setShowCmdPalette(false)} />
        </Suspense>
      ) : null}
      {showHelp ? (
        <Suspense fallback={null}>
          <KeyboardHelp isOpen onClose={() => setShowHelp(false)} />
        </Suspense>
      ) : null}
      {realtimeEnabled ? (
        <Suspense fallback={null}>
          <RealtimeConnection />
        </Suspense>
      ) : null}
    </AppShell>
    </WritingFocusContext.Provider>
  );
}
