import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCalendarEvents, getTopics } from '../api';
import type { CalendarEvent } from '../api/calendar';
import type { Topic } from '../types';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { addBjtCalendarDays, dateKeyBjt, formatBjtApi, parseStoredBjt, weekdayBjt } from '@shared/time';

type CalendarSession = { userId: number | undefined; token: string | null };
type ReadState<T> = { scope: string; data: T[]; loading: boolean; error: string };
const EMPTY_EVENTS: CalendarEvent[] = [];
const EMPTY_TOPICS: Topic[] = [];

function buildCalendarDays(year: number, month: number) {
  const monthKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const firstDayKey = `${monthKey}-01`;
  const mondayOffset = (weekdayBjt(firstDayKey) + 6) % 7;
  const gridStart = addBjtCalendarDays(firstDayKey, -mondayOffset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = addBjtCalendarDays(gridStart, index);
    return {
      day: Number(date.slice(8, 10)),
      isCurrentMonth: date.slice(0, 7) === monthKey,
      date,
    };
  });
}

export function useCalendarData(year: number, month: number, { userId, token }: CalendarSession) {
  const scope = JSON.stringify([userId, token]);
  const [eventRead, setEventRead] = useState<ReadState<CalendarEvent>>({ scope, data: [], loading: true, error: '' });
  const [topicRead, setTopicRead] = useState<ReadState<Topic>>({ scope, data: [], loading: true, error: '' });
  const [confirmedCreatedEventTitle, setConfirmedCreatedEventTitle] = useState('');
  const eventsRequestSequenceRef = useRef(0);
  const topicsRequestSequenceRef = useRef(0);
  const scopeRef = useRef(scope);
  if (scopeRef.current !== scope) {
    scopeRef.current = scope;
    eventsRequestSequenceRef.current += 1;
    topicsRequestSequenceRef.current += 1;
  }
  const [todayKey, setTodayKey] = useState(() => dateKeyBjt());
  const events = eventRead.scope === scope ? eventRead.data : EMPTY_EVENTS;
  const topics = topicRead.scope === scope ? topicRead.data : EMPTY_TOPICS;
  const loading = eventRead.scope !== scope || eventRead.loading;
  const loadError = eventRead.scope === scope ? eventRead.error : '';

  const fetchEvents = useCallback(async () => {
    const requestSequence = ++eventsRequestSequenceRef.current;
    setEventRead((previous) => ({ scope, data: previous.scope === scope ? previous.data : [], loading: true, error: '' }));
    try {
      if (userId === undefined) {
        setEventRead({ scope, data: [], loading: false, error: '' });
        return;
      }
      const eventsRes = await getCalendarEvents({ year, month });
      if (requestSequence !== eventsRequestSequenceRef.current) return;
      setEventRead({ scope, data: eventsRes.data || [], loading: false, error: '' });
      setConfirmedCreatedEventTitle('');
    } catch (error) {
      if (requestSequence !== eventsRequestSequenceRef.current) return;
      setEventRead((previous) => ({ ...previous, loading: false, error: getUserFacingErrorMessage(error, '日历暂时无法加载，请检查连接后重试。') }));
    }
  }, [month, year, scope, userId]);

  const fetchTopics = useCallback(async () => {
    const requestSequence = ++topicsRequestSequenceRef.current;
    setTopicRead((previous) => ({ scope, data: previous.scope === scope ? previous.data : [], loading: true, error: '' }));
    try {
      const result = userId === undefined ? { data: [] } : await getTopics({ limit: 200 });
      if (requestSequence !== topicsRequestSequenceRef.current) return;
      setTopicRead({ scope, data: result.data || [], loading: false, error: '' });
    } catch (error) {
      if (requestSequence !== topicsRequestSequenceRef.current) return;
      setTopicRead((previous) => ({ ...previous, loading: false, error: getUserFacingErrorMessage(error, '选题名单暂时无法加载，请重试。') }));
    }
  }, [scope, userId]);

  const prepareForMonthChange = useCallback(() => {
    setEventRead((previous) => ({ ...previous, loading: true, error: '' }));
  }, []);

  useEffect(() => {
    void fetchEvents();
    return () => {
      eventsRequestSequenceRef.current += 1;
    };
  }, [fetchEvents]);

  useEffect(() => {
    setConfirmedCreatedEventTitle('');
    void fetchTopics();
    return () => { topicsRequestSequenceRef.current += 1; };
  }, [fetchTopics]);

  useEffect(() => {
    const refreshToday = () => setTodayKey(dateKeyBjt());
    const interval = window.setInterval(refreshToday, 60_000);
    window.addEventListener('focus', refreshToday);
    document.addEventListener('visibilitychange', refreshToday);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshToday);
      document.removeEventListener('visibilitychange', refreshToday);
    };
  }, []);

  const calendarDays = useMemo(() => buildCalendarDays(year, month), [year, month]);
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    const monthKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    events.forEach((eventItem) => {
      const parsed = parseStoredBjt(eventItem.event_date);
      if (!parsed) return;
      const dateKey = dateKeyBjt(parsed);
      if (dateKey.slice(0, 7) !== monthKey) return;
      const normalizedEvent = eventItem.source_type === 'topic'
        ? { ...eventItem, id: -eventItem.id, topic_id: eventItem.id, topic_title: eventItem.title, title: `截止 ${eventItem.title}`, event_type: 'deadline' }
        : eventItem;
      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push({ ...normalizedEvent, event_date: formatBjtApi(parsed) });
    });
    return map;
  }, [events, month, year]);

  const monthEvents = useMemo(() => Object.values(eventsByDate).flat(), [eventsByDate]);
  const todayEvents = eventsByDate[todayKey] || [];
  const thisWeekPublishCount = monthEvents.filter((eventItem) => eventItem.event_type === 'publish').length;
  const shootingCount = monthEvents.filter((eventItem) => eventItem.event_type === 'shooting').length;
  const deadlineCount = monthEvents.filter((eventItem) => eventItem.event_type === 'deadline').length;
  const upcomingEvents = useMemo(
    () => monthEvents
      .filter((eventItem) => eventItem.event_date?.slice(0, 10) >= todayKey)
      .sort((a, b) => a.event_date.localeCompare(b.event_date))
      .slice(0, 5),
    [monthEvents, todayKey],
  );

  return {
    calendarDays,
    deadlineCount,
    eventsByDate,
    fetchEvents,
    fetchTopics,
    topicsLoading: topicRead.scope !== scope || topicRead.loading,
    topicsLoadError: topicRead.scope === scope ? topicRead.error : '',
    loadError,
    loading,
    prepareForMonthChange,
    setConfirmedCreatedEventTitle,
    confirmedCreatedEventTitle,
    thisWeekPublishCount,
    todayEvents,
    todayKey,
    topics,
    upcomingEvents,
    shootingCount,
  };
}
