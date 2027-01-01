import { createOriginalExecutionPresentation } from './execution-presentation.candidate.mjs';

/** Same execution takeover as original viewers/stage. An editor is never
 * silently cancelled by the text-mode exit or native save barrier. */
export function createBodyEditorExecutionPresentation({ editor, ...input }) {
  const original = createOriginalExecutionPresentation(input);
  const isEditing = () => {
    const value = editor?.getSnapshot();
    return !!(value?.panel || value?.draftFailure || value?.draftPending);
  };
  function inspect() {
    const value = original.inspect(), active = isEditing();
    return { active: value.active || active, revision: JSON.stringify([value.revision, active]) };
  }
  function guard() {
    if (isEditing()) throw Object.assign(new Error('请先保存或取消编辑，并确认输入已恢复'), { code: 'DSHT_BODY_EDITOR_OPEN' });
  }
  return { inspect,
    async exit(expected) {
      if (inspect().revision !== expected) throw new Error('DSHT_PRESENTATION_STALE');
      guard(); const state = original.inspect(); return original.exit(state.revision);
    },
    async closeForSave() { guard(); return original.closeForSave(); },
    dispose: () => original.dispose(),
  };
}
