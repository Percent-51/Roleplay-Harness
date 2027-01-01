export const skillError = (code, message) => Object.assign(new Error(message), { code });
export const immutable = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(immutable); Object.freeze(value); } return value;
};
const secretField = /^(?:api[_-]?keys?|authorization|(?:(?:access|refresh)[_-]?)?token|password|(?:client[_-]?)?secret|credentials?|private[_-]?key|(?:local|private|file)?path|directory|cwd|home|__proto__|constructor|prototype)$/i;
export function redactText(text) {
  return String(text).replace(/Bearer\s+[\w.+/=:-]+/gi, '[已脱敏]')
    .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, 'https://[已脱敏]@')
    .replace(/(?:api[_-]?key|(?:access[_-]?)?token|authorization|password|secret)\s*["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi, '[已脱敏]')
    .replace(/\bsk-[a-z0-9_-]{8,}/gi, '[已脱敏]')
    .replace(/(?:file:\/\/\/)?[a-z]:[\\/][^\s"'<>]+|\\\\[^\s"'<>]+|\/(?:Users|home|root|tmp|var|etc|private|mnt)\/[^\s"'<>]+/gi, '[私有路径]')
    .replace(/[^\s"'<>]+/g, token => {
      if (!token.includes('%')) return token;
      let decoded = token; try { decoded = decodeURIComponent(decodeURIComponent(token)); } catch { return token; }
      return /[a-z]:[\\/]|file:\/\/|Bearer\s|(?:api[_-]?key|token)\s*[:=]/i.test(decoded) ? '[已脱敏]' : token;
    });
}
/** JSON projection; never exposes credentials, local paths or executable values to model tools. */
export function sanitizeSkillData(input) {
  const seen = new Set();
  const visit = value => {
    if (typeof value === 'string') return redactText(value);
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (!value || typeof value !== 'object' || seen.has(value) || !Array.isArray(value) &&
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw skillError('SKILL_JSON', '工具仅接受无循环的公开 JSON 数据');
    seen.add(value);
    const result = Array.isArray(value) ? value.map(visit) : Object.fromEntries(Object.entries(value)
      .filter(([key]) => !secretField.test(key)).map(([key, child]) => [key, visit(child)]));
    seen.delete(value); return result;
  };
  return visit(input);
}
function validateDraft(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.regex ?? []) || !Array.isArray(input.statusTemplates ?? []) ||
    input.variableDefinitions !== undefined && (!input.variableDefinitions || typeof input.variableDefinitions !== 'object' || Array.isArray(input.variableDefinitions)))
    throw skillError('SKILL_DRAFT', '草稿须提供 regex、statusTemplates 与 variableDefinitions');
  for (const key of ['regex', 'statusTemplates']) {
    const ids = new Set(); for (const row of input[key] ?? []) {
      if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) || typeof row[key === 'regex' ? 'pattern' : 'html'] !== 'string')
        throw skillError('SKILL_DRAFT', '规则/模板须有唯一 ID 与正文');
      ids.add(row.id);
    }
  }
  return structuredClone(input);
}
const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function nestedRepeatRisk(pattern) {
  const groups = []; let escaped = false, characterClass = false;
  const repeat = char => char === '+' || char === '*' || char === '{';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (char === '[') { characterClass = true; continue; }
    if (char === ']' && characterClass) { characterClass = false; continue; }
    if (characterClass) continue;
    if (char === '(') groups.push({ repeated: false });
    else if (char === ')') {
      const group = groups.pop();
      if (group?.repeated && repeat(pattern[index + 1])) return true;
      if (groups.length && (group?.repeated || repeat(pattern[index + 1]))) groups.at(-1).repeated = true;
    } else if (groups.length && repeat(char)) groups.at(-1).repeated = true;
  }
  return false;
}
function templateCheck(html, definitions) {
  const issues = [], stack = []; let ambiguous = false;
  // Comments and raw-text bodies are not parsed as markup; scripts are never executed here.
  const markup = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const references = new Set();
  for (const match of markup.matchAll(/<\s*(\/?)\s*([a-z][\w:-]*)\b[^>]*>|{{\s*([^{}]*?)\s*}}/gi)) {
    if (match[2]) {
      const tag = match[2].toLowerCase();
      if (match[1]) {
        if (stack.at(-1)?.kind === 'html' && stack.at(-1).name === tag) stack.pop();
        else { ambiguous = true; issues.push({ code: 'HTML_MISMATCH', evidence: tag }); }
      } else if (!voidTags.has(tag) && !/\/\s*>$/.test(match[0])) stack.push({ kind: 'html', name: tag });
      continue;
    }
    const value = match[3].trim();
    if (/^#(?:if|each)\s+[a-zA-Z_]\w*(?:\.\w+)*$/.test(value)) {
      const [kind, variable] = value.slice(1).split(/\s+/); stack.push({ kind: 'macro', name: kind }); references.add(variable);
    } else if (value.startsWith('/')) {
      if (stack.at(-1)?.kind === 'macro' && stack.at(-1).name === value.slice(1)) stack.pop(); else { ambiguous = true; issues.push({ code: 'MACRO_MISMATCH', evidence: value }); }
    } else if (value === 'else') { if (stack.at(-1)?.kind !== 'macro') { ambiguous = true; issues.push({ code: 'MACRO_MISMATCH', evidence: value }); } }
    else if (/^[a-zA-Z_]\w*(?:\.\w+)*$/.test(value)) references.add(value);
    else { ambiguous = true; issues.push({ code: 'MACRO_EXPRESSION', evidence: value }); }
  }
  for (const match of markup.matchAll(/{{\s*([a-zA-Z_]\w*(?:\.\w+)*)\s*}}/g)) references.add(match[1]);
  if ((html.match(/{{/g)?.length ?? 0) !== (html.match(/}}/g)?.length ?? 0)) { ambiguous = true; issues.push({ code: 'MACRO_UNCLOSED', evidence: '宏分隔符不成对' }); }
  for (const key of references) {
    const parts = key.split('.'); let definition = definitions[parts.shift()], missing = !definition;
    for (const part of parts) {
      if (definition?.properties && !Object.hasOwn(definition.properties, part)) { missing = true; break; }
      definition = definition?.properties?.[part];
    }
    if (missing) { ambiguous = true; issues.push({ code: 'VARIABLE_MISSING', evidence: key }); }
  }
  const tags = stack.filter(row => row.kind === 'html'), macros = stack.filter(row => row.kind === 'macro');
  if (tags.length) issues.push({ code: 'HTML_UNCLOSED', evidence: tags.map(row => row.name).join(', ') });
  if (macros.length) issues.push({ code: 'MACRO_UNCLOSED', evidence: macros.map(row => row.name).join(', ') });
  return { issues, ambiguous, suffix: [...stack].reverse().map(row => row.kind === 'html' ? `</${row.name}>` : `{{/${row.name}}}`).join('') };
}

