export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r11-command-cancel';
const drift = () => { throw Object.assign(new Error('Fixed native command cancellation source anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
function once(source, from, to) {
  if (typeof source !== 'string' || source.split(from).length !== 2) drift();
  return source.replace(from, to);
}
export function projectStNativeCommandCancelBindingSourceCandidate(source) {
  if (source?.includes('worldRuntimeCommandsAbortController')) drift();
  let projected = once(source, '      const processor = st.streamingProcessor;\n      const signals =',
    `      const commandSignal = worldRuntimeCommandsAbortController?.signal;
      if (commandSignal && !commandSignal.aborted) worldRuntimeStopScriptExecution();
      const processor = st.streamingProcessor;
      const signals =`);
  projected = once(projected, '      cancellationSignals.push(...signals.filter(signal => signal.aborted));',
    '      cancellationSignals.push(...signals.filter(signal => signal.aborted), ...(commandSignal?.aborted ? [commandSignal] : []));');
  return `import { commandsFromChatInputAbortController as worldRuntimeCommandsAbortController, stopScriptExecution as worldRuntimeStopScriptExecution } from '/scripts/slash-commands.js';\n${projected}`;
}
export function projectStNativeCommandCancelModuleSourcesCandidate(sources) {
  return { ...sources, 'unified-native-binding.mjs': projectStNativeCommandCancelBindingSourceCandidate(sources?.['unified-native-binding.mjs']) };
}
