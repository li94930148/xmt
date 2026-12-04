import {
  readTopicTemplateMutationRecovery,
  type TopicTemplateRecoveryStorage,
} from './topicTemplateMutationRecovery';

export function getTopicTemplateRecoveryStorage(): { session: TopicTemplateRecoveryStorage; local: TopicTemplateRecoveryStorage } {
  return { session: window.sessionStorage, local: window.localStorage };
}

export function readTopicTemplateBrowserRecovery(actorId: number) {
  try {
    const storage = getTopicTemplateRecoveryStorage();
    return readTopicTemplateMutationRecovery(actorId, storage.session, storage.local);
  } catch {
    return { kind: 'blocked' as const, recovery: null, reason: 'unavailable' as const };
  }
}
