import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { getAssignableTopicUsers, type AssignableTopicUser } from '../../api/topics';

export type TopicAssigneeDirectoryLoadState = 'loading' | 'ready' | 'error';

type TopicAssigneeDirectoryOptions = {
  id: string | undefined;
  scope: string;
  currentTopicIdRef: MutableRefObject<string | undefined>;
  enabled?: boolean;
};

export default function useTopicAssigneeDirectory({
  id,
  scope,
  currentTopicIdRef,
  enabled = true,
}: TopicAssigneeDirectoryOptions) {
  const [users, setUsers] = useState<AssignableTopicUser[]>([]);
  const [userDirectoryLoadState, setUserDirectoryLoadState] = useState<TopicAssigneeDirectoryLoadState>('loading');
  const requestSequenceRef = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const loadUserDirectory = useCallback(async (requestScope = scope) => {
    if (!enabled) return;
    const requestId = ++requestSequenceRef.current;
    const requestedTopicId = Number(id);
    setUserDirectoryLoadState('loading');
    try {
      const usersData = await getAssignableTopicUsers(requestedTopicId);
      if (requestId !== requestSequenceRef.current
        || requestScope !== scopeRef.current
        || Number(currentTopicIdRef.current) !== requestedTopicId) return;
      setUsers(usersData);
      setUserDirectoryLoadState('ready');
    } catch {
      if (requestId !== requestSequenceRef.current
        || requestScope !== scopeRef.current
        || Number(currentTopicIdRef.current) !== requestedTopicId) return;
      setUserDirectoryLoadState('error');
    }
  }, [currentTopicIdRef, enabled, id, scope]);

  useEffect(() => {
    setUsers([]);
    if (!enabled) {
      setUserDirectoryLoadState('ready');
      return () => { requestSequenceRef.current += 1; };
    }
    void loadUserDirectory(scope);
    return () => { requestSequenceRef.current += 1; };
  }, [enabled, loadUserDirectory, scope]);

  return { users, userDirectoryLoadState, loadUserDirectory };
}
