export type NewSceneDraft = {
  sceneNo: string | null;
  title: string;
  location: string;
  timeOfDay: 'unspecified' | 'day' | 'night' | 'dawn' | 'dusk';
  notes: string;
};

export type NewShotDraft = {
  expanded: boolean;
  insertBeforeId: string;
  action: string;
  shotSize: string;
  cameraMove: string;
  dialogueSound: string;
  targetSeconds: string;
  ownerUserId: string;
};

const sceneFields = ['sceneNo', 'title', 'location', 'timeOfDay', 'notes'] as const;
const shotFields = ['insertBeforeId', 'action', 'shotSize', 'cameraMove', 'dialogueSound', 'targetSeconds', 'ownerUserId'] as const;

export function emptyNewSceneDraft(): NewSceneDraft {
  return { sceneNo: null, title: '', location: '', timeOfDay: 'unspecified', notes: '' };
}

export function emptyNewShotDraft(): NewShotDraft {
  return { expanded: false, insertBeforeId: '', action: '', shotSize: '', cameraMove: '', dialogueSound: '', targetSeconds: '', ownerUserId: '' };
}

export function isNewSceneDraftDirty(draft: NewSceneDraft) {
  const empty = emptyNewSceneDraft();
  return sceneFields.some((field) => draft[field] !== empty[field]);
}

export function isNewShotDraftDirty(draft: NewShotDraft) {
  return shotFields.some((field) => draft[field] !== '');
}

export function confirmNewSceneCreated(current: NewSceneDraft, submitted: NewSceneDraft) {
  return sceneFields.every((field) => current[field] === submitted[field]) ? emptyNewSceneDraft() : current;
}

export function confirmNewShotCreated(current: NewShotDraft, submitted: NewShotDraft) {
  return shotFields.every((field) => current[field] === submitted[field])
    ? { ...emptyNewShotDraft(), expanded: current.expanded }
    : current;
}