export function diagnoseAndProposeRepair({ logs = [], draft, permission = 'ask_all' } = {}) {
  if (!['ask_all', 'tiered', 'auto_draft'].includes(permission)) throw skillError('SKILL_PERMISSION', '草稿许可档位无效');
  const original = validateDraft(draft), publicLogs = sanitizeSkillData(logs), diagnostics = [], edits = [];
  const regex = structuredClone(original.regex ?? []), templates = structuredClone(original.statusTemplates ?? []);
  const add = (code, id, evidence, certainty = 'observed') => diagnostics.push({ code, id, evidence: redactText(evidence), certainty });
  for (const rule of regex) {
    if (rule.enabled === false) continue;
    let broken = false;
    if (rule.pattern.length > 100_000) { add('REGEX_TOO_LARGE', rule.id, '正则超出诊断长度预算'); broken = true; }
    else {
      try { new RegExp(rule.pattern, rule.flags ?? ''); }
      catch { add('REGEX_INVALID', rule.id, '无法按 JavaScript RegExp 语法编译'); broken = true; }
      if (nestedRepeatRisk(rule.pattern)) {
        add('REGEX_BACKTRACK_RISK', rule.id, '重复分组内仍含重复量词，建议隔离验证', 'risk'); broken = true;
      }
      if (/[gy]/.test(rule.flags ?? '') && /^(?:\^?\$?|\^?(?:\.[*?]|[a-zA-Z]\*|\([^)]*\)\*)\$?)$/.test(rule.pattern)) {
        add('REGEX_EMPTY_LOOP_RISK', rule.id, '全局/粘连匹配可能为空，手工 exec 循环须推进游标', 'risk'); broken = true;
      }
    }
    if (broken) { edits.push({ field: 'regex', itemId: rule.id, before: rule.enabled ?? true, after: false, operation: 'disable' }); rule.enabled = false; }
  }
  for (const template of templates) {
    if (template.enabled === false) continue;
    const result = templateCheck(template.html, original.variableDefinitions ?? {});
    for (const issue of result.issues) add(issue.code, template.id, issue.evidence);
    if (!result.issues.length) continue;
    if (result.ambiguous) { edits.push({ field: 'statusTemplates', itemId: template.id, before: template.enabled ?? true, after: false, operation: 'disable' }); template.enabled = false; }
    else { const before = template.html; template.html += result.suffix; edits.push({ field: 'statusTemplates', itemId: template.id, before, after: template.html, operation: 'close' }); }
  }
  for (const event of Array.isArray(publicLogs) ? publicLogs : []) {
    const message = typeof event === 'string' ? event : typeof event?.message === 'string' ? event.message : '';
    const missing = message.match(/(?:ReferenceError:\s*([a-zA-Z_]\w*)\s+is not defined|missing variable\s*[:=]\s*([a-zA-Z_]\w*))/i);
    if (missing && !Object.hasOwn(original.variableDefinitions ?? {}, missing[1] ?? missing[2]))
      add('VARIABLE_MISSING', 'runtime', missing[1] ?? missing[2]);
    if (event?.kind === 'variable_missing') add('VARIABLE_MISSING', 'runtime', event.key ?? '未提供变量键');
    if (event?.kind === 'variable_out_of_bounds') {
      const definition = original.variableDefinitions?.[event.key];
      if (!definition) add('VARIABLE_MISSING', 'runtime', event.key ?? '未提供变量键');
      else if (typeof event.value === 'number' && (event.value < (definition.min ?? -Infinity) || event.value > (definition.max ?? Infinity)))
        add('VARIABLE_OUT_OF_BOUNDS', 'runtime', `${event.key}=${event.value} 超出已声明范围；保留硬账本并检查原动作`);
    }
  }
  const changes = [];
  if (edits.some(row => row.field === 'regex')) changes.push({ id: 'regex', value: regex });
  if (edits.some(row => row.field === 'statusTemplates')) changes.push({ id: 'statusTemplates', value: templates });
  const changedRules = edits.filter(row => row.field === 'regex').length;
  const highImpact = changedRules >= 2 && changedRules >= Math.ceil(regex.length / 2);
  const proposal = changes.length ? { summary: `隔离 ${changedRules} 条异常正则，修复/隔离 ${edits.filter(row => row.field === 'statusTemplates').length} 个状态模板`, changes } : null;
  if (proposal && JSON.stringify(sanitizeSkillData(proposal)) !== JSON.stringify(proposal))
    throw skillError('SKILL_PRIVATE_DRAFT', '提案涉及含私有数据的草稿字段，请先明确脱敏副本；不会静默改写字段');
  return immutable(sanitizeSkillData({ draftOnly: true, diagnostics, logs: publicLogs, proposal, diff: edits,
    permission: { mode: permission, highImpact, requiresApproval: Boolean(proposal) && (permission === 'ask_all' || permission === 'tiered' && highImpact) } }));
}

export async function submitRepairProposal({ result, tools } = {}) {
  if (result?.target === 'original' || result?.overwriteOriginal || result?.proposal?.target === 'original' || result?.proposal?.overwriteOriginal || result?.draftOnly !== true)
    throw skillError('SKILL_ORIGINAL_FORBIDDEN', '技能仅可提交草稿修复提案');
  if (!result.proposal) return { status: 'no_changes' };
  if (typeof tools?.propose_card !== 'function') throw skillError('SKILL_TOOL_BINDING', '须在原 Agent 工具生命周期内提交修复');
  return tools.propose_card(structuredClone(result.proposal));
}
