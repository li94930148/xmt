import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('inspiration page recovery storage boundary', () => {
  it('keeps session recovery persistence out of the page container', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Inspirations.tsx'), 'utf8');
    const storage = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirationRecoveryStorage.ts'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1850);
    expect(storage.split('\n').length).toBeLessThanOrEqual(250);
    expect(page).toContain("from './inspirationRecoveryStorage'");
    expect(page).not.toMatch(/function\s+(readStoredInspirationVote|readStoredCommentRequest|readStoredInspirationCreate)\s*\(/);
    expect(storage).toContain('persistInspirationVote');
    expect(storage).toContain('persistCommentRequest');
    expect(storage).toContain('persistInspirationCreate');
  });

  it('keeps server readbacks in an actor-scoped GET-only hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Inspirations.tsx'), 'utf8');
    const readbacks = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationRecoveryReadbacks.ts'), 'utf8');

    expect(page).toContain('useInspirationRecoveryReadbacks');
    expect(readbacks).toContain('useAuthStore.subscribe');
    expect(readbacks).toContain('actorGenerationRef.current += 1');
    expect(readbacks).toContain('if (inFlightRef.current.get(scope) === requestToken)');
    expect(readbacks).toContain('getInspirationCreateRequest');
    expect(readbacks).toContain('getInspirationVoteRequest');
    expect(readbacks).toContain('getInspirationDeleteStatus');
    expect(readbacks).toContain('getInspirationDetailForRecovery');
    expect(readbacks).toContain('const verifyCreate');
    expect(readbacks).toContain('const verifyVote');
    expect(readbacks).toContain('const verifyDelete');
    expect(readbacks).toContain('const verifyPromotion');
    expect(readbacks).toContain('const verifyComment');
    expect(readbacks).not.toMatch(/\b(createInspirition|voteInspiration|deleteInspiration|promoteInspiration|createInspirationComment)\s*\(/);
    expect(page).not.toMatch(/const verify(?:InspirationCreate|VoteState|InspirationDelete|PromotionState|CommentState)\s*=\s*async/);
    expect(page).toContain('useInspirationCreateWorkflow');
    expect(page).not.toContain('const handleCreate = async');
    expect(page).toContain('useInspirationVoteWorkflow');
    expect(page).not.toContain('const handleVote = async');
    expect(page).toContain('useInspirationDeleteWorkflow');
    expect(page).not.toContain('const handleDelete = async');
    expect(page).toContain('useInspirationPromotionWorkflow');
    const deleteWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationDeleteWorkflow.ts'), 'utf8');
    expect(deleteWorkflow).toContain('const handleDelete = async');
    expect(deleteWorkflow).toContain('const verifyInspirationDelete = (id: number) =>');
    expect(page).not.toContain('const handlePromote = async');
    const voteWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationVoteWorkflow.ts'), 'utf8');
    expect(voteWorkflow).toContain('const handleVote = async');
    expect(voteWorkflow).toContain('const verifyVoteState = (id: number) =>');
    const promotionWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationPromotionWorkflow.ts'), 'utf8');
    expect(promotionWorkflow).toContain('const handlePromote = async');
    expect(promotionWorkflow).toContain('const verifyPromotionState = (id: number) =>');
    const commentWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationCommentWorkflow.ts'), 'utf8');
    expect(commentWorkflow).toContain('const handleCommentSubmit = async');
    expect(commentWorkflow).toContain('const verifyCommentState = (inspirationId: number) =>');
    expect(page).toContain('useInspirationCommentWorkflow');
    expect(page).not.toContain('const handleCommentSubmit = async');
    const createWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationCreateWorkflow.ts'), 'utf8');
    expect(createWorkflow).toContain('const handleCreate = async');
    expect(createWorkflow).toContain('const verifyInspirationCreate = () =>');
    expect(createWorkflow).toContain('readStoredInspirationCreate(actorId)');
    expect(page).not.toContain('readStoredInspirationCreate');
    expect(page).toContain('useInspirationDetailWorkflow');
    expect(page).not.toContain('const openDetail = useCallback');
    const detailWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationDetailWorkflow.ts'), 'utf8');
    expect(detailWorkflow).toContain('detailRequestSequence.current');
    expect(detailWorkflow).toContain('readStoredCommentRequest');
    expect(detailWorkflow).toContain('getInspirationDetail(id)');
  });

  it('keeps card rendering separate from inspiration mutation coordination', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Inspirations.tsx'), 'utf8');
    const cards = fs.readFileSync(path.join(projectRoot, 'src/pages/InspirationCardGrid.tsx'), 'utf8');

    expect(page.split('\n').length).toBeLessThanOrEqual(1_650);
    expect(page).toContain('InspirationCardGrid');
    expect(page).not.toContain('inspirations.map((inspiration) =>');
    expect(page).toContain('useInspirationVoteWorkflow');
    expect(page).not.toContain('const handleVote = async');
    expect(page).toContain('useInspirationPromotionWorkflow');
    const deleteWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationDeleteWorkflow.ts'), 'utf8');
    expect(deleteWorkflow).toContain('const handleDelete = async');
    expect(deleteWorkflow).toContain('const verifyInspirationDelete = (id: number) =>');
    expect(page).not.toContain('const handlePromote = async');
    const voteWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationVoteWorkflow.ts'), 'utf8');
    expect(voteWorkflow).toContain('const handleVote = async');
    expect(voteWorkflow).toContain('const verifyVoteState = (id: number) =>');
    const promotionWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationPromotionWorkflow.ts'), 'utf8');
    expect(promotionWorkflow).toContain('const handlePromote = async');
    expect(promotionWorkflow).toContain('const verifyPromotionState = (id: number) =>');
    const commentWorkflow = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationCommentWorkflow.ts'), 'utf8');
    expect(commentWorkflow).toContain('const handleCommentSubmit = async');
    expect(commentWorkflow).toContain('const verifyCommentState = (inspirationId: number) =>');
    expect(cards).toContain('inspirations.map((inspiration) =>');
    expect(cards).toContain('只读核实点赞状态');
    expect(cards).toContain('只读核实转选题状态');
    expect(cards).not.toMatch(/getInspirations\(|createInspiration\(|promoteInspiration\(/);
  });

  it('keeps paginated list reads and actor result isolation in the list hook', () => {
    const page = fs.readFileSync(path.join(projectRoot, 'src/pages/Inspirations.tsx'), 'utf8');
    const listData = fs.readFileSync(path.join(projectRoot, 'src/pages/inspirations/useInspirationListData.ts'), 'utf8');

    expect(page).toContain('useInspirationListData');
    expect(page).not.toMatch(/\bgetInspirations\s*\(/);
    expect(listData).toContain('getInspirations({');
    expect(listData).toContain('requestSequence');
    expect(listData).toContain('currentRequest !== requestSequence.current');
    expect(listData).toContain('setPage(lastPage)');
    expect(listData).toContain('setDisplayedPage(page)');
  });
});
