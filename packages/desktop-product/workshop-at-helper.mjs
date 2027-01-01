import { isDeepStrictEqual } from 'node:util';
import { hostError, object } from './batch1-02-host-support.mjs';
import { validateOriginalHelper } from '../agent-tavern-runtime/helper-read-projection.mjs';

const invalid = () => hostError('NATIVE_EDIT_TYPE','请提供带稳定 ID 的脚本数组和有类型的初始变量对象');
export function mergeAtHelper(before, card, { helperScripts, initVars }) {
  const original = before.originalHelper;
  const incoming = card.originalHelper;
  if (incoming !== undefined && !object(incoming)) throw invalid();
  if (!original && !incoming && helperScripts === undefined && initVars === undefined) return card;
  for (const [field,patch] of [['scripts',helperScripts],['character',initVars]]) {
    if (patch !== undefined && incoming?.[field] !== undefined && !isDeepStrictEqual(incoming[field],original?.[field])
      && !isDeepStrictEqual(incoming[field],patch)) throw hostError('NATIVE_EDIT_CONFLICT','同一组 Helper 数据有两份不同修改');
  }
  const result = { scripts:[], character:{}, ...original, ...incoming };
  if (initVars !== undefined) result.character = initVars;
  if (helperScripts !== undefined) result.scripts = helperScripts;
  if (!Array.isArray(result.scripts)) throw invalid();
  const byId = new Map(original?.scripts.map(row=>[row.id,row]));
  result.scripts = result.scripts.map(row=>{
    if (!object(row) || row.enabled !== undefined && typeof row.enabled !== 'boolean'
      || row.disabled !== undefined && typeof row.disabled !== 'boolean') throw invalid();
    return { ...byId.get(row.id), ...row };
  });
  try { validateOriginalHelper(result); }
  catch { throw invalid(); }
  return { ...card, originalHelper:result };
}
