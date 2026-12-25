import type { DramaShot, DramaShotStatus } from '@/api/drama';

export type ShotDraft = {
  action: string;
  shotSize: string;
  cameraMove: string;
  dialogueSound: string;
  targetSeconds: string;
  ownerUserId: string;
  status: DramaShotStatus;
};

export type ShotDraftState = { base: DramaShot; draft: ShotDraft };

export function shotToDraft(shot: DramaShot): ShotDraft {
  return {
    action: shot.action, shotSize: shot.shot_size, cameraMove: shot.camera_move,
    dialogueSound: shot.dialogue_sound, targetSeconds: shot.target_seconds == null ? '' : String(shot.target_seconds),
    ownerUserId: shot.owner_user_id == null ? '' : String(shot.owner_user_id), status: shot.status,
  };
}

const fields = ['action', 'shotSize', 'cameraMove', 'dialogueSound', 'targetSeconds', 'ownerUserId', 'status'] as const;

export function isShotDraftDirty(state: ShotDraftState) {
  const original = shotToDraft(state.base);
  return fields.some((field) => state.draft[field] !== original[field]);
}

export function createShotDraft(shot: DramaShot): ShotDraftState {
  return { base: shot, draft: shotToDraft(shot) };
}

// Keep edits made after a snapshot, including while a save is in flight.
function mergeEdits(original: ShotDraft, current: ShotDraft, incoming: ShotDraft): ShotDraft {
  return Object.fromEntries(fields.map((field) => [
    field, current[field] === original[field] ? incoming[field] : current[field],
  ])) as ShotDraft;
}

export type ShotDraftAction =
  | { type: 'edit'; patch: Partial<ShotDraft> }
  | { type: 'receive'; shot: DramaShot }
  | { type: 'saved'; shot: DramaShot; submitted: ShotDraft }
  | { type: 'discard'; shot: DramaShot }
  | { type: 'rebase'; shot: DramaShot };

export function shotDraftReducer(state: ShotDraftState, action: ShotDraftAction): ShotDraftState {
  if (action.type === 'edit') return { ...state, draft: { ...state.draft, ...action.patch } };
  if (action.shot.id !== state.base.id || action.shot.revision < state.base.revision) return state;
  if (action.type === 'receive') {
    return action.shot.revision > state.base.revision && !isShotDraftDirty(state) ? createShotDraft(action.shot) : state;
  }
  if (action.type === 'discard') return createShotDraft(action.shot);
  if (action.type === 'rebase') {
    return { base: action.shot, draft: mergeEdits(shotToDraft(state.base), state.draft, shotToDraft(action.shot)) };
  }
  return { base: action.shot, draft: mergeEdits(action.submitted, state.draft, shotToDraft(action.shot)) };
}

export function shotDraftPatch(state: ShotDraftState, canManage: boolean) {
  const { base, draft } = state;
  const original = shotToDraft(base);
  return {
    ...(draft.action !== original.action ? { action: draft.action } : {}),
    ...(draft.shotSize !== original.shotSize ? { shot_size: draft.shotSize } : {}),
    ...(draft.cameraMove !== original.cameraMove ? { camera_move: draft.cameraMove } : {}),
    ...(draft.dialogueSound !== original.dialogueSound ? { dialogue_sound: draft.dialogueSound } : {}),
    ...(draft.targetSeconds !== original.targetSeconds ? { target_seconds: draft.targetSeconds === '' ? null : Number(draft.targetSeconds) } : {}),
    ...(draft.status !== original.status ? { status: draft.status } : {}),
    ...(canManage && draft.ownerUserId !== original.ownerUserId ? { owner_user_id: draft.ownerUserId ? Number(draft.ownerUserId) : null } : {}),
  };
}
