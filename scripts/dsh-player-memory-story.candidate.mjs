import { isAbsolute, join, relative, sep } from 'node:path';
import { resolvePlayerMemoryColdStorySelection } from '../packages/runtime-adapters/dsh-tavern/unified-play/index-player-memory-cold.candidate.mjs';
import { dshPlayerMemoryStoryNativePatch } from './dsh-memory-config.mjs';

const duplicate = /^\s*(?:-\s*)?id:\s*["']?roleplay-harness-(?:unified-play|native-bridge)["']?\s*$/m;
const fail = message => Object.assign(new TypeError(message), { code: 'DSHT_PLAYER_MEMORY_COLD_INPUT' });
const absolute = value => typeof value === 'string' && isAbsolute(value);
const inControl = (root, file) => {
  if (!absolute(file)) return false;
  const id = relative(join(root, 'control'), file);
  return !!id && !isAbsolute(id) && id !== '..' && !id.startsWith(`..${sep}`);
};

/** Trusted build-time plan only. The original launcher still owns writes and shutdown. */
export async function planDshPlayerMemoryStory({ third, frozenGalRoot, previousNativePatch, nativeProfilePatch,
  nativeFinalAgentLoopOverride, nativeMutationGraphOverride, nativeLlmDispatchOverride } = {}) {
  if (!third || !['sourceRoot', 'instanceRoot', 'runtimeRoot'].every(key => absolute(third[key]))
    || !Number.isInteger(third.port) || third.port < 1 || third.port > 65535 || third.memory?.enabled !== true
    || typeof previousNativePatch !== 'string' || !previousNativePatch.trim() || !absolute(nativeProfilePatch)
    || !inControl(third.instanceRoot, nativeFinalAgentLoopOverride) || !inControl(third.instanceRoot, nativeMutationGraphOverride)
    || !inControl(third.instanceRoot, nativeLlmDispatchOverride)) {
    throw fail('Expected one opted-in owned third instance and all three original cold descriptors');
  }
  if (duplicate.test(previousNativePatch)) {
    throw fail('The preceding model overlay must not install or configure another native Story or bridge');
  }
  const selection = await resolvePlayerMemoryColdStorySelection({ frozenGalRoot });
  const nativeText = `${previousNativePatch}\n${dshPlayerMemoryStoryNativePatch(third, selection.frozenGalRoot)}`;
  const options = Object.freeze({ sourceRoot: third.sourceRoot, instanceRoot: third.instanceRoot, runtimeRoot: third.runtimeRoot,
    port: third.port, nativeProfilePatch, nativeFinalAgentLoopOverride, nativeMutationGraphOverride, nativeLlmDispatchOverride,
    nativeBridgeModule: selection.nativePluginModuleUrl,
    unifiedNativeReady: true, nativeFinalWriterReady: true, nativeMemoryControlReady: true });
  return Object.freeze({ selection, nativeText, options });
}
