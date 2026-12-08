import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { getAssignableTopicUsers, type AssignableTopicUser } from '../../api/topics';

export type TopicAssigneeDirectoryLoadState = 'loading' | 'ready' | 'error';

type TopicAssigneeDirectoryOptions = {
  id: string | undefined;
  scope: string;
  currentTopicIdRef: MutableRefObject<string | undefined>;
};

export default function useTopicAssigneeDirectory({
  id,
  scope,
  currentTopicIdRef,
}: TopicAssigneeDirectoryOptions) {
  const [users, setUsers] = useState<AssignableTopicUser[]>([]);
  const [userDirectoryLoadState, setUserDirectoryLoadState] = useState<TopicAssigneeDirectoryLoadState>('loading');
  const requestSequenceRef = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const loadUserDirectory = useCallback(async (requestScope = scope) => {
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
  }, [currentTopicIdRef, id, scope]);

  useEffect(() => {
    setUsers([]);
    void loadUserDirectory(scope);
    return () => { requestSequenceRef.current += 1; };
  }, [loadUserDirectory, scope]);

  return { users, userDirectoryLoadState, loadUserDirectory };
}
