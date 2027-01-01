import { narrativeSentences } from './sentences.mjs';
import { localPublicationConflicts } from './local-checks.mjs';

export const PUBLICATION_CHECKS = ['knowledge', 'obedience', 'ledger', 'promise', 'register', 'spoiler', 'consistency', 'setting'];
const copy = value => structuredClone(value);

/** 引号和说话人是句外叙事结构，压掉台词内容时仍须保留。 */
function quotedStructure(text, sentences) {
  const openings = new Map([['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"']]);
  const stack = [], retained = new Set();
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      let backslashes = 0;
      for (let previous = index - 1; previous >= 0 && text[previous] === '\\'; previous--) backslashes++;
      if (backslashes % 2) continue;
    }
    if (stack.at(-1)?.closing === character) {
      const opening = stack.pop();
      retained.add(opening.index); retained.add(index);
      const sentence = sentences.find(row => row.start <= opening.index && opening.index < row.end);
      const prefix = text.slice(sentence.start, opening.index);
      if (/^[^“”‘’「」『』"\n]*(?:说|问|答|道|喊|回应|解释|补充|表示|说道|问道|答道|said|asked|replied)[：:，,\s]*$/u.test(prefix))
        for (let position = sentence.start; position < opening.index; position++) retained.add(position);
    } else if (openings.has(character)) stack.push({ index, closing: openings.get(character) });
  }
  return retained;
}

/** 未声明时不增加字段、调用或默认规则；声明坏了也仅留审计，不拒载。 */
export function publicationDeclaration(pack, { runtimeId } = {}) {
  const expressions = (pack.characters ?? []).flatMap(actor => actor.expressionRules?.forbiddenExpressions === undefined ? []
    : [{ actorId: actor.id, terms: actor.expressionRules.forbiddenExpressions }]);
  if (pack.publicationGuard === undefined && !expressions.length) return null;
  try {
    const value = copy(pack.publicationGuard ?? { version: 1, checks: [], rules: [] });
    if (!value || value.version !== 1 || !Array.isArray(value.checks) || !Array.isArray(value.rules ?? []) ||
      !Array.isArray(value.forbiddenExpressions ?? [])) throw new Error('把关声明须含version:1和数组checks/rules/forbiddenExpressions');
    if (Object.hasOwn(value, 'allowEmpty') && typeof value.allowEmpty !== 'boolean')
      throw new Error('allowEmpty须为布尔值');
    value.rules ??= [];
    value.forbiddenExpressions = [...(value.forbiddenExpressions ?? []), ...expressions];
    if (value.forbiddenExpressions.some(row => !row || typeof row.actorId !== 'string' || !Array.isArray(row.terms) ||
      row.terms.some(term => typeof term !== 'string' || !term))) throw new Error('禁用表达必须是账号逐字词表');
    value.forbiddenExpressions = value.forbiddenExpressions.filter(row => row.terms.length);
    if (value.forbiddenExpressions.length && !value.checks.includes('register')) value.checks.push('register');
    if (!value.forbiddenExpressions.length) value.checks = value.checks.filter(check => check !== 'register');
    // 兼容层只保真；身份由宿主传入，不读取卡内自称的 runtimeId。
    if (runtimeId !== 'living-world' || value.consistencyEnabled === false)
      value.checks = value.checks.filter(check => check !== 'consistency' && check !== 'ledger');
    return value.checks.length ? value : null;
  } catch (error) {
    return { version: 1, checks: [], rules: [], forbiddenExpressions: [], declarationError: error.message };
  }
}

export function publicationNotices(pack, audit = [], options = {}) {
  const declaration = publicationDeclaration(pack, options);
  if (!declaration) return [];
  const missing = declaration.checks.filter(check => !PUBLICATION_CHECKS.includes(check));
  if (declaration.checks.includes('ledger') && !declaration.rules.some(row => row.check === 'ledger' && row.key && Array.isArray(row.terms))) missing.push('字账');
  if (declaration.checks.includes('spoiler') && !declaration.rules.some(row => row.check === 'spoiler' && row.nodes && row.facts)) missing.push('剧透');
  if (declaration.declarationError) missing.push('声明格式');
  for (const row of audit) if (row.type === 'publication_guard.failed_open') missing.push(row.check ?? '本地检查');
  return [...new Set(missing)].map(check => `该作品要求的${check}检查当前未支持`);
}

