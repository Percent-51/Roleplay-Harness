import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MVU_SIGNAL_SOURCE_FILE = 'tavern-plugin/lib/domain/mvu-settlement-engine.js';
const before = '      sessionId: snapshot.sessionId,\n      turn: turnNumber,';
const after = '      sessionId: snapshot.sessionId,\n      signal,\n      turn: turnNumber,';

/** Preserve the original task cancellation on provider and durable-redelivery
 * paths, as on the original first model and auxiliary paths. */
export function transformNativeMvuSettlementSignalSource(file, source) {
  if (file !== MVU_SIGNAL_SOURCE_FILE) throw new TypeError('不是原MVU取消接头目标');
  if (typeof source !== 'string' || source.includes(after) || source.split(before).length !== 2) {
    throw Object.assign(new Error('原MVU取消接头源码与准确前像不符或已叠装'), { code: 'DSHT_NATIVE_MVU_SIGNAL_SOURCE' });
  }
  return source.replace(before, after);
}

/** Install before the original MVU engine's first import, on the same native
 * module URL. Independent of the existing automatic-settlement scope hook. */
export function installNativeMvuSettlementSignalSource(sourceRoot, observed = () => {}) {
  const target = pathToFileURL(resolve(sourceRoot, MVU_SIGNAL_SOURCE_FILE)).href;
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url !== target) return result;
    if (result.format !== 'module' || result.source == null) throw new Error('原MVU取消接头需要冷 ESM 源码');
    const source = transformNativeMvuSettlementSignalSource(MVU_SIGNAL_SOURCE_FILE,
      Buffer.isBuffer(result.source) ? result.source.toString('utf8') : String(result.source));
    observed({ file: MVU_SIGNAL_SOURCE_FILE });
    return { ...result, source };
  } });
}
