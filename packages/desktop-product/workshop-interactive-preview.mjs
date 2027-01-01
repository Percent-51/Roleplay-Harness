import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { serialize } from 'node:v8';
import { collectOriginalCardUi } from '../agent-tavern-runtime/original-card-ui.mjs';
import { privateKey, safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { authorAssetSpans, declaredRemoteDocuments, htmlAuthorPanelFences } from '../compatibility/html-author-panels.mjs';
import { stableStringify } from '../prompt-cache/prefix.mjs';
import { declaredStPanelResources } from '../compatibility/st-panel-declarations.mjs';
import { renderStMessage } from '../compatibility/st-shell-session.mjs';
import { projectOpeningProgram } from '../compatibility/st-compat/opening-program.mjs';
import { readAuthorPath, renderAuthorStateTemplate } from '../compatibility/st-compat/author-state-map.mjs';
import { compileLegacyWorkshopVariables, validateLegacyWorkshopValue } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { validateMvuState } from '../compatibility/st-compat/mvu-protocol.mjs';
import { fields, hostError, object, required } from './batch1-02-host-support.mjs';

const denied = () => hostError('CARD_PREVIEW_AUTHORIZATION', '未取得当前版本的隔离试填授权，请重新检查权限');
const stale = () => hostError('WORKSHOP_COPY_STALE', '作品或草稿已变化，请保留试填内容并重新读取');
const invalid = () => hostError('CARD_PREVIEW_VALUE', '试填值不符合变量声明或无法唯一对应原集合成员');
const binding = () => hostError('ST_AUTHOR_STATE_BINDING', '模板引用了无法公开或定位的变量');
const program = () => hostError('CARD_PREVIEW_PROGRAM', '无法从本版唯一主开场确认底栏程序，不能借用游玩缓存');

// Use the first authored greeting only for source selection. Never deliver a
// composite display (later rules, captures, macros or other panel fragments).
function openingFor(body, template, compiled) {
  if (!template.html.includes('__panel') || !template.html.includes('__pver')) return;
  if (compiled?.sessionTemplate.id !== template.id || typeof body.first_mes !== 'string') throw program();
  const message = { id: 'opening', role: 'assistant', content: body.first_mes };
  const snapshot = { messages: [message], state: compiled.initialState };
  const { authorPanel, appliedRuleIds } = renderStMessage(message, { compiled, snapshot,
    macros: { user: '玩家', char: body.name }, resourceDeclarations: new WeakMap(), skipTemplates: true });
  if (!authorPanel || authorPanel.additionalPanels?.length || authorPanel.grouped || authorPanel.stageAppId) throw program();
  const { sourceEntryId } = authorPanel;
  const rules = compiled.rules.filter(rule => rule.id === sourceEntryId);
  if (rules.length !== 1 || appliedRuleIds.filter(id => id === sourceEntryId).length !== 1) throw program();
  const literal = rules[0].replaceString;
  const panels = htmlAuthorPanelFences(literal);
  if (panels.length !== 1 || panels[0].html !== literal) throw program();
  // The same rule that produced this greeting must supply the program. Other
  // scripts, including their order and attributes, must also match the display.
  const declaration = projectOpeningProgram(compiled, authorPanel, appliedRuleIds, { declaration: true });
  if (!declaration) throw program();
  const scripts = html => authorAssetSpans(html).map(({ start, end }) => html.slice(start, end))
    .filter(tag => /^<script\b/i.test(tag));
  if (!isDeepStrictEqual(scripts(declaration.html), scripts(authorPanel.html))) throw program();
  // restore() reads the literal from the rule. Decoded scripts need a fresh
  // projection on every request, even if another rule contains those bytes.
  return { panel: { ...declaration, sourceEntryId }, cacheable: declaration.html === literal };
}

// Project only actual bindings. Preserve array slots even where a row has no
// displayed fields; dropping an element here would change the next click.
function projection(template, values, definitions) {
  const state = {}, bound = new Map();
  function expose(key, kind) {
    const collection = kind === 'collection';
    const path = Object.hasOwn(values, key) ? [key] : key.split('.');
    if (key === 'this' || key.split('.').some(privateKey)) throw binding();
    const value = readAuthorPath(values, path);
    if (value === undefined) {
      if (collection || key === 'user' || key === 'char') return;
      throw binding();
    }
    let target = state, source = values;
    for (const part of path.slice(0, -1)) {
      source = source[part];
      if (typeof source === 'string') safeJson(source, true);
      if (!Object.hasOwn(target, part))
        target[part] = Array.isArray(source) || typeof source === 'string' ? [] : {};
      target = target[part];
    }
    const last = path.at(-1);
    if (collection) {
      if (!Object.hasOwn(target, last)) target[last] = Array.isArray(value) ? value.map(() => ({})) : {};
      if (path.length !== 1 || !Array.isArray(value)) return;
    } else if (typeof target !== 'string') {
      // An independently bound string already supplies its indices. Otherwise
      // project only the requested slots into an indexable public container.
      target[last] = safeJson(value, true);
    }
    // The isolated renderer needs this scalar to select the same branch. Only
    // an independent display binding can make the field editable.
    if (kind === 'condition') return;
    const definition = definitions.find(row => row.field === path[0]);
    const type = collection ? 'array' : path.length === 1 && definition ? definition.type :
      value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const readonly = typeof source === 'string' || definition?.readonly === true ||
      (!collection && typeof value === 'object' && value !== null);
    bound.set(key, { path, definition, type, readonly, collection });
  }
  const markup = renderAuthorStateTemplate(template.html, { user: '玩家', char: '角色', ...values }, {
    preserveBindings: true, displayBindings: {
      collection(key) { expose(key, 'collection'); },
      condition(key) { expose(key, 'condition'); },
      leaf(key, present) { if (present) expose(key, 'leaf'); },
    },
  });
  if (markup.includes('{{this}}')) throw binding();
  return { state, bound };
}

// A working-copy revision alone does not attest to the program or the source
// rules. Include the complete ordered JSON input without retaining the card.
function sourceIdentity(current, key, version, grant) {
  const source = [key, version, current.stOrigin, current.revision, grant, current.card];
  return createHash('sha512').update(serialize(source)).digest('base64');
}

// Only the direct, single-template case can recover both the exact original
// state and the signed document from the new read without keeping either.
function remember(body, templateId, original, definitions, schema, openingPanel, external) {
  const rows = body.uiTemplates ?? body.ui_templates;
  const rules = body.extensions?.regex_scripts;
  if (!openingPanel || rows?.length !== 1 || rows[0].id !== templateId || !Array.isArray(rules) ||
      !isDeepStrictEqual(original, rows[0].initialVariableState) ||
      JSON.stringify(original) !== JSON.stringify(rows[0].initialVariableState)) return;
  const matches = row => (row?.replaceString ?? row?.replacement) === openingPanel.html;
  const index = rules.findIndex(matches);
  if (index < 0 || index !== rules.findLastIndex(matches)) return;
  // The ST compiler can narrow a legacy field (e.g. any → null). Only
  // reuse metadata if restore can reproduce the effective fields exactly.
  if (!isDeepStrictEqual(compileLegacyWorkshopVariables(rows[0], 0).fields, definitions)) return;
  const { sourceEntryId, openingProgramRange } = openingPanel;
  // A large schema or an enumeration can itself contain authored content.
  // In that case leave it to the normal compiler on the next request.
  const metadata = { schema, index, sourceEntryId, openingProgramRange, external };
  const hasEnum = node => node.enum !== undefined || (node.items && hasEnum(node.items)) ||
    Object.values(node.properties ?? {}).some(hasEnum);
  if (hasEnum(schema) || Buffer.byteLength(JSON.stringify(metadata)) > 64 * 1024) return;
  try { return safeJson(metadata, true); } catch { return; }
}

function restore(body, metadata) {
  const { schema, index, sourceEntryId, openingProgramRange, external } = metadata;
  const row = (body.uiTemplates ?? body.ui_templates)[0];
  const rule = body.extensions.regex_scripts[index];
  return { state: row.initialVariableState, schema, definitions: compileLegacyWorkshopVariables(row, 0).fields,
    openingPanel: { html: rule.replaceString ?? rule.replacement, sourceEntryId, openingProgramRange: [...openingProgramRange] }, external };
}

function build(card, templateId, variables, previewState, stateOnly, metadata) {
  const body = card.data ?? card.character ?? card;
  const template = collectOriginalCardUi(body).find(row => row.id === templateId);
  if (!template?.html.trim() || ![template.title, template.css, template.script, template.placement].every(v => typeof v === 'string') ||
      !Number.isFinite(template.order)) throw hostError('CARD_PREVIEW_TEMPLATE', '请选择已启用且声明完整的原模板');
  const prepared = metadata ? restore(body, metadata) : previewState(card, body, templateId, { interactive: true });
  const { state: original, declaration, footer } = prepared;
  const schema = prepared.schema ?? declaration.schema;
  const values = structuredClone(original);
  const definitions = prepared.definitions ?? declaration.uiTemplates?.find(row => row.id === templateId)?.fields ?? [];
  const initial = projection(template, values, definitions);
  for (const [key, value] of Object.entries(variables)) {
    const field = initial.bound.get(key);
    if (!field || field.readonly) throw hostError('CARD_PREVIEW_FIELD', '仅可试填本模板已绑定的可编辑变量');
    const { path, definition, type, collection } = field;
    try {
      safeJson(value, true);
      if (collection) {
        if (!Array.isArray(value) || Object.keys(variables).some(other => other.startsWith(key + '.'))) throw invalid();
        const positions = new Map();
        initial.state[key].forEach((row, index) => {
          const identity = stableStringify(row);
          positions.set(identity, positions.has(identity) ? -1 : index);
        });
        let previous = -1;
        values[key] = value.map(item => {
          const index = positions.get(stableStringify(item));
          if (index === undefined || index <= previous) throw invalid();
          previous = index;
          return values[key][index];
        });
      } else {
        if (value !== null && typeof value === 'object') throw invalid();
        validateLegacyWorkshopValue(path.length === 1 && definition ? definition : { field: key, type }, value);
        readAuthorPath(values, path.slice(0, -1))[path.at(-1)] = value;
      }
    } catch { throw invalid(); }
  }
  try { validateMvuState(values, { id: templateId, version: 1, schema }); }
  catch { throw invalid(); }
  const { state, bound } = projection(template, values, definitions);
  const keys = [...bound].map(([key, { path, type, readonly }]) => ({ key, type, readonly, value: readAuthorPath(state, path) }));
  let opening;
  try { if (!prepared.openingPanel) opening = openingFor(body, template, footer); } catch { throw program(); }
  const openingPanel = prepared.openingPanel ?? opening?.panel;
  const diagnostics = [];
  const documents = [template.html, openingPanel?.html, '<style>' + template.css + '</style>', '<script>' + template.script + '</script>'];
  const external = prepared.external ?? documents.some(html => html && (declaredStPanelResources(html).length || declaredRemoteDocuments(html).length));
  if (external)
    diagnostics.push({ code: 'CARD_PREVIEW_EXTERNAL_BLOCKED', message: '隔离试填不加载外部资源，依赖它们的内容可能无法显示。' });
  const identity = { templateId, title: template.title, mode: 'isolated-interactive' };
  const entry = stateOnly ? identity : { ...identity, declaration: template, ...(openingPanel && { openingPanel }) };
  const preview = { keys, state, diagnostics, initialState: initial.state, templates: [entry], ...(stateOnly && { stateOnly }) };
  const reusable = opening?.cacheable ? remember(body, templateId, original, definitions, schema, openingPanel, external) : metadata;
  return { preview, metadata: reusable };
}

export function createInteractivePreview({ workingCards, authorizeInteractivePreview, cardRevision, previewState }) {
  const pending = new Map();
  let recent, newest;
  async function authorize(scope, current, templateId) {
    let version;
    try { version = await authorizeInteractivePreview({ scope, current, templateId }); }
    catch (cause) { throw cause?.code === 'WORKSHOP_COPY_STALE' ? stale() : denied(); }
    if (typeof version !== 'string' || !version.trim()) throw denied();
    return version;
  }
  return async input => {
    const result = { schema: 'card-preview@1', kind: 'ui-interactive', readOnly: true, diagnostics: [] };
    const ticket = Symbol();
    let key;
    try {
      fields(input, ['scope', 'kind', 'templateId', 'expectedRevision', 'cardRevision', 'variables', 'stateOnly']);
      const { stateOnly = false } = input;
      if (typeof stateOnly !== 'boolean') throw hostError('HOST_02_INPUT', 'stateOnly 须为布尔值');
      fields(input.scope, ['runtimeId', 'workId']);
      const scope = { ...input.scope }, templateId = required(input.templateId, 'templateId');
      required(scope.workId, 'workId');
      if (scope.runtimeId !== 'sillytavern' || typeof authorizeInteractivePreview !== 'function' || !workingCards) throw denied();
      if (!object(input.variables)) throw invalid();
      const variables = structuredClone(input.variables);
      const { expectedRevision, cardRevision: version } = input;
      key = JSON.stringify([scope.workId, templateId]);
      pending.set(key, ticket);
      newest = ticket;
      if (recent?.version !== version) recent = undefined;
      const read = async () => {
        let current;
        try { current = await workingCards.read(scope, { includePng: false }); } catch { throw stale(); }
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision || current.sourceChanged ||
            !version || version !== cardRevision(scope, current)) throw stale();
        return current;
      };
      const latest = () => {
        if (pending.get(key) !== ticket) throw hostError('CARD_PREVIEW_SUPERSEDED', '已有更新的试填请求');
      };
      const current = await read();
      const grant = await authorize(scope, current, templateId);
      latest();
      const identity = recent ? sourceIdentity(current, key, version, grant) : undefined;
      const reusable = recent?.identity === identity ? recent?.metadata : undefined;
      const { preview, metadata } = build(current.card, templateId, variables, previewState, stateOnly, reusable);
      const candidate = metadata && typeof current.stOrigin === 'string' && current.stOrigin
        ? { version, metadata, identity: identity ?? sourceIdentity(current, key, version, grant) } : undefined;
      const final = await read();
      if (!isDeepStrictEqual(current.card, final.card)) throw stale();
      if (grant !== await authorize(scope, final, templateId)) throw denied();
      latest();
      if (newest === ticket) recent = candidate;
      return { ...result, revision: current.revision, cardRevision: version, authorizationVersion: grant, ...preview };
    } catch (cause) {
      if (newest === ticket) recent = undefined;
      const known = ['HOST_02_INPUT', 'CARD_PREVIEW_AUTHORIZATION', 'WORKSHOP_COPY_STALE', 'CARD_PREVIEW_SUPERSEDED',
        'CARD_PREVIEW_PROGRAM', 'CARD_PREVIEW_SCHEMA', 'CARD_PREVIEW_TEMPLATE', 'CARD_PREVIEW_FIELD',
        'CARD_PREVIEW_VALUE', 'ORIGINAL_UI_CONFLICT', 'CUSTOM_UI_PRIVATE_DATA'];
      const error = known.includes(cause?.code) ? cause : binding();
      return { ...result, errors: [{ code: error.code, message: error.message }] };
    } finally {
      if (pending.get(key) === ticket) pending.delete(key);
    }
  };
}
