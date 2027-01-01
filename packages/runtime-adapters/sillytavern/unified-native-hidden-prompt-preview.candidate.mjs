export const ST_NATIVE_HIDDEN_PROMPT_PREVIEW_REVISION='native-hidden-prompt-preview-r1';
const anchor=`    promptManager.tryGenerate = () => {
        if (characters[this_chid]) {`;
/** Explicit dedicated-content projection over the single canonical openai.js.
 * Actual Generate/WI and legacy Prompt Manager previews remain original. */
export function projectStNativeHiddenPromptPreviewSourceCandidate(source){
  if(typeof source!=='string'||source.includes('worldRuntimeHiddenPromptPreview')||source.split(anchor).length!==2)
    throw Object.assign(new Error('Original hidden Prompt Manager preview anchor missing or repeated'),{code:'ST_UNIFIED_SOURCE_DRIFT'});
  return source.replace(anchor,`    promptManager.tryGenerate = () => {
        // worldRuntimeHiddenPromptPreview: no stock settings-preview surface in this dedicated document.
        if (new URL(window.location.href).searchParams.get('unifiedExecution') === '1') return Promise.resolve();
        if (characters[this_chid]) {`);
}
