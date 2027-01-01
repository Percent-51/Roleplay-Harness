import { authorStateFieldRules } from './author-state-rules.mjs';
import { mergeStVariables } from '../compatibility/st-shell-semantics.mjs';
import { clone, failure, jsonData, object } from './protocol.mjs';

const encodedString = /JSON\s*(?:编码\s*)?字符串|JSON[- ]encoded\s+string/iu;
const mergeDeclaration = /解析[\s\S]*合并[\s\S]*(?:序列化|stringify)|parse[\s\S]*merge[\s\S]*(?:serializ| stringify)/iu;
const snapshotDeclaration = /完整\s*(?:JSON\s*字符串|快照)|complete\s+(?:JSON\s+string|snapshot)/iu;

function declaresField(paragraph, key) {
  // 原批量声明须明确“值全部为 JSON 字符串”；同段提到普通文本键不授予该键领域语义。
  if (/顶层键[^\n]*值全部[^\n]*JSON\s*(?:编码\s*)?字符串/iu.test(paragraph)) {
    const fieldList = paragraph.split('\n')[1] ?? '';
    return fieldList.split(/[、，,\s。]+/u).includes(key);
  }
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?<![\\w$.-])${escaped}\\s*(?:是|为|[:：]|[（(])\\s*(?:紧凑\\s*)?(?:JSON\\s*(?:编码\\s*)?字符串|JSON[- ]encoded\\s+string)`, 'iu').test(paragraph);
}

/** 原声明拥有边界；不检查值是否“看起来像 JSON”，不使用卡名或键名惯例。 */
export function authorJsonStateDomains(pack) {
  if (!pack.authorState?.enabled || pack.authorState.protocol !== 'merge') return {};
  const scoped = pack.authorState.namespaced;
  const domains = scoped ? Object.fromEntries(pack.authorState.uiTemplates.map(row => [row.id, {}])) : {};
  for (const row of authorStateFieldRules(pack)) {
    // A shared lore mention is not an encoding declaration for every homonym.
    if (scoped && row.source === 'worldbook') continue;
    const fields = scoped ? pack.stateSchema[row.templateId].schema.properties : pack.stateSchema;
    const target = scoped ? domains[row.templateId] : domains;
    const text = typeof row.declaration === 'string' ? row.declaration
      : row.declaration?.description ?? row.declaration?._update_rules ?? '';
    for (const paragraph of text.split(/\n\s*\n/u)) {
      if (!encodedString.test(paragraph)) continue;
      const mode = mergeDeclaration.test(paragraph) ? 'merge' : snapshotDeclaration.test(paragraph) ? 'snapshot' : null;
      if (!mode) continue;
      for (const key of row.keys) {
        if (fields[key].type !== 'string' || typeof row.declaration === 'string' && !declaresField(paragraph, key)) continue;
        const domain = { mode, sourcePath: row.sourcePath, declaration: paragraph };
        target[key] = domain;
      }
    }
  }
  return domains;
}

function decode(value, field, role, domain) {
  if (typeof value !== 'string') throw failure('AUTHOR_JSON_STATE_TYPE', `JSON 领域 ${field} 的 ${role} 必须保持 string`,
    { field, role, rawValue: value, sourcePath: domain.sourcePath });
  let parsed;
  try { parsed = JSON.parse(value); }
  catch (cause) {
    throw failure('AUTHOR_JSON_STATE_PARSE', `JSON 领域 ${field} 的 ${role} 解析失败：${cause.message}`,
      { field, role, rawValue: value, sourcePath: domain.sourcePath, cause });
  }
  jsonData(parsed);
  if (!object(parsed) && !Array.isArray(parsed))
    throw failure('AUTHOR_JSON_STATE_TYPE', `JSON 领域 ${field} 的 ${role} 必须解码为对象或数组`,
      { field, role, rawValue: value, sourcePath: domain.sourcePath });
  return parsed;
}

function missingMembers(before, proposed, path = []) {
  if (!object(before)) return [];
  return Object.entries(before).flatMap(([key, value]) => {
    const parts = [...path, key];
    if (!object(proposed) || !Object.hasOwn(proposed, key)) return [parts];
    return missingMembers(value, proposed[key], parts);
  });
}

/** 仅替换已声明领域的字符串值，通用 merge 的普通字符串语义不变。 */
export function mergeAuthorJsonState(before, patch, domains) {
  const prepared = clone(patch);
  for (const [field, domain] of Object.entries(domains)) {
    if (!Object.hasOwn(patch, field)) continue;
    const previous = decode(before[field], field, 'current', domain);
    const proposed = decode(patch[field], field, 'proposal', domain);
    if (Array.isArray(previous) !== Array.isArray(proposed))
      throw failure('AUTHOR_JSON_STATE_TYPE', `JSON 领域 ${field} 的对象／数组类型不能改变`,
        { field, rawValue: patch[field], sourcePath: domain.sourcePath });
    if (domain.mode === 'snapshot') {
      const missingPaths = missingMembers(previous, proposed);
      if (missingPaths.length) throw failure('AUTHOR_JSON_STATE_INCOMPLETE', `JSON 领域 ${field} 的完整快照缺少成员：${missingPaths.map(path => path.join('.')).join('、')}`,
        { field, missingPaths, rawValue: patch[field], sourcePath: domain.sourcePath, reason: 'incomplete-snapshot' });
    }
    const value = domain.mode === 'merge' && object(previous) ? mergeStVariables(previous, proposed) : proposed;
    prepared[field] = JSON.stringify(value);
  }
  return mergeStVariables(before, prepared);
}

/**
 * 合并前的原提案：把模型给的 stateDelta 原样取成 `{field: jsonText}`（兼容字符串与 `{set}`）。
 * 提交后的净操作永远带补全过的完整字符串，事后无法分辨是谁删的键；归因必须看这一份。
 */
export function authorJsonStateProposal(patch) {
  if (!object(patch)) return {};
  const text = value => typeof value === 'string' ? value
    : value && typeof value === 'object' && typeof value.set === 'string' ? value.set : null;
  return Object.fromEntries(Object.entries(patch).map(([field, value]) => [field, text(value)]).filter(([, value]) => value !== null));
}

