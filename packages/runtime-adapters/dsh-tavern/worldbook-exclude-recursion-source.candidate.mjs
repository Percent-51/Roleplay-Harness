import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const WORLDBOOK_RESOURCE_FILE = 'tavern-plugin/lib/domain/worldbook-resource.js';
const replacements = [
  ["extensionValue(entry, ['exclude_recursion'], false) === true",
    "extensionValue(entry, ['exclude_recursion', 'excludeRecursion'], false) === true"],
  ["['excludeRecursion', ['exclude_recursion']]",
    "['excludeRecursion', ['exclude_recursion', 'excludeRecursion']]"],
];
const occurrences = (source, value) => source.split(value).length - 1;

/** Preserve the canonical key's precedence, including an explicit false edit. */
export function transformWorldbookExcludeRecursion(source) {
  const text = String(source);
  if (replacements.every(([before, after]) => occurrences(text, before) === 0 && occurrences(text, after) === 1)) return text;
  if (!replacements.every(([before, after]) => occurrences(text, before) === 1 && occurrences(text, after) === 0)) {
    throw Object.assign(new Error('固定 Tavern 世界书递归字段读取位置不匹配'), { code: 'DSHT_WORLDBOOK_EXCLUDE_RECURSION_SOURCE' });
  }
  return replacements.reduce((value, [before, after]) => value.replace(before, after), text);
}

/** Install before the first native import; keep its original URL and dependencies. */
export function installWorldbookExcludeRecursionSource(sourceRoot, observed = () => {}) {
  const target = pathToFileURL(resolve(sourceRoot, WORLDBOOK_RESOURCE_FILE)).href;
  return registerHooks({ load(url, context, nextLoad) {
    const value = nextLoad(url, context);
    if (url !== target) return value;
    if (value.format !== 'module' || value.source == null) throw new Error('世界书资源须由原生 ESM 模块加载');
    const source = transformWorldbookExcludeRecursion(Buffer.isBuffer(value.source) ? value.source.toString('utf8') : value.source);
    observed({ module: WORLDBOOK_RESOURCE_FILE, contract: 'dsh-worldbook-exclude-recursion@1' });
    return { ...value, source };
  } });
}
