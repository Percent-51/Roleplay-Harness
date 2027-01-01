import { authorJsonStateDomains } from './author-json-state.mjs';

// 只有原声明里同一句既点了这个键、又写明可删除／移除时，才算作者授权的删除。
const deletionLanguage = /删除|移除|删去|delete|remove/iu;

function objectValue(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function proposalValue(patch, field) {
  if (!Object.hasOwn(patch, field)) return null;
  const value = patch[field];
  if (typeof value === 'string') return value;
  return value && typeof value === 'object' && typeof value.set === 'string' ? value.set : null;
}

function declaresDeletion(declaration, key) {
  if (typeof declaration !== 'string') return false;
  return declaration.split(/[。；;\n]/u).some(sentence => sentence.includes(key) && deletionLanguage.test(sentence));
}

/**
 * 只读记录：一次提交里某个 JSON 编码字段的顶层内键变少了，就写清少了哪些键、证据指向哪一类来源。
 * 不拦截、不改状态。
 *
 * 判据是前后状态的观测值，不是作者声明的领域清单。理由：合并本身不删键，只盯声明领域的话，
 * 这条记录在正确代码里永远不可能出现，也就查不到任何东西。真正还会掉键的是未声明合并的
 * JSON 字段（整值替换，模型少写就直接少），以及声明领域被别的路径整体覆写。
 * mode: merge／snapshot 表示作者声明过（取自与合并修复同一来源），undeclared 表示未声明合并。
 * reason: merge-dropped（提案里有这个键，提交后却没有）/ author-declared（作者声明允许删除）/
 * model-omitted（提案没有这个键，也没有作者删除声明）。
 */
export function stateKeyDrift({ pack, before, after, proposal }) {
  const domains = authorJsonStateDomains(pack);
  if (!pack.authorState?.namespaced) return fieldDrift(before, after, proposal, domains);
  return pack.authorState.uiTemplates.flatMap(({ id }) =>
    fieldDrift(before[id], after[id], proposal?.[id], domains[id]).map(row => ({ ...row, field: id + '.' + row.field })));
}

function fieldDrift(before, after, proposal, domains) {
  const patch = proposal ?? {}, rows = [];
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const field of fields) {
    const previous = objectValue(before?.[field]), next = objectValue(after?.[field]);
    if (!previous || !next) continue;
    const lostKeys = Object.keys(previous).filter(key => !Object.hasOwn(next, key));
    if (!lostKeys.length) continue;
    const domain = domains[field];
    const raw = proposalValue(patch, field), proposed = raw === null ? null : objectValue(raw);
    rows.push({ field, mode: domain?.mode ?? 'undeclared', beforeKeys: Object.keys(previous).length, afterKeys: Object.keys(next).length,
      ...(proposed ? { proposalKeys: Object.keys(proposed).length } : {}),
      lostKeys: lostKeys.map(key => {
        const inProposal = Boolean(proposed && Object.hasOwn(proposed, key));
        return { key, inProposal,
          // 未声明合并的字段没有“合并弄丢”这回事，整值替换下少写就是模型少写。
          reason: domain && inProposal ? 'merge-dropped'
            : domain && declaresDeletion(domain.declaration, key) ? 'author-declared' : 'model-omitted' };
      }) });
  }
  return rows;
}
