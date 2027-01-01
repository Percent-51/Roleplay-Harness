import { isDeepStrictEqual } from 'node:util';
import { createAuthorDraftTimeline, createAuthorDraftRollback } from './author-draft-timeline.mjs';
import { decodePointer } from '../../../scripts/creator-document-profile.mjs';
import { check, equalCheckpoint, projectReadContext } from '../../../scripts/creator-project-store.mjs';

/** Original project-owned projection. No new Session, lock, ledger or public path. */
export function createProjectDraftTimeline({ projectRoot, io, sourceDocument, getState, session, assertCurrent = () => {} }) {
  const source = structuredClone(sourceDocument), context = projectReadContext(io, projectRoot);
  function project(state) {
    assertCurrent();
    const savedSource = context.parse('source/document.json');
    check(isDeepStrictEqual(savedSource, source), 'AUTHOR_DRAFT_SCHEMA_CHANGED', '原项目 source 文档已变化，请核对原稿。');
    const current = state.version === 0 ? savedSource : session.exportConfirmed({ expected: state.checkpoint }).document;
    const registry = state.registry.map(row => {
      if (row.consumer?.status !== 'verified') return row;
      let value = current;
      for (const part of decodePointer(row.pointer)) {
        check(value !== null && typeof value === 'object' && Object.hasOwn(value, part),
          'AUTHOR_DRAFT_SCHEMA_CHANGED', '当前确认文档缺少原字段。');
        value = value[part];
      }
      if (Object.hasOwn(row, 'currentValue')) check(isDeepStrictEqual(row.currentValue, value),
        'AUTHOR_DRAFT_SCHEMA_CHANGED', '原状态字段与当前确认文档不同。');
      return { ...row, currentValue: structuredClone(value) };
    });
    const projected = { ...state, registry }, timeline = createAuthorDraftTimeline({ state: projected, sourceDocument: savedSource });
    assertCurrent();
    check(equalCheckpoint(state.checkpoint, session.getState().checkpoint), 'CHECKPOINT_STALE', '读取时间线期间项目已变化。');
    return { projectId: state.projectId, checkpoint: timeline.checkpoint, timeline };
  }
  return Object.freeze({
    async read() { const state = await getState(); return project(state); },
    /** Called only inside the original owner's exclusive/run, using its live state. */
    rollbackInput({ checkpoint, entryId, authorInput }, state = session.getState()) {
      assertCurrent();
      check(equalCheckpoint(checkpoint, state.checkpoint) && checkpoint.projectId === state.projectId,
        'CHECKPOINT_STALE', '回滚不是本项目当前完整检查点。');
      check(state.version > 0 && state.proposal === null && state.status === 'idle' && state.uncertainty === null,
        'AUTHOR_DRAFT_ACTION_PENDING', '请先确认或拒绝当前提案，并核对原作者请求与释放。');
      const { timeline } = project(state);
      return createAuthorDraftRollback({ timeline, state, entryId, authorInput, execution: { state: 'idle' } });
    },
  });
}
