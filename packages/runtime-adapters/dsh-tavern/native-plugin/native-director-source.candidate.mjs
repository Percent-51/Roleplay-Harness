import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DIRECTOR_REQUEST_SOURCE_FILE = 'tavern-plugin/packages/dsh-tavern-stage/lib/module.js';
const replaceOnce = (source, before, after) => {
  if (source.split(before).length !== 2) throw Object.assign(new Error('原导演身份接头源码与准确前像不符'), { code: 'DSHT_NATIVE_DIRECTOR_SOURCE' });
  return source.replace(before, after);
};
export function transformNativeDirectorSource(source) {
  if (source.includes('const nativeDirectorRequest =')) throw Object.assign(new Error('原导演身份接头不能二次叠装'), { code: 'DSHT_NATIVE_DIRECTOR_SOURCE' });
  let out = replaceOnce(source, '  // galgame stage director', `  const nativeDirectorRequest = createNativeDirectorRequest({ runner:backgroundAgentRunner,
    getAgent:id => ctx.get('agents').get(id), getSession:id => ctx.get('sessions').get(id),
    readChatForSession:chatForSession, getActivity:chat => stageDirector.activity(chat),
    inputEventForTurn:directorInputEventForTurn, resolveSessionRoundAnchor:directorRoundAnchor, captureStageTarget:directorStageTarget })
  ctx.provide('tavernNativeDirectorRequest', nativeDirectorRequest.control)
  ctx.effect(() => () => nativeDirectorRequest.dispose(), 'dsh-tavern: dispose native director request scope')
  // galgame stage director`);
  out = replaceOnce(out, '}, runAgent: input => backgroundAgentRunner.run(input),',
    '}, runAgent: input => nativeDirectorRequest.runFromOwner(input, () => backgroundAgentRunner.run(input)),');
  const helper = new URL('./native-director-request.candidate.mjs', import.meta.url).href;
  return `import { createNativeDirectorRequest } from ${JSON.stringify(helper)}
import { inputEventForTurn as directorInputEventForTurn } from '../../../lib/domain/session-turn-input.js'
import { resolveSessionRoundAnchor as directorRoundAnchor } from '../../../lib/domain/round-anchor.js'
import { captureStageTarget as directorStageTarget } from '../../../lib/domain/stage-incremental.js'
` + out;
}
/** Additive cold-loader hook; requires the existing native settlement signal
 * hook for test capture, and leaves that hook and on-disk sources unchanged. */
export function installNativeDirectorSource(sourceRoot, observed = () => {}) {
  const target = pathToFileURL(resolve(sourceRoot, DIRECTOR_REQUEST_SOURCE_FILE)).href;
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url !== target) return result;
    if (result.format !== 'module' || result.source == null) throw new Error('原导演身份接头需要冷 ESM 源码');
    const source = transformNativeDirectorSource(Buffer.isBuffer(result.source) ? result.source.toString('utf8') : String(result.source));
    observed({ file: DIRECTOR_REQUEST_SOURCE_FILE }); return { ...result, source };
  } });
}
