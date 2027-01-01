import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const replaceOnce = (source, before, after) => {
  if (source.split(before).length !== 2) throw Object.assign(new Error('原自动结算接头源码与准确前像不符'), { code: 'DSHT_NATIVE_SETTLEMENT_SOURCE' });
  return source.replace(before, after);
};
export const SETTLEMENT_SOURCE_FILES = Object.freeze(['tavern-plugin/lib/index.js',
  'tavern-plugin/lib/background-agent-sessions.js', 'tavern-plugin/lib/domain/plain-settlement-engine.js',
  'tavern-plugin/lib/domain/mvu-background-settlement.js']);

export function transformNativeSettlementSource(file, source) {
  const markers = ['  let nativeSettlementScope', '  const requestSignals = new Map()', '      operationId: taskRun.operationId,',
    'onPersistentSessionReady: input.onPersistentSessionReady, operationId: input.operationId,'];
  if (SETTLEMENT_SOURCE_FILES.includes(file) && source.includes(markers[SETTLEMENT_SOURCE_FILES.indexOf(file)]))
    throw Object.assign(new Error('原自动结算接头不能二次叠装'), { code: 'DSHT_NATIVE_SETTLEMENT_SOURCE' });
  if (file === SETTLEMENT_SOURCE_FILES[2]) return replaceOnce(source, "      task: 'settlement',", "      task: 'settlement',\n      operationId: taskRun.operationId,");
  if (file === SETTLEMENT_SOURCE_FILES[3]) {
    const before = 'onPersistentSessionReady: input.onPersistentSessionReady,';
    if (source.split(before).length !== 3) throw Object.assign(new Error('原MVU的两个结算绑定接头不匹配'), { code: 'DSHT_NATIVE_SETTLEMENT_SOURCE' });
    return source.replaceAll(before, before + ' operationId: input.operationId,');
  }
  if (file === SETTLEMENT_SOURCE_FILES[1]) {
    let out = replaceOnce(source, '  const requestContexts = new Map()', '  const requestContexts = new Map()\n  const requestSignals = new Map()');
    out = replaceOnce(out, '    activeSessions.add(traceSessionId)', '    activeSessions.add(traceSessionId)\n    requestSignals.set(traceSessionId, input.signal)');
    out = replaceOnce(out, '      activeSessions.delete(traceSessionId)', '      activeSessions.delete(traceSessionId)\n      requestSignals.delete(traceSessionId)');
    return replaceOnce(out, 'activeRequestContext: id => activeSessions.has(str(id)) ? requestContext(id) : null,',
      'activeRequestContext: id => activeSessions.has(str(id)) ? requestContext(id) : null, activeRequestSignal: id => activeSessions.has(str(id)) ? requestSignals.get(str(id)) : null,');
  }
  if (file !== SETTLEMENT_SOURCE_FILES[0]) throw new TypeError('不是原自动结算接头目标');
  let out = replaceOnce(source, "  const settlementJobs = createSettlementJobs({ run: (...args) => wholeReads.scope('结算', () => settlementRun.runCycle(...args)), onSettled: (...args) => settlementRun.onSettled(...args) })",
    "  let nativeSettlementScope\n  const settlementJobs = createSettlementJobs({ run: (chatId, signal) => nativeSettlementScope.runAutomatic(chatId, signal, () => wholeReads.scope('结算', () => settlementRun.runCycle(chatId, signal))), onSettled: (...args) => settlementRun.onSettled(...args) })");
  out = replaceOnce(out, '  const overflowingCompactions = new Set()', `  nativeSettlementScope = createNativeSettlementScope({ backgroundAgentRunner,
    getAgent: id => agentRegistry.get(id), getSession: id => sessionStore.get(id) || agentRegistry.get(id)?.session,
    readChat, readChatForSession: chatForSession, inputEventForTurn, resolveSessionRoundAnchor })
  ctx.provide('tavernNativeSettlementScope', nativeSettlementScope)
  const overflowingCompactions = new Set()`);
  out = replaceOnce(out, '    queueBackground: queueSettlement,', '    queueBackground: chatId => nativeSettlementScope.fromForeground(chatId, () => queueSettlement(chatId)),');
  const helper = new URL('./native-settlement-scope.candidate.mjs', import.meta.url).href;
  return `import { createNativeSettlementScope } from ${JSON.stringify(helper)}\nimport { resolveSessionRoundAnchor } from './domain/round-anchor.js'\nimport { inputEventForTurn } from './domain/session-turn-input.js'\n` + out;
}

/** Opt-in cold loader; original modules retain location and relative imports.
 * It neither mutates a native installation nor registers an HTTP method. */
export function installNativeSettlementSource(sourceRoot, observed = () => {}) {
  const targets = new Map(SETTLEMENT_SOURCE_FILES.map(file => [pathToFileURL(resolve(sourceRoot, file)).href, file]));
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context), file = targets.get(url);
    if (!file) return result;
    if (result.format !== 'module' || result.source == null) throw new Error('原自动结算接头需要冷 ESM 源码');
    const source = transformNativeSettlementSource(file, Buffer.isBuffer(result.source) ? result.source.toString('utf8') : String(result.source));
    observed({ file }); return { ...result, source };
  } });
}