/** 本地检测与压句；全压后的留空或原稿回退由逐卡声明决定，不生成替代文本。 */
export function createPublicationGuard({ pack, runtimeId, onRecord = () => {}, detectors = localPublicationConflicts, allowEmpty }) {
  const declaration = publicationDeclaration(pack, { runtimeId });
  const emptyAllowed = allowEmpty === undefined ? declaration?.allowEmpty === true : allowEmpty;
  return { declaration, enabled: Boolean(declaration), run({ draft, authority = {} }) {
    if (!declaration) return { draft, audit: [] };
    const audit = [];
    const record = entry => {
      audit.push(copy(entry));
      try { onRecord(copy(entry)); }
      catch (error) { audit.push({ type: 'publication_guard.audit_failed', message: error.message }); }
    };
    if (declaration.declarationError) {
      record({ type: 'publication_guard.failed_open', stage: 'declaration', message: declaration.declarationError });
      return { draft, audit };
    }
    for (const check of declaration.checks.filter(check => !PUBLICATION_CHECKS.includes(check)))
      record({ type: 'publication_guard.failed_open', stage: 'unsupported_check', check });
    if (declaration.checks.includes('ledger') && !declaration.rules.some(row => row.check === 'ledger' && row.key && Array.isArray(row.terms)))
      record({ type: 'publication_guard.failed_open', stage: 'missing_ledger_selector', check: '字账' });
    if (declaration.checks.includes('spoiler') && !declaration.rules.some(row => row.check === 'spoiler' && row.nodes && row.facts))
      record({ type: 'publication_guard.failed_open', stage: 'missing_spoiler_nodes', check: '剧透' });
    let surfaces;
    try {
      surfaces = draft.surfaces.map(row => ({ ...copy(row), sentences: narrativeSentences(row.text) }));
    } catch (error) {
      record({ type: 'publication_guard.failed_open', stage: 'segmentation', message: error.message });
      return { draft, audit };
    }
    const rewritten = surfaces.map(surface => {
      const conflicts = [], replacements = new Map(), corrections = [];
      for (const sentence of surface.sentences) {
        let currentSentence = sentence;
        const checks = declaration.checks.filter(check => PUBLICATION_CHECKS.includes(check));
        if (checks.includes('consistency')) { checks.splice(checks.indexOf('consistency'), 1); checks.unshift('consistency'); }
        for (const check of checks) {
          try {
            const found = detectors({ check, declaration, authority, surface, sentence: currentSentence });
            if (found && check === 'consistency') {
              record({ type: 'publication_guard.consistency_checked', surfaceId: surface.id, sentenceId: sentence.id,
                start: sentence.start, end: sentence.end, quote: sentence.text,
                outcome: found.replacement && found.replacement !== sentence.text ? 'changed' : 'unchanged', decisions: copy(found.decisions ?? []) });
              if (!found.replacement || found.replacement === sentence.text) continue;
              if (typeof found.replacement !== 'string' || !found.replacement.trim()) throw new Error('一致性改写须保留非空句子');
              replacements.set(sentence.id, found.replacement);
              corrections.push({ check, surfaceId: surface.id, sentenceId: sentence.id, quote: sentence.text,
                start: sentence.start, end: sentence.end, ...copy(found) });
              currentSentence = { ...sentence, text: found.replacement };
            } else if (found) conflicts.push({ check, surfaceId: surface.id, sentenceId: sentence.id, quote: currentSentence.text,
              start: sentence.start, end: sentence.end, ...copy(found) });
          } catch (error) {
            record({ type: 'publication_guard.failed_open', stage: 'detection', check, surfaceId: surface.id,
              sentenceId: sentence.id, message: error.message });
          }
        }
      }
      if (!conflicts.length && !replacements.size) { const { sentences, ...original } = surface; return original; }
      const removed = new Set(conflicts.map(row => row.sentenceId));
      const structure = quotedStructure(surface.text, surface.sentences);
      let text = '', content = '', cursor = 0;
      for (const sentence of surface.sentences) if (removed.has(sentence.id) || replacements.has(sentence.id)) {
        const before = surface.text.slice(cursor, sentence.start);
        text += before; content += before;
        if (removed.has(sentence.id)) {
          for (let position = sentence.start; position < sentence.end; position++)
            if (structure.has(position)) text += surface.text[position];
        } else {
          text += replacements.get(sentence.id); content += replacements.get(sentence.id);
        }
        cursor = sentence.end;
      }
      text += surface.text.slice(cursor);
      content += surface.text.slice(cursor);
      if (corrections.length) record({ type: 'publication_guard.rewritten', surfaceId: surface.id, corrections,
        originalText: surface.text, finalText: text });
      if (conflicts.length) record({ type: 'publication_guard.suppressed', surfaceId: surface.id, conflicts,
        originalText: surface.text, finalText: text });
      if (!content.replace(/[“”‘’「」『』"]/gu, '').trim() && surface.text.trim()) {
        if (emptyAllowed) text = '';
        else {
          record({ type: 'publication_guard.empty_reverted', surfaceId: surface.id,
            originalText: surface.text, suppressedText: text, finalText: surface.text });
          text = surface.text;
        }
      }
      const { sentences, ...rest } = surface; return { ...rest, text };
    });
    record({ type: 'publication_guard.completed', checks: declaration.checks,
      checkedSentences: surfaces.reduce((count, row) => count + row.sentences.length, 0),
      originalSurfaces: draft.surfaces, finalSurfaces: rewritten });
    return { draft: { ...draft, surfaces: rewritten }, audit };
  } };
}
