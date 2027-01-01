import { activeHelperScripts } from './helper-read-projection.mjs';
import { tokenizer } from '../compatibility/st-compat/vendor/acorn.mjs';

// The prompt sandbox does not share global objects with the author's display frame.
// Inspect executable EJS tags only. Quoted examples and comments are not calls.
function inspectTemplate(text, source, uses, unresolved) {
  for (const match of text.matchAll(/<%([_#%=-]?)([\s\S]*?)[_-]?%>/g)) {
    if (['#', '%'].includes(match[1])) continue;
    try {
      const tokens = [...tokenizer(match[2], { ecmaVersion: 'latest' })];
      for (let i = 0; i < tokens.length; i++) {
        const global = tokens[i], namespace = tokens[i+2], member = tokens[i+4];
        if (global.type.label !== 'name' || global.value !== 'globalThis' || tokens[i+1]?.type.label !== '.' ||
          !['MvuHelper', 'LogicEngine'].includes(namespace?.value) || tokens[i+3]?.type.label !== '.' ||
          member?.type.label !== 'name' || tokens[i+5]?.type.label !== '(') continue;
        const id = `globalThis.${namespace.value}.${member.value}`;
        if (!uses.has(id)) uses.set(id, new Set());
        uses.get(id).add(source);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      unresolved.add(source);
    }
  }
}

/** Static inventory, not a grant. Run at intake or explicit inspection, never per turn. */
export function projectDependencyHealth(pack) {
  const matched = [{ kind: 'card', count: 1 }], issues = [];
  const entries = pack.stCompatibility?.worldbook.entries ?? pack.worldbook;
  matched.push({ kind: 'worldbook', count: entries.length, candidates: pack.worldbook.length });
  for (const book of pack.externalWorldbooks ?? []) matched.push({ kind: 'externalWorldbook', file: book.file,
    mode: book.mode ?? 'append', count: book.entryIds.length });
  for (const warning of pack.importWarnings ?? []) if (warning.code === 'CARD_WORLDBOOK_MISSING') {
    issues.push({ code: warning.code, severity: 'review', file: warning.file, reason: `未提供配套世界书 ${warning.file}，当前使用内嵌内容。` });
  }
  const scripts = activeHelperScripts(pack);
  for (const [kind, count] of [['uiTemplate', pack.ui.author_templates?.length], ['regex', pack.displayRules?.length],
    ['state', Object.keys(pack.stateSchema).length], ['openingState', pack.openingStates?.filter(Boolean).length],
    ['helperScript', scripts.length]]) if (count) matched.push({ kind, count });
  if (scripts.length) issues.push({ code: 'HELPER_RUNTIME_REVIEW', severity: 'review',
    reason: '已收录作者脚本，仍需核对脚本授权、所需接口与实际运行环境。' });
  if (pack.authorState?.enabled) matched.push({ kind: 'authorState', mode: pack.authorState.protocol });
  for (const row of pack.adaptation ?? []) if (['initvar-parse', 'opening-update'].includes(row.kind)) {
    issues.push({ code: 'OPENING_INIT_INVALID', severity: 'review', sources: [row.sourcePath], reason: row.reason });
  }
  const uses = new Map(), unresolved = new Set();
  let templates = 0;
  for (const row of pack.worldbook) {
    if (!row.text.includes('<%')) continue;
    templates++;
    inspectTemplate(row.text, row.id, uses, unresolved);
  }
  if (templates) matched.push({ kind: 'ejs', count: templates });
  for (const [capability, sources] of uses) issues.push({ code: 'EJS_HELPER_UNAVAILABLE', severity: 'blocked', capability,
    sources: [...sources], reason: capability === 'globalThis.MvuHelper.rollPool'
      ? '缺少作者扩展的生成级骰池与后续结算回执，无法用一次随机数代替。'
      : `提示模板的独立执行环境未提供 ${capability}，调用该接口时无法继续。` });
  if (unresolved.size) issues.push({ code: 'EJS_STATIC_REVIEW', severity: 'review', sources: [...unresolved],
    reason: '部分模板无法静态核对，需用作者实际环境验证。' });
  return { status: issues.some(i => i.severity === 'blocked') ? 'blocked' : issues.length ? 'review' : 'matched', matched, issues };
}
