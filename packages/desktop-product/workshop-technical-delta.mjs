import { isDeepStrictEqual } from 'node:util';
import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const prose = new Set(['name','title','description','personality','scenario','premise','first_mes','mes_example',
  'creator_notes','alternate_greetings','openings','profile','summary','text','content']);
const protocol = /<%|<\/?(?:script|style|button|iframe|html|div|UpdateVariable|ui_template_updates|JSONPatch)\b|\{\{(?!\s*(?:user|char)\s*\}\})|\bmvu_submit_update\b|\[InitVar\]/iu;
const executable = /^(?:extensions|uiTemplates|displayRules|stateSchema|openingStates|ui|rules|variableSchema|scripts|regexScripts|regex_scripts)$/;

// Compare the actual source tree after field mapping and decoding block paths.
export function technicalDelta(before, after, path = []) {
  if (isDeepStrictEqual(before,after)) return false;
  const key = path.at(-1);
  if (executable.test(key)) return true;
  if (['character_book','worldbook'].includes(key)) {
    const entries = value => Array.isArray(value) ? value : value?.entries;
    for (const [slot,entry] of Object.entries(entries(after) ?? {})) {
      const prior = entries(before)?.[slot];
      if (/\[(?:initvar|mvu_update|schema|variables?)\]/i.test(entry?.comment ?? entry?.name ?? '') &&
          !isDeepStrictEqual(prior,entry)) return true;
    }
  }
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    if (Array.isArray(before) !== Array.isArray(after)) return true;
    return [...new Set([...Object.keys(before),...Object.keys(after)])].some(k => technicalDelta(before[k],after[k],[...path,k]));
  }
  if (key === 'creator_notes') return false;
  if (['alternate_greetings','openings'].includes(key))
    return [before,after].some(value => value != null && (!Array.isArray(value) ||
      value.some(item => typeof item !== 'string' || protocol.test(item))));
  if (path.includes('character_book') || path.includes('worldbook')) {
    if (!['content','text'].includes(key)) return true;
  }
  if (!prose.has(key) && !['alternate_greetings','openings'].includes(path.at(-2))) return true;
  return [before,after].some(value => value != null && (typeof value !== 'string' || protocol.test(value)));
}

function checkScript(text) {
  let tree;
  try { tree = parse(text, { ecmaVersion:'latest',sourceType:'module' }); }
  catch { throw hostError('AGENT_TECH_VALIDATION_REQUIRED','新增脚本无法静态解析，请修订后重验。'); }
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration' ||
        (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source ||
        node.type === 'Identifier' && node.name === 'require')
      throw hostError('AGENT_TECH_VALIDATION_REQUIRED','工坊脚本不得引入未登记的模块。');
    for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
  }
}

export function checkGeneratedScripts(before, after, path = []) {
  if (before === after) return;
  if (after && typeof after === 'object') {
    for (const [key,value] of Object.entries(after)) checkGeneratedScripts(before?.[key],value,[...path,key]);
  } else if (typeof after === 'string') {
    if (path.some(k => ['scripts','TavernHelper_scripts'].includes(k)) && ['content','code','source'].includes(path.at(-1)) ||
        ['script','javascript'].includes(path.at(-1))) checkScript(after);
    for (const match of after.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (/\bsrc\s*=/i.test(match[1])) throw hostError('AGENT_TECH_VALIDATION_REQUIRED','工坊不得引入未登记的外部脚本。');
      if (!/\btype\s*=\s*['"]application\/json['"]/i.test(match[1])) checkScript(match[2]);
    }
  }
}
