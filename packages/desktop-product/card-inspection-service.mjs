import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { visibleAuthorText } from '../compatibility/html-author-panels.mjs';
import { importOriginalCardJson, importOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { inspectCardSource, findCardBlock, applyCardBlockChanges, CARD_INSPECTION_KINDS, sourcePath, sourceValue } from './card-inspection-model.mjs';
import { workshopEditDiff } from './workshop-edit-card-policy.mjs';
import { mapCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { compileAuthorState } from '../agent-tavern-runtime/author-state.mjs';
import { collectOriginalCardUi } from '../agent-tavern-runtime/original-card-ui.mjs';
import { readAuthorPath, renderAuthorStateTemplate } from '../compatibility/st-compat/author-state-map.mjs';
import { readLegacyTemplateExtension } from '../compatibility/legacy-template-namespace.mjs';
import { validateLegacyWorkshopValue } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { validateMvuState } from '../compatibility/st-compat/mvu-protocol.mjs';
import { privateKey, safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { buildStaticDisplayDocument } from '../client/runtime-shell/custom-ui/sandboxed-surface.mjs';
import { displayHostMacros, expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { runStRegexPhase } from '../compatibility/st-compat/regex/index.mjs';
import { buildSeededStWorldbookPrompt } from '../compatibility/st-compat/worldbook/seeded-selection.mjs';
import { hasCategoricalWorldbookGroups } from '../compatibility/st-compat/worldbook/index.mjs';
import { estimateWorldBookTokens } from '../agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs';
import { sanitizeDisplayHtml } from '../compatibility/play-display-regex.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { createInteractivePreview } from './workshop-interactive-preview.mjs';
import { legacyUiTemplateKey, originalUiTemplatePaths } from './workshop-card-source-model.mjs';
import { createAtRegexInspection } from './workshop-at-regex.mjs';

const schema = 'card-inspection@1';
const diagnostic = cause => ({ code: cause.code ?? 'CARD_PREVIEW_FAILED', message: cause.message });

// writeBlocks edits leaves, never template order or IDs. Compare the original
// sources at those same addresses after the entire requested batch is applied.
export function checkTemplateMirrors(before, after) {
  const root = before.data ? ['data'] : before.character ? ['character'] : [];
  const body = sourceValue(before, root);
  const primary = body.uiTemplates ?? body.ui_templates;
  const mirror = readLegacyTemplateExtension(body.extensions);
  const check = paths => {
    const first = sourceValue(after, paths[0]);
    if (paths.some(path => !isDeepStrictEqual(first, sourceValue(after, path))))
      throw hostError('ORIGINAL_UI_CONFLICT', '原本一致的模板将出现不同内容，请核对后同批提交：' + paths.map(sourcePath).join('、'));
  };
  if (Array.isArray(primary) && isDeepStrictEqual(primary, mirror))
    check([[...root, body.uiTemplates == null ? 'ui_templates' : 'uiTemplates'], [...root, 'extensions', legacyUiTemplateKey]]);

  const paths = originalUiTemplatePaths(before);
  if (paths.length < 2) return;
  const groups = new Map();
  for (const path of paths) sourceValue(before, path).forEach((row, index) => {
    if (!row?.id || row.enabled === false || row.disabled) return;
    if (!groups.has(row.id)) groups.set(row.id, []);
    groups.get(row.id).push([...path, index]);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const first = sourceValue(before, group[0]);
    if (group.every(path => isDeepStrictEqual(first, sourceValue(before, path)))) check(group);
  }
}

// The mapper collects template defaults before compileAuthorState merges them.
// Isolate at both stages, without changing the stored paths or card-wide inputs.
function selectedTemplateSource(card, body, selected) {
  const isolate = source => {
    const copy = { ...source };
    for (const path of originalUiTemplatePaths(source)) {
      if (path[0] === 'data') continue;
      if (path.length === 2 && copy.extensions === source.extensions) copy.extensions = { ...source.extensions };
      const container = path.length === 1 ? copy : copy.extensions;
      const key = path.at(-1);
      for (const row of container[key]) {
        if (row.id === selected.id && row.enabled !== false && !row.disabled && !isDeepStrictEqual(row, selected))
          throw hostError('ORIGINAL_UI_CONFLICT', '同一模板 ID 有不同声明，请先核对原稿');
      }
      container[key] = container[key].includes(selected) ? [selected] : [];
    }
    return copy;
  };
  const selectedBody = isolate(body);
  return card === body ? selectedBody : { ...isolate(card), [card.data === body ? 'data' : 'character']: selectedBody };
}

// Keep encoded schemas in their original carrier on disk. Compile the inspection
// copy with the same variable declarations used by the original template.
function previewState(card, body, templateId, { interactive = false } = {}) {
  const primary = body.uiTemplates ?? body.ui_templates, mirror = readLegacyTemplateExtension(body.extensions);
  if (primary && mirror && !isDeepStrictEqual(primary, mirror))
    throw hostError('ORIGINAL_UI_CONFLICT', '原模板与扩展镜像不一致，请先核对原声明');
  const rows = primary ?? mirror ?? body.extensions?.uiTemplates ?? body.extensions?.ui_templates;
  const selected = Array.isArray(rows) && rows.find(row => row.id === templateId && row.enabled !== false && !row.disabled);
  if (!selected)
    throw hostError('CARD_PREVIEW_TEMPLATE', '未找到明确声明该 ID 的有效模板');
  const input = rows.length === 1 && originalUiTemplatePaths(card).length === 1
    ? card : selectedTemplateSource(card, body, selected);
  let footer, template = selected;
  if (typeof selected.variableSchema === 'string') {
    let variableSchema;
    try { variableSchema = JSON.parse(selected.variableSchema); }
    catch {
      // ST owns explicit direct updates. Other unmirrored dialects do not
      // opt a prose declaration into preview, nor does malformed JSON.
      const text = selected.variableSchema.trim();
      if (primary && rows.length === 1 && text && !['{', '[', '"'].includes(text[0])) {
        const compiled = compileStShellCard({ input: card, ...(interactive && {
          cardUi: { iframe: true }, authorScripts: { kind: 'html-click-callback', enabled: true },
        }) });
        if (compiled.sessionTemplate?.id === templateId && compiled.sessionUpdates?.id === templateId &&
            !compiled.sessionUpdates.unsupported && (mirror || compiled.sessionUpdates.explicitDirect === true)) {
          footer = compiled;
        }
      }
    }
    if (!footer && !object(variableSchema)) throw hostError('CARD_PREVIEW_SCHEMA', '模板变量声明不是有效的 JSON 对象');
    if (!footer) template = { ...selected, variableSchema };
  }
  const mapped = footer ?? mapCleanRoomCard({ input });
  const compiled = compileAuthorState({ card: mapped.card, originalCard: { data: { ...body, uiTemplates: [template] } },
    originalWorldbook: mapped.originalWorldbook }, { enabled: true },
    footer && { initial: footer.initialState, sources: [] });
  const state = Object.fromEntries(Object.entries(compiled.stateSchema).map(([key, row]) => [key, row.initial]));
  // Generic merge templates treat untyped null roots as open slots. ST
  // explicit direct updates preserve null just like any other existing type.
  if (footer?.sessionUpdates.explicitDirect) {
    for (const field of compiled.declaration.uiTemplates[0].fields) {
      if (field.type !== 'any' || state[field.field] !== null) continue;
      field.type = 'null';
      const property = compiled.declaration.schema.properties?.[field.field];
      if (property?.type === 'any') property.type = 'null';
    }
  }
  return { state, declaration: compiled.declaration, footer };
}

function passiveBindings(localHtml, macros, state, initial, definitions) {
  const bound = new Map(), missing = new Set(), leaves = new Set();
  const bindingError = () => hostError('ST_AUTHOR_STATE_BINDING', '模板缺少绑定或引用了不可展示的变量');
  const markup = renderAuthorStateTemplate(localHtml, { ...macros, ...initial }, { preserveBindings: true, displayBindings: {
    collection(key, items) {
      if (key === 'this' || key.split('.').some(privateKey)) throw bindingError();
      const original = Object.hasOwn(state, key) ? state[key] : readAuthorPath(state, key.split('.'));
      if (Array.isArray(items) && items.length !== original?.length) throw bindingError();
    },
    leaf(key, present) {
      if (present) leaves.add(key);
      else missing.add(key);
    },
  } });
  // At the root {{this}} means the entire state, not a public field. In an
  // each block the renderer has already resolved it to its concrete path.
  if (markup.includes('{{this}}')) throw bindingError();
  // Examine the renderer's resolved names, not the raw each aliases. The
  // shared projection excludes attributes, hidden subtrees and textareas.
  const visible = visibleAuthorText(markup), hidden = {};
  for (const key of leaves) {
    if (key.split('.').some(privateKey)) throw bindingError();
    if (!visible.includes('{{' + key + '}}')) { hidden[key] = ''; continue; }
    const path = Object.hasOwn(initial, key) ? [key] : key.split('.');
    const value = readAuthorPath(initial, path);
    if (value === undefined && ['user', 'char'].includes(key)) continue;
    if (value === undefined || value !== null && typeof value === 'object' || value !== readAuthorPath(state, path)) throw bindingError();
    const definition = definitions.find(row => row.field === path[0]);
    const type = path.length === 1 && definition ? definition.type : value === null ? 'null' : typeof value;
    const readonly = definition?.readonly === true || typeof readAuthorPath(initial, path.slice(0, -1)) === 'string';
    bound.set(key, { path, definition, type, value, readonly });
  }
  return { bound, missing, markup, hidden };
}

export function previewTemplate(card, body, input) {
  const template = collectOriginalCardUi(body).find(row => row.id === input.templateId);
  if (!template || typeof input.templateId !== 'string' || !input.templateId.trim() || !template.html.trim())
    throw hostError('CARD_PREVIEW_TEMPLATE', '请选择当前作品中已启用的原模板');
  const { state, declaration } = previewState(card, body, template.id);
  const definitions = declaration.uiTemplates?.find(row => row.id === template.id)?.fields ?? [];
  const passive = sanitizeDisplayHtml(template.html);
  // The static renderer serializes deferred downloads and draft actions as
  // quoted attributes. Neither capability belongs in an offline preview.
  const localHtml = passive.html.replace(/ data-display-(?:image-url|action|fill-selector|fill-text)="[^"]*"/gu, '');
  const initial = safeJson(state), values = structuredClone(state);
  const macros = { user: '玩家', char: body.name ?? '' };
  const first = passiveBindings(localHtml, macros, state, initial, definitions);
  const scriptDeclared = passive.removed.includes('script') || Boolean(template.script);
  if (!first.bound.size && scriptDeclared)
    throw hostError('CARD_PREVIEW_SCRIPT_REQUIRED', '没有可被动展示的变量，脚本画面需在获授权的隔离试玩中核对');
  const patch = input.variables === undefined ? {} : input.variables;
  if (!object(patch)) throw hostError('CARD_PREVIEW_VALUE', '试填值须为变量名到值的对象');
  for (const [key, value] of Object.entries(patch)) {
    const field = first.bound.get(key);
    if (!field || field.readonly) throw hostError('CARD_PREVIEW_FIELD', '只能试填本模板已显示且允许修改的变量');
    const { path, type, definition } = field;
    try {
      if (value !== null && typeof value === 'object') throw new TypeError();
      safeJson(value, true);
      validateLegacyWorkshopValue(path.length === 1 && definition ? definition : { field: key, type }, value);
    } catch { throw hostError('CARD_PREVIEW_VALUE', key + ' 的试填值不符合变量类型或约束'); }
    readAuthorPath(values, path.slice(0, -1))[path.at(-1)] = value;
  }
  try {
    validateMvuState(values, { id: template.id, version: 1, schema: declaration.schema });
  } catch { throw hostError('CARD_PREVIEW_VALUE', '预览状态不符合原卡变量声明'); }
  // Editing a string can create or remove an index. Rebind the original
  // markup, never the rendered text that may contain user-supplied braces.
  const { bound, missing, markup, hidden } = Object.keys(patch).length
    ? passiveBindings(localHtml, macros, values, safeJson(values), definitions) : first;
  const keys = [...bound].map(([key, { type, value, readonly }]) => ({ key, type, value, readonly }));
  const projected = Object.fromEntries(keys.map(row => [row.key, row.value]));
  const rendered = sanitizeDisplayHtml(renderAuthorStateTemplate(markup, { ...macros, ...hidden, ...projected }));
  const html = rendered.html;
  const documentHtml = buildStaticDisplayDocument({ html, css: [passive.css, template.css].filter(Boolean).join('\n'),
    nonce: randomUUID(), token: randomUUID() });
  const diagnostics = [];
  if (missing.size) diagnostics.push({ code: 'CARD_PREVIEW_MISSING_BINDING', count: missing.size,
    message: '部分集合或成员缺值，已按原模板展示空分支或空值。' });
  if (scriptDeclared) diagnostics.push({ code: 'CARD_PREVIEW_SCRIPT_NOT_EXECUTED', message: '预览不执行作者脚本。' });
  const removed = [...new Set([...passive.removed, ...rendered.removed])];
  if (removed.length) diagnostics.push({ code: 'CARD_PREVIEW_PASSIVE_DOCUMENT', message: '已移除不支持的标签或资源。', removed });
  return { keys, initialState: Object.fromEntries([...first.bound].map(([key, field]) => [key, field.value])),
    state: projected, templates: [{ templateId: template.id,
      title: template.title, html, documentHtml, bindings: [...bound.keys()], mode: 'initial-html', scriptDeclared, errors: [], diagnostics }] };
}

/** One RPC-ready surface over existing original-card parsing, runtime previews and working-copy storage. */
export function createCardInspectionService({ workingCards, random, authorizeInteractivePreview, authorizeAtRegexWrite } = {}) {
  // Do not send the original file stamp (device/inode and times) across RPC.
  const versions = new Map();
  const cardRevision = (scope, current) => {
    const key = JSON.stringify([scope.runtimeId, scope.workId]);
    const origin = scope.runtimeId === 'agent-tavern'
      ? JSON.stringify([current.sourceRevision, current.card.version, current.sourceChanged === true])
      : current.stOrigin ?? current.cardRevision;
    const previous = versions.get(key);
    if (previous && previous.origin === origin && previous.revision === current.revision) return previous.id;
    const id = randomUUID();
    versions.set(key, { origin, revision: current.revision, id });
    return id;
  };
  const interactive = createInteractivePreview({ workingCards, authorizeInteractivePreview, cardRevision, previewState });
  const source = async input => {
    const sources = Number(input.scope !== undefined) + Number(input.card !== undefined) + Number(input.payload !== undefined);
    if (sources !== 1) throw hostError('CARD_SOURCE_INPUT', '请选择作品工作副本、完整 card 或 format/payload 中的一种来源。');
    try {
      if (input.scope) {
        if (!workingCards) throw hostError('CARD_SOURCE_UNAVAILABLE', '宿主尚未提供原卡工作副本读取器。');
        return await workingCards.read(input.scope, input.kind === 'ui' || input.section === 'ui' ? { includePng: false } : undefined);
      }
      const card = input.card !== undefined ? importOriginalCardJson(input.card)
        : input.format === 'png' ? importOriginalCardPng(typeof input.payload === 'string' ? Buffer.from(input.payload, 'base64') : input.payload)
        : input.format === 'json' ? importOriginalCardJson(input.payload) : null;
      if (!card || typeof card !== 'object' || Array.isArray(card)) throw hostError('CARD_SOURCE_INPUT', '请提供完整角色卡 JSON 对象或 PNG Base64 载荷。');
      return { card };
    } catch (cause) { throw hostError(cause.code ?? 'CARD_SOURCE_PARSE', cause.message); }
  };
  const modelOf = async input => { const current = await source(input); return { current, model: inspectCardSource(current.card) }; };
  const query = (model, input) => {
    const { section, query = '', filter = 'all', offset = 0, limit = 25 } = input;
    if (section !== undefined && !CARD_INSPECTION_KINDS.includes(section) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || typeof query !== 'string' || !['all', 'constant', 'keyword', 'recursive'].includes(filter)) throw hostError('CARD_INSPECTION_INPUT', '请使用有效块类型、0起始 offset、1–100 的 limit 和支持的筛选类型。');
    const text = query.trim().toLocaleLowerCase();
    const match = item => (!text || `${item.label}\n${JSON.stringify(item.meta.keywords ?? [])}\n${JSON.stringify(item.meta.secondaryKeywords ?? [])}`.toLocaleLowerCase().includes(text))
      && (filter === 'all' || filter === 'constant' && item.meta.constant || filter === 'keyword' && item.meta.constant === false || filter === 'recursive' && item.meta.recursive);
    const groups = section ? [section] : CARD_INSPECTION_KINDS;
    const selected = groups.flatMap(kind => model.groups[kind].filter(match));
    const blocks = section ? selected.slice(offset, offset + limit)
      : groups.flatMap(kind => model.groups[kind].filter(match).slice(offset, offset + limit));
    return { total: selected.length, offset, limit, blocks };
  };
  const variablesOf = (card, model, mapped) => {
    const compiled = compileAuthorState(mapped, { enabled: true });
    const state = Object.fromEntries(Object.entries(compiled.stateSchema).map(([key, declaration]) => [key, declaration.initial]));
    const declarations = model.groups.variable, keys = [];
    const collect = (value, path, declaration, sources) => {
      keys.push({ key: path.join('.'), path, type: declaration?.type ?? (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value), value,
        sources: sources.map(source => ({ ...source, statePath: path })), ...(declaration ? { schema: declaration } : {}) });
      if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) collect(child, [...path, Array.isArray(value) ? Number(key) : key],
        Array.isArray(value) ? declaration?.items : declaration?.properties?.[key], sources);
    };
    for (const [key, declaration] of Object.entries(compiled.stateSchema)) collect(declaration.initial, [key], declaration.schema,
      declarations.filter(block => block.label === key).map(block => ({ source: block.meta.source, path: block.path })));
    return { state, keys,
      protocol: compiled.declaration.protocol, diagnostics: model.diagnostics.filter(row => row.code.startsWith('CARD_INITVAR')) };
  };
  const macrosOf = (body, input, text = '') => {
    const hasRandom = /\{\{random::/u.test(text);
    if (hasRandom && !random) return { macros: { user: '玩家', char: body.name ?? '', ...input.macros }, diagnostics: [{ code: 'CARD_PREVIEW_RANDOM_REQUIRED', message: '随机宏需要显式随机供件，当前保留原宏。' }] };
    const diagnostics = [];
    const macros = displayHostMacros({ char: body.name ?? '', user: input.macros?.user ?? '玩家', text, data: input.variables ?? {},
      ...(random ? { random } : {}), onWarning: value => diagnostics.push(value) });
    return { macros: { ...macros, ...input.macros }, diagnostics };
  };
  const at = createAtRegexInspection({ workingCards, authorizeAtRegexWrite, cardRevision, query, random });
  const service = {
    async inspectCard(input) {
      if (input.scope?.runtimeId === 'agent-tavern') return at.inspectCard(input);
      const { current, model } = await modelOf(input);
      return { schema, ...(current.revision === undefined ? {} : { revision: current.revision }), counts: model.counts, summary: model.summary,
        ...(input.scope && input.section === 'ui' && { cardRevision: cardRevision(input.scope, current) }),
        ...query(model, input), diagnostics: model.diagnostics };
    },
    async readBlock(input) {
      if (input.scope?.runtimeId === 'agent-tavern') return at.readBlock(input);
      const { current, model } = await modelOf(input), block = findCardBlock(model, input.path);
      if (!block) throw hostError('CARD_BLOCK_PATH', '字段路径不在当前卡中，请重新自省。');
      return { schema, revision: current.revision, block };
    },
    async previewCard(input) {
      if (input.scope?.runtimeId === 'agent-tavern') return at.previewCard(input);
      if (input.kind === 'ui-interactive') return interactive(input);
      const current = await source(input), body = current.card.data ?? current.card.character ?? current.card;
      const result = { schema: 'card-preview@1', kind: input.kind, readOnly: true, diagnostics: [] };
      try {
        if (input.kind === 'ui' && (input.templateId !== undefined || input.cardRevision !== undefined)) {
          fields(input, ['scope', 'kind', 'templateId', 'cardRevision', 'expectedRevision', 'variables']);
          if (!input.scope || !Number.isSafeInteger(input.expectedRevision) || current.revision !== input.expectedRevision ||
              current.sourceChanged || input.cardRevision !== cardRevision(input.scope, current))
            throw hostError('WORKSHOP_COPY_STALE', '请保留试填值，重新读取当前作品的模板与版本');
          return { ...result, revision: current.revision, cardRevision: input.cardRevision,
            ...previewTemplate(current.card, body, input) };
        }
        const model = inspectCardSource(current.card);
        if (!['ui', 'worldbook', 'opening', 'variable', 'regex'].includes(input.kind)) throw hostError('CARD_PREVIEW_KIND', '请选择 ui、worldbook、opening、variable 或 regex。');
        if (input.kind === 'opening') {
          const index = input.openingIndex ?? 0, block = model.groups.opening[index];
          if (!Number.isSafeInteger(index) || index < 0 || !block) throw hostError('CARD_OPENING_INDEX', '开场序号不存在，请先读取 opening 块。');
          const { macros, diagnostics } = macrosOf(body, input, block.value), text = expandHostMacros(block.value, macros);
          return { ...result, path: block.path, text, unresolvedMacros: [...new Set([...text.matchAll(/\{\{([^{}]+)\}\}/gu)].map(match => match[1]))], diagnostics };
        }
        const mapped = mapCleanRoomCard({ input: current.card });
        if (input.kind === 'variable') return { ...result, ...variablesOf(current.card, model, mapped) };
        if (input.kind === 'worldbook') {
          const book = mapped.card.data.character_book;
          if (!book) return { ...result, entries: [], trace: [], matched: false };
          const history = [{ role: 'user', content: input.input ?? '' }], { macros } = macrosOf(body, input);
          const preview = buildSeededStWorldbookPrompt({ book: { ...book, groupIsCategory: hasCategoricalWorldbookGroups(body) }, history,
            selection: input.selection, macros });
          return { ...result, ...preview, entries: preview.entries.map(row => ({ ...row,
            path: model.groups.worldbook[row.index]?.path, title: model.groups.worldbook[row.index]?.label,
            tokenCount: estimateWorldBookTokens(row.content), tokenCountKind: 'estimate' })) };
        }
        if (input.kind === 'regex') {
          let text = input.input ?? ''; const rules = mapped.card.data.extensions.regex_scripts ?? [], results = [];
          const { macros, diagnostics } = macrosOf(body, input, text);
          for (const [index, block] of model.groups.regex.entries()) {
            const rule = rules.find(rule => rule.id === (block.value.id ?? `import-regex-${index}`));
            const before = text;
            if (!rule) { results.push({ path: block.path, name: block.label, before, error: { code: 'CARD_REGEX_UNMAPPED', message: '原规则未进入运行器映射，请核对查找表达式与作用域。' } }); continue; }
            try {
              const preview = runStRegexPhase(before, [rule], { phase: input.phase ?? 'display', placement: input.placement ?? 2, macros });
              text = preview.text; results.push({ path: model.groups.regex[index]?.path, name: rule.scriptName, before, ...preview });
            } catch (cause) { results.push({ path: model.groups.regex[index]?.path, name: rule.scriptName, before, error: diagnostic(cause) }); }
          }
          return { ...result, text, rules: results, diagnostics };
        }
        const variables = variablesOf(current.card, model, mapped), values = { user: '玩家', char: body.name ?? '', ...variables.state, ...input.variables };
        const templates = collectOriginalCardUi(body), previews = [];
        for (const template of templates) {
          try {
            const html = renderAuthorStateTemplate(template.html, values), bindings = [...new Set([...template.html.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/gu)].map(match => match[1]))];
            const scriptDeclared = /<script\b/iu.test(template.html) || Boolean(template.script);
            const sanitized = sanitizeDisplayHtml(html);
            const documentHtml = buildStaticDisplayDocument({ html, css: template.css, nonce: randomUUID(), token: randomUUID() });
            previews.push({ templateId: template.id, title: template.title, html, documentHtml, bindings, mode: 'initial-html', scriptDeclared,
              errors: [], diagnostics: [
                ...(scriptDeclared ? [{ code: 'CARD_PREVIEW_SCRIPT_NOT_EXECUTED', message: '已渲染初始 HTML；作者脚本动态效果需原隔离执行宿主。' }] : []),
                ...(sanitized.removed.length ? [{ code: 'CARD_PREVIEW_PASSIVE_DOCUMENT', message: '隔离预览文档使用既有被动显示规则；被移除的元素或资源见 removed。',
                  removed: sanitized.removed, details: sanitized.diagnostics }] : []),
              ] });
          } catch (cause) { previews.push({ templateId: template.id, title: template.title, errors: [diagnostic(cause)] }); }
        }
        return { ...result, templates: previews, initialState: variables.state };
      } catch (cause) { return { ...result, errors: [diagnostic(cause)] }; }
    },
    async writeBlocks(input) {
      if (input.scope?.runtimeId === 'agent-tavern') return at.writeBlocks(input);
      fields(input, ['scope', 'expectedRevision', 'changes']);
      const before = await source({ scope: input.scope });
      for (const change of input.changes ?? []) fields(change, ['path', 'value']);
      const card = importOriginalCardJson(applyCardBlockChanges(before.card, input.changes));
      const storageDiff = workshopEditDiff(before.card, Object.keys(card).map(id => ({ id, value: card[id] }))).map(item => {
        let parent = before.card;
        const path = item.path.map(key => { const segment = Array.isArray(parent) ? Number(key) : key; parent = parent?.[segment]; return segment; });
        return { ...item, path };
      });
      const diff = storageDiff.map(item => ({ ...item, path: sourcePath(item.path) }));
      if (!diff.length) return { schema, saved: false, revision: before.revision, diff: [] };
      if (input.expectedRevision !== before.revision) throw hostError('WORKSHOP_COPY_STALE', '请重新读取草稿并核对本地修改');
      checkTemplateMirrors(before.card, card);
      // Storage uses the existing path-array diff contract; RPC returns the same raw address as inspection.
      const receipt = await workingCards.save({ scope: input.scope, expectedRevision: input.expectedRevision,
        ...(before.stOrigin && { initialSource: before }),
        snapshot: { card, ...(before.preset === undefined ? {} : { preset: before.preset }) },
        edit: { batchId: randomUUID(), summary: `按原路径修改 ${diff.length} 处字段`, diff: storageDiff,
          before: { card: before.card, ...(before.preset === undefined ? {} : { preset: before.preset }) } } });
      return { schema, ...receipt, diff };
    },
    async undoBlocks(input) {
      if (input.scope?.runtimeId === 'agent-tavern') throw hostError('CARD_BLOCK_READONLY', 'AT 正则不支持原卡撤回接口');
      fields(input, ['scope', 'expectedRevision']); return { schema, ...await workingCards.undoEdit(input) };
    },
  };
  return Object.freeze(service);
}
