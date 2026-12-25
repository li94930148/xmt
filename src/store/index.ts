import { create } from 'zustand';
import { User, Topic, Message } from '../types';
import { defaultSystemSettings, ManagedSystemSettings } from '@/lib/systemSettings';

export type AuthPersistence = 'local' | 'session' | 'memory';

const AUTH_USER_KEY = 'xmt_user';
const AUTH_TOKEN_KEY = 'xmt_token';

interface AuthState {
  user: User | null;
  token: string | null;
  isLoggedIn: boolean;
  persistence: AuthPersistence;
  authMode: 'legacy' | 'v1-web';
  login: (user: User, token: string, options?: { persist?: AuthPersistence }) => void;
  loginV1: (user: User, accessToken: string) => void;
  logout: () => void;
}

const loadFromStorage = () => {
  try {
    const sessionUser = sessionStorage.getItem(AUTH_USER_KEY);
    const sessionToken = sessionStorage.getItem(AUTH_TOKEN_KEY);
    if (sessionToken) {
      return {
        user: sessionUser ? JSON.parse(sessionUser) : null,
        token: sessionToken,
        isLoggedIn: true,
        persistence: 'session' as AuthPersistence, authMode: 'legacy' as const,
      };
    }

    const userStr = localStorage.getItem(AUTH_USER_KEY);
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    return {
      user: userStr ? JSON.parse(userStr) : null,
      token: token || null,
      isLoggedIn: !!token,
      persistence: token ? ('local' as AuthPersistence) : ('session' as AuthPersistence), authMode: 'legacy' as const,
    };
  } catch {
    return { user: null, token: null, isLoggedIn: false, persistence: 'session' as AuthPersistence, authMode: 'legacy' as const };
  }
};

export const useAuthStore = create<AuthState>((set, get) => ({
  ...loadFromStorage(),
  login: (user, token, options) => {
    const persist = options?.persist ?? (get().authMode === 'v1-web' ? 'memory' : get().persistence);
    const storage = persist === 'local' ? localStorage : sessionStorage;

    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(AUTH_USER_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);

    if (persist !== 'memory') {
      storage.setItem(AUTH_USER_KEY, JSON.stringify(user));
      storage.setItem(AUTH_TOKEN_KEY, token);
    }
    set({ user, token, isLoggedIn: true, persistence: persist, authMode: persist === 'memory' ? 'v1-web' : 'legacy' });
  },
  loginV1: (user, accessToken) => {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(AUTH_USER_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    set({ user, token: accessToken, isLoggedIn: true, persistence: 'memory', authMode: 'v1-web' });
  },
  logout: () => {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(AUTH_USER_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    set({ user: null, token: null, isLoggedIn: false, persistence: 'session', authMode: 'legacy' });
  },
}));

interface TopicState {
  topics: Topic[];
  currentTopic: Topic | null;
  setTopics: (topics: Topic[]) => void;
  setCurrentTopic: (topic: Topic | null) => void;
  addTopic: (topic: Topic) => void;
  updateTopic: (topic: Topic) => void;
}

export const useTopicStore = create<TopicState>((set) => ({
  topics: [],
  currentTopic: null,
  setTopics: (topics) => set({ topics }),
  setCurrentTopic: (topic) => set({ currentTopic: topic }),
  addTopic: (topic) => set((state) => ({ topics: [topic, ...state.topics] })),
  updateTopic: (updatedTopic) => set((state) => ({
    topics: state.topics.map(t => t.id === updatedTopic.id ? updatedTopic : t)
  })),
}));

interface MessageState {
  messages: Message[];
  unreadCount: number;
  setMessages: (messages: Message[]) => void;
  setUnreadCount: (count: number) => void;
  markAsRead: (id: number) => void;
  addMessage: (message: Message) => void;
}

export const useMessageStore = create<MessageState>((set) => ({
  messages: [],
  unreadCount: 0,
  setMessages: (messages) => set({ messages }),
  setUnreadCount: (count) => set({ unreadCount: count }),
  markAsRead: (id) => set((state) => ({
    messages: state.messages.map(m => m.id === id ? { ...m, read: true } : m),
    unreadCount: state.unreadCount - 1
  })),
  addMessage: (message) => set((state) => ({
    messages: [message, ...state.messages],
    unreadCount: state.unreadCount + 1
  })),
}));

interface AppState {
  sidebarCollapsed: boolean;
  toggleSidebar: () => boolean;
  notifications: { id: number; title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' }[];
  addNotification: (notification: { title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' }) => void;
  removeNotification: (id: number) => void;
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark', savePreference?: boolean) => boolean;
  toggleTheme: () => boolean;
  fontSize: number;
  setFontSize: (size: number) => boolean;
  systemSettings: ManagedSystemSettings;
  setSystemSettings: (settings: ManagedSystemSettings) => void;
}

const loadTheme = (): 'light' | 'dark' => {
  try {
    const theme = localStorage.getItem('xmt_theme');
    return theme === 'light' || theme === 'dark' ? theme : 'dark';
  } catch {
    return 'dark';
  }
};

const applyTheme = (theme: 'light' | 'dark') => {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'dark');
  root.classList.toggle('light', theme === 'light');
};

const loadFontSize = (): number => {
  try {
    const fontSize = localStorage.getItem('xmt_fontSize');
    return fontSize ? parseInt(fontSize, 10) : 14;
  } catch {
    return 14;
  }
};

const loadSidebarCollapsed = (): boolean => {
  try {
    return localStorage.getItem('xmt_sidebar_collapsed') === 'true';
  } catch {
    return false;
  }
};

function persistLocalPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

let notificationSeq = 0;
function nextNotificationId() {
  notificationSeq += 1;
  return notificationSeq;
}

export const useAppStore = create<AppState>((set, get) => ({
  sidebarCollapsed: loadSidebarCollapsed(),
  toggleSidebar: () => {
    const sidebarCollapsed = !get().sidebarCollapsed;
    const persisted = persistLocalPreference('xmt_sidebar_collapsed', String(sidebarCollapsed));
    set({ sidebarCollapsed });
    return persisted;
  },
  notifications: [],
  addNotification: (notification) => set((state) => {
    if (state.notifications.some((existing) => existing.title === notification.title
      && existing.message === notification.message && existing.type === notification.type)) {
      return state;
    }
    return {
      notifications: [...state.notifications, { ...notification, id: nextNotificationId() }],
    };
  }),
  removeNotification: (id) => set((state) => ({
    notifications: state.notifications.filter(n => n.id !== id)
  })),
  theme: loadTheme(),
  setTheme: (theme, savePreference = true) => {
    const persisted = !savePreference || persistLocalPreference('xmt_theme', theme);
    applyTheme(theme);
    set({ theme });
    return persisted;
  },
  toggleTheme: () => {
    const newTheme = get().theme === 'dark' ? 'light' : 'dark';
    const persisted = persistLocalPreference('xmt_theme', newTheme);
    applyTheme(newTheme);
    set({ theme: newTheme });
    return persisted;
  },
  fontSize: loadFontSize(),
  setFontSize: (size) => {
    const persisted = persistLocalPreference('xmt_fontSize', size.toString());
    set({ fontSize: size });
    return persisted;
  },
  systemSettings: defaultSystemSettings,
  setSystemSettings: (systemSettings) => set({ systemSettings }),
}));

// Pending notices belong to the account that produced them.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) useAppStore.setState({ notifications: [] });
});
