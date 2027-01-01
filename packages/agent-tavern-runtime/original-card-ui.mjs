import { activeHelperScripts } from './helper-read-projection.mjs';
import { isDeepStrictEqual } from 'node:util';
import { failure } from './protocol.mjs';
import { parsePanelSlash } from '../compatibility/st-compat/panel-slash-commands.mjs';
import { applyStDisplayRegex, openingStyleText } from '../compatibility/st-compat/regex/index.mjs';
import { panelSourceGuard } from '../compatibility/play-display-regex.mjs';
import { applyWorkshopRegex } from '../compatibility/workshop-semantics.mjs';
import { displayHostMacros, expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { htmlAuthorPanelFences, removeDeclaredTopPanelCopies } from '../compatibility/html-author-panels.mjs';
import { withOriginalUiLibraries } from './original-ui-libraries.mjs';
import { openingRuleIndex } from './opening-display-source.mjs';

const declarationOf = (row, id) => ({ id, title: row.name ?? row.title ?? id,
  html: row.htmlTemplate ?? row.html ?? row.template ?? row.content,
  css: row.cssTemplate ?? row.css ?? row.styles ?? '', script: row.jsTemplate ?? row.script ?? row.javascript ?? '',
  placement: row.placement ?? 'bottom', order: row.order ?? 100 });

/** Same independent module document as upstream Helper, not an opening fragment. */
export function originalHelperScripts(pack) {
  return (activeHelperScripts(pack)).map((row, order) => withOriginalUiLibraries({
    id: row.id, title: row.name, html: '', css: '', script: /^\s*```[^\n]*\n([\s\S]*)\n```\s*$/.exec(row.content)?.[1] ?? row.content,
    placement: 'helper', order,
  }));
}

/** Intake uses the original containers, not the mapper's static adaptation copies. */
export function collectOriginalCardUi(source, onOpeningDeclaration, independent, selected) {
  if (independent) return independent.flatMap(({ row, sourcePath }) => {
    const declaration = declarationOf(row, row.id);
    if (typeof declaration.html !== 'string') return [];
    if (row.id === 'original-opening') onOpeningDeclaration?.(row);
    return [{ ...declaration, sourcePath }];
  }).sort((a, b) => a.order - b.order);
  const templates = new Map();
  // A reviewed flat AT import has already selected its active source. Keep
  // display sourcePath reserved for the reader's panel-local value scope.
  const primary = selected?.rows ?? source.uiTemplates ?? source.ui_templates;
  const containers = primary === undefined ? [source.extensions] : [{ uiTemplates: primary }];
  for (const container of containers) for (const [key, value] of Object.entries(container ?? {})) {
    const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    if (!(normalized === 'ui_templates' || normalized.endsWith('_ui_templates')) || !Array.isArray(value)) continue;
    for (const row of value) {
      if (row.enabled === false || row.disabled) continue;
      const declaration = declarationOf(row, row.id ?? `original-template-${templates.size}`);
      if (typeof declaration.html !== 'string') continue;
      if (declaration.id === 'original-opening') onOpeningDeclaration?.(row);
      if (templates.has(declaration.id) && !isDeepStrictEqual(templates.get(declaration.id), declaration))
        throw failure('ORIGINAL_UI_CONFLICT', '原面板同 ID 声明不一致', { templateId: declaration.id });
      templates.set(declaration.id, declaration);
    }
  }
  return [...templates.values()].sort((a, b) => a.order - b.order);
}

/** Read the original declarations already retained by the intake, including old saves. */
export function originalCardUi(pack, session, depth = 0, onLiteralOpening, onGeneratedOpening) {
  const declarations = originalCardTemplates(pack);
  const templates = declarations.map(withOriginalUiLibraries);
  if (!session || !pack.stCompatibility) return templates;
  const rules = (pack.stCompatibility.regexScripts ?? pack.displayRules ?? [])
    .filter(rule => rule.cleanRoomUi?.renderMode !== 'passive-static-fallback');
  const macros = displayHostMacros({ rules, text: session.opening, data: session.state,
    char: pack.characters[0].name, user: session.userName, lastMessageId: depth });
  const source = expandHostMacros(session.opening, macros);
  const projection = pack.workshopSemantics?.enabled || pack.stCompatibility.worldbook.groupIsCategory
    ? applyWorkshopRegex(source, rules, { channel: 'display', depth, macros })
    : applyStDisplayRegex(source, rules, { depth, macros });
  if (!/<(?:script|iframe|button|input|select|textarea|form)\b/i.test(projection.text)) return templates;
  // A plain click handler also owns its opening. Initializers are checked separately.
  // A matching tag in a message, or a flag on a user-supplied template, cannot.
  if (onLiteralOpening && projection.matched) {
    const hit = projection.trace.findLast(row => row.disposition !== 'invalid-regex');
    const rule = rules[hit?.ruleIndex], literal = rule?.replaceString ?? rule?.replacement;
    if (typeof rule?.id === 'string' && rule.id && literal === projection.text && /\bonclick\s*=/i.test(literal) &&
        !/\{\{|<%|<(?:user|char|bot)>|\$[\d&`'$<]/i.test(literal) &&
        rules.filter(row => row.id === rule.id).length === 1) onLiteralOpening(rule.id);
  }
  const messagePanels = htmlAuthorPanelFences(projection.text).filter(panel => rules.some(rule =>
    htmlAuthorPanelFences(rule.replaceString ?? rule.replacement ?? '').length));
  const duplicates = declarations.filter(row => {
    const html = expandHostMacros(row.html, macros);
    // 整页规则产物由阅读层转成消息面板，并移除 original-opening；
    // 在该分支合并独立 CSS/脚本会把它们一起删掉，保留原声明。
    if ((row.css || row.script) && messagePanels.some(panel => panel.html.includes(html))) return false;
    return removeDeclaredTopPanelCopies(projection.text, [{ ...row, html }]) !== projection.text;
  });
  // 保留现有开场 owner，阅读页据此隐藏原气泡；只移除重复的 top
  // 挂载，并把其独立样式和脚本留在唯一的开场表单中。
  const opening = withOriginalUiLibraries({ id: 'original-opening', title: `${pack.title} · 原开场`, html: projection.text,
    css: duplicates.map(row => row.css).filter(Boolean).join('\n'),
    script: duplicates.map(row => row.script).filter(Boolean).join('\n'), placement: 'top', order: 0 });
  // A declaration may disappear during deduplication. Check its identity before
  // that happens; a matching ID alone cannot establish whole-message ownership.
  const claim = declarations.find(row => row.id === opening.id);
  if (!claim || (duplicates.length === 1 && duplicates[0] === claim && consumedStaticTop(pack, claim, rules, source, projection)))
    onGeneratedOpening?.(opening);
  return [opening, ...templates.filter(row => !duplicates.some(duplicate => duplicate.id === row.id))];
}

// A complete imported workshop page is not itself proof that the reader
// mounted a message panel. Retain only the selected, unchanged document;
// no captures, helper edits or adjacent markup can supply executable bytes.
export function intactWorkshopOpening(pack, session, source, template) {
  const openings = session.openingMode === 'group' ? pack.groupOpenings : pack.openings;
  if (pack.cardOrigin?.family !== 'legacy-workshop' || source !== session.opening ||
      source !== openings?.[session.openingIndex ?? 0] || template.script || template.css ||
      /\{\{|<%/.test(source) || /\{\{|<%/.test(template.html) ||
      pack.displayRules.some(rule => (rule.replaceString ?? rule.replacement ?? '').includes('<%'))) return false;
  const document = text => {
    const [page, extra] = htmlAuthorPanelFences(text);
    if (!page || extra || page.html !== page.document || !/^(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(page.document) ||
        !/<script\b/i.test(page.document) || panelSourceGuard(text)(page.start, page.end)) return;
    const shell = text.slice(0, page.start) + '\n' + text.slice(page.end);
    if (shell.includes('`') || openingStyleText(shell, { prose: true }) === undefined) return;
    return page.document;
  };
  const original = document(source);
  return !!original && document(template.html) === original;
}

function consumedStaticTop(pack, declaration, rules, source, projection) {
  if (declaration.placement !== 'top' || declaration.script || !declaration.html.trim() ||
      pack.stCompatibility.regexScripts || rules.some(rule => (rule.replaceString ?? rule.replacement ?? '').includes('<%'))) return false;
  const index = openingRuleIndex(pack);
  if (index === undefined || projection.trace.length !== 1) return false;
  const rule = pack.displayRules[index], hit = projection.trace[0];
  if (hit.disposition === 'invalid-regex' || rules[hit.ruleIndex] !== rule) return false;
  const prefix = rule.replaceString;
  return Boolean(prefix) && projection.text === prefix + source && !source.includes(declaration.html);
}

// A compact declaration can still render without usable provenance. An invalid
// retained record cannot prove field ownership or safely exclude another owner.
export function retainedTemplateSources(pack) {
  const rows = [];
  for (const item of pack.adaptation ?? []) {
    if (!['ui-script', 'ui-binding', 'custom-ui-script', 'custom-ui-unsafe'].includes(item?.kind) || item.original?.encoding !== 'base64-json') continue;
    if (typeof item.original.data !== 'string') return;
    let row;
    try { row = JSON.parse(Buffer.from(item.original.data, 'base64').toString('utf8')); }
    catch (error) { if (error instanceof SyntaxError) return; throw error; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    if (row.enabled === false || row.disabled) continue;
    if (typeof (row.htmlTemplate ?? row.html ?? row.template ?? row.content) === 'string') rows.push(row);
  }
  return rows;
}

export function originalCardTemplates(pack) {
  if (pack.ui?.author_templates) return structuredClone(pack.ui.author_templates);
  const templates = new Map();
  const sources = retainedTemplateSources(pack);
  if (!sources) throw failure('ORIGINAL_UI_DECLARATION', '原面板声明损坏，无法读取');
  for (const row of sources) {
    const id = row.id ?? `original-template-${templates.size}`;
    const declaration = declarationOf(row, id);
    if (templates.has(id) && !isDeepStrictEqual(templates.get(id), declaration))
      throw failure('ORIGINAL_UI_CONFLICT', '原面板同 ID 声明不一致', { templateId: id });
    templates.set(id, declaration);
  }
  return [...templates.values()].sort((a, b) => a.order - b.order);
}

/** Source runtime owns meaning: workshop queues raw text; ST executes its command plan. */
export function originalUiCommand(pack, templates, payload) {
  // 消息面板由宿主按当前显示结果签发；规则存在本身不能证明产生过面板。
  // 去重改变挂载数量，不撤销原作者 top 模板的命令身份。
  const declaredTop = templates.some(row => row.id === 'original-opening') && originalCardTemplates(pack)
    .some(row => row.placement === 'top' && row.id === payload?.templateId);
  if (!payload || typeof payload.command !== 'string' || !templates.some(row => row.id === payload.templateId) && !declaredTop)
    throw failure('ORIGINAL_UI_ACTION', '动作不属于当前作品的原面板');
  if (pack.cardOrigin?.family === 'legacy-workshop') {
    if (!payload.command.trim()) throw failure('ORIGINAL_UI_COMMAND_INPUT', '原行动不能为空');
    return { kind: 'compose', text: payload.command.trim() };
  }
  return { kind: 'slash', ...parsePanelSlash(payload.command) };
}
