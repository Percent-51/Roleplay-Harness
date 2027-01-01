export const ST_NATIVE_SYNCHRONOUS_VIEW_REVISION = 'native-direct-synchronous-reasoning-view-r1';
// Fixed ST1.19.0 style.css reasoning visibility selectors. Scope them to the
// existing island; cancel relies on edit_button becoming invisible immediately
// after the original textarea is removed. No whole stock stylesheet is loaded.
export const ST_NATIVE_REASONING_VISIBILITY_SELECTORS = Object.freeze([
  '.mes:not(.reasoning) .mes_reasoning_details',
  '.mes_reasoning_details:not([open]) .mes_reasoning_actions',
  '.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning',
  '.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning_header',
  '.mes_reasoning_details:has(.reasoning_edit_textarea) .mes_reasoning_actions .mes_button:not(.edit_button)',
  '.mes_reasoning_details:not(:has(.reasoning_edit_textarea)) .mes_reasoning_actions .edit_button',
  '.mes_block:has(.edit_textarea):has(.reasoning_edit_textarea) .mes_reasoning_actions',
  '.mes.reasoning:has(.mes_reasoning_details[data-has-content="true"]) .mes_edit_add_reasoning',
  '.mes:has(.mes_reasoning_details .reasoning_edit_textarea) .mes_edit_add_reasoning',
  '.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning_arrow',
  '.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning',
  '.mes_reasoning_details:not([data-has-content="true"]) .mes_reasoning_copy',
  '#chat:not([data-show-hidden-reasoning="true"]) .mes_reasoning_details:not([data-has-content="true"]):not(:has(.reasoning_edit_textarea))',
]);
const stage = '#world-runtime-native-content-stage';
export const ST_NATIVE_REASONING_VIEW_STYLE = `${stage} .mes_reasoning_actions :is(.mes_button,.edit_button){box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-inline-size:32px;min-block-size:32px;cursor:pointer}
${stage} .mes_reasoning_actions :is(.mes_button,.edit_button):focus-visible{outline:2px solid currentColor;outline-offset:2px}
${ST_NATIVE_REASONING_VISIBILITY_SELECTORS.map(selector => `${stage} ${selector}`).join(',\n')}{display:none}`;
const fail = message => { throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) fail('Fixed ST synchronous view anchor missing or repeated');
  return source.replace(before, after);
}

export function addStNativeSynchronousViewStyleCandidate(html) {
  if (!html?.includes('<title>ST execution</title>') || html.includes('world-runtime-native-reasoning-view-style')) {
    fail('Reasoning state style requires the single original execution document');
  }
  return once(html, '</head>', `<style id="world-runtime-native-reasoning-view-style">${ST_NATIVE_REASONING_VIEW_STYLE}</style></head>`);
}

/** Only the fixed, proven synchronous reasoning view handlers use this method.
 * Explicit managed dispatch still records their tasks. Original direct Events
 * retain default prevention, propagation, focus and nested jQuery timing. */
export function projectStNativeSynchronousViewChatSourceCandidate(source) {
  if (!source?.includes('worldRuntimeNativeDirectGate') || source.includes('trackSynchronousView')) {
    fail('Synchronous reasoning view requires the existing single direct observer, not a repeated projection');
  }
  return once(source, '    track(event, operation) {', `    trackSynchronousView(event, operation) {
        const tasks = worldRuntimeWorkEventTasks.get(event.originalEvent ?? event);
        if (tasks) return worldRuntimeWorkEvents.track(event, operation);
        return operation();
    },
    track(event, operation) {`);
}

export function projectStNativeSynchronousViewReasoningSourceCandidate(source) {
  if (!source?.includes('worldRuntimeWorkEvents') || source.includes('trackSynchronousView')) {
    fail('Synchronous reasoning view requires the original reasoning work projection');
  }
  let projected = source;
  // Textarea input is deliberately absent: auto-save calls saveChatDebounced.
  for (const selector of ['.mes_reasoning_details', '.mes_reasoning_header', '.mes_reasoning_copy',
    '.mes_reasoning_edit', '.mes_reasoning_close_all', '.mes_reasoning_edit_cancel']) {
    const prefix = `    $(document).on('click', '${selector}', function (e) {
        return worldRuntimeWorkEvents.track(e, () => {`;
    projected = once(projected, prefix, prefix.replace('worldRuntimeWorkEvents.track(', 'worldRuntimeWorkEvents.trackSynchronousView('));
  }
  // Keep the two original unconditional propagation statements in the same
  // Event even when its persistent operation is rejected by the current gate.
  for (const selector of ['.mes_reasoning_edit_done', '.mes_reasoning_delete']) {
    const prefix = `    $(document).on('click', '${selector}', function (e) {
        return worldRuntimeWorkEvents.track(e, async () => {
        e.stopPropagation();
        e.preventDefault();`;
    projected = once(projected, prefix, `    $(document).on('click', '${selector}', function (e) {
        e.stopPropagation();
        e.preventDefault();
        return worldRuntimeWorkEvents.track(e, async () => {`);
  }
  return projected;
}
