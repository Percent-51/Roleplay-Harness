import { isDeepStrictEqual } from 'node:util';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { normalizePack, packForSession } from '../agent-tavern-runtime/pack.mjs';
import { authorRuleProjection, fieldReferences, settlementBookRules } from '../agent-tavern-runtime/author-state-rules.mjs';
import { writerLore } from '../agent-tavern-runtime/writer-isolation.mjs';
import { atWorldbookIdCounts } from './workshop-edit-card-policy.mjs';
import { jsonData } from '../agent-tavern-runtime/protocol.mjs';
import { compileDisplayTemplate } from '../compatibility/play-display-regex.mjs';

const text = { type: 'string' };
const hudFields = {
  title: text, fields: { type: 'array', items: text }, html: text, css: text,
  differences: { type: 'array', description: '面板只读差额的完整顺序，[] 清空。left 减 right；两项须同单位、同数值类型，均在 fields 明列。仅 floorZero:true 将负数显示为零。',
    items: { type: 'object', additionalProperties: false, required: ['label', 'left', 'right'],
      properties: { label: text, left: text, right: text, floorZero: { type: 'boolean' } } } },
};
const variableFields = {
  operation: { type: 'string', enum: ['add', 'patch'] }, key: text,
  rule: { type: 'object', description: '新增须给 type 和 initial；局改只给变化的属性。不可修改权限或原协议，格式见 settlement 分册。' },
};
export const atStatePatchSchema = {
  type: 'object', additionalProperties: false, required: ['expectedRevision'],
  properties: {
    expectedRevision: { type: 'integer', minimum: 0 }, expectedSourceRevision: text,
    variables: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false,
      required: Object.keys(variableFields), properties: variableFields } },
    hud: { type: 'object', additionalProperties: false, properties: hudFields },
  },
};

const invalid = message => hostError('AGENT_PROPOSAL_INVALID', message);
const openingOverrides = rows => (rows ?? []).flatMap((row, index) => row?.stateSchema ? [index] : []);

// projectVisualUi lists all fields by default. Only an explicit numeric
// binding can authorize a value in an isolated trial report.
export function workshopHudIndex(card) {
  const fields = card.ui?.hud?.fields;
  const listed = Array.isArray(fields) ? new Set(fields) : null;
  return {
    listMode(key) {
      if (fields === undefined) return 'default';
      if (!listed) return 'invalid';
      return listed.has(key) ? 'explicit' : 'omitted';
    },
    canWatch(key) {
      return typeof key === 'string' && key.trim().length > 0 && !card.authorState?.namespaced &&
        listed !== null && listed.has(key) && Object.hasOwn(card.stateSchema, key) &&
        ['integer', 'number'].includes(card.stateSchema[key]?.type);
    },
  };
}

// visualInputs withholds panel-local roots from all three generic surfaces.
// List membership still describes the draft, never a grant to see the root.
const scopeOf = card => card.authorState?.namespaced ? { stateScope: 'template-local' } : {};

function templateReferences(card, selected) {
  const state = card.authorState;
  if (!state?.enabled || state.protocol !== 'merge' || !state.uiTemplates?.length) return;
  const panels = new Map();
  for (const [index, panel] of (card.ui?.author_templates ?? []).entries())
    panels.set(panel.id, panels.has(panel.id) ? null : { index, sourcePath: panel.sourcePath });
  for (const { id, sourcePath, fields } of state.uiTemplates) {
    if (state.namespaced && !selected.has(id)) continue;
    const ref = { id, ...(sourcePath && { sourcePath }) };
    const panel = panels.get(id);
    if (panel && (!state.namespaced || sourcePath && sourcePath === panel.sourcePath)) ref.panelIndex = panel.index;
    const names = new Set(fields.map(row => row.field));
    if (state.namespaced) ref.localKeys = [...names];
    for (const key of state.namespaced ? [id] : names) {
      const item = selected.get(key);
      if (item) (item.templateRefs ??= []).push(ref);
    }
  }
}

function pointDisplay(card, keys, before) {
  const hud = workshopHudIndex(card);
  const selected = new Map();
  const include = key => {
    if (!selected.has(key)) selected.set(key, { hudList: hud.listMode(key), textBindings: [], watchHudBase: hud.canWatch(key) });
  };
  for (const key of keys) include(key);
  const templateIssues = [], bindings = [];
  for (const surface of ['hud', 'inline_card', 'panel_stage']) {
    const { html, css } = card.ui?.[surface] ?? {};
    if (!html) continue;
    try {
      for (const { path } of compileDisplayTemplate({ html, css }).bindings) {
        if (path.length !== 1) continue;
        if (before && html !== before.ui?.[surface]?.html) include(path[0]);
        bindings.push({ surface, key: path[0] });
      }
    } catch (error) {
      // A manual draft may still need repair. Compiler errors can contain the entire template.
      if (!['DISPLAY_BINDING', 'DISPLAY_CSS', 'DISPLAY_TEMPLATE_UNSAFE'].includes(error.code)) throw error;
      templateIssues.push({ surface, code: error.code });
    }
  }
  // A new binding on the last surface can also use a key on the first.
  for (const { surface, key } of bindings) {
    const row = selected.get(key);
    if (row && !row.textBindings.includes(surface)) row.textBindings.push(surface);
  }
  // A point read may name just one operand. Return references, not the
  // other operand, the author's label, or a value from a different opening.
  const differences = card.ui?.hud?.differences;
  if (Array.isArray(differences)) differences.forEach((row, index) => {
    for (const key of new Set([row?.left, row?.right])) {
      const target = selected.get(key);
      if (target) (target.differenceRows ??= []).push(index);
    }
  });
  templateReferences(card, selected);
  return { ...scopeOf(card), displayByKey: Object.fromEntries(selected), ...(templateIssues.length && { templateIssues }) };
}

// A display-only edit can leave every variable untouched. Report its actual
// operands without copying the schema, initial values or the rest of the HUD.
export function candidateAtDisplay(before, card, editedKeys) {
  const keys = new Set(editedKeys ?? Object.keys(card.stateSchema ?? {}).filter(key =>
    !isDeepStrictEqual(card.stateSchema[key], before.stateSchema?.[key])));
  const differences = card.ui?.hud?.differences ?? [];
  const changed = !isDeepStrictEqual(differences, before.ui?.hud?.differences ?? []);
  if (changed) for (const { left, right } of differences) { keys.add(left); keys.add(right); }
  const prior = before.ui?.hud?.fields, next = card.ui?.hud?.fields;
  if (!isDeepStrictEqual(prior, next)) {
    const was = new Set(Array.isArray(prior) ? prior : []), now = new Set(next);
    for (const key of now) if (!was.has(key)) keys.add(key);
    // Becoming explicit changes the binding even for a previously visible key.
    // Only the removal check needs the old HUD's implicit display list.
    const previouslyListed = prior === undefined && Array.isArray(next) &&
      !before.authorState?.namespaced && !card.authorState?.namespaced ? Object.keys(before.stateSchema ?? {}) : was;
    for (const key of previouslyListed) if (!now.has(key) && Object.hasOwn(card.stateSchema, key)) keys.add(key);
  }
  const display = pointDisplay(card, keys, before);
  if (!Object.keys(display.displayByKey).length && !changed && !display.stateScope) return;
  return { ...display, ...(changed && { differences: structuredClone(differences) }) };
}

// A preflight can establish potential links, never a receipt. Let the ordinary
// settlement reader decide which public native entries can use a HUD label.
function openingLabelRules(pack, opening) {
  let active = packForSession(pack, opening);
  const refreshed = authorRuleProjection(active, { refreshOnly: true });
  if (refreshed) active = { ...active, ...refreshed };
  const byId = new Map(writerLore(active, opening).map(row => [row.id, row]));
  // A public entry can lose its binding even when the HUD is now empty.
  const book = active.authorArithmetic || !active.ui.hud?.fields?.length ? []
    : settlementBookRules(active, [...byId.keys()], undefined, () => ({ byId, originals: byId }));
  return { byId, bindings: new Map(book.filter(row => row.fieldLabels).map(row => [row.rule.entryId, row])) };
}

export function atFieldBindingIssues(before, candidate) {
  if (!before?.worldbook?.length || !before.ui?.hud?.fields?.length || before.stCompatibility ||
      [before, candidate].some(card => (card.cardOrigin?.family ?? 'native') !== 'native')) return [];
  const keys = Object.keys(before.stateSchema);
  if (isDeepStrictEqual(before.ui.hud.fields, candidate.ui?.hud?.fields) &&
      keys.length === Object.keys(candidate.stateSchema).length && keys.every(key =>
        Object.hasOwn(candidate.stateSchema, key) && before.stateSchema[key].label === candidate.stateSchema[key].label)) return [];

  const original = normalizePack(before), next = normalizePack(candidate);
  const issues = [];
  for (const [openingMode, group] of [['normal', 'openings'], ['group', 'groupOpenings']]) {
    const count = Math.min(original[group]?.length ?? 0, next[group]?.length ?? 0);
    for (let openingIndex = 0; openingIndex < count; openingIndex++) {
      const opening = { openingMode, openingIndex };
      const prior = openingLabelRules(original, opening).bindings;
      if (!prior.size) continue;
      const current = openingLabelRules(next, opening);
      for (const [entryId, { index, rule, fieldLabels }] of prior) {
        if (current.byId.get(entryId)?.text !== rule.text) continue;
        const labels = current.bindings.get(entryId)?.fieldLabels ?? {};
        for (const [beforeKey, label] of Object.entries(fieldLabels)) {
          if (labels[beforeKey] === label) continue;
          const afterKey = Object.keys(labels).find(key => labels[key] === label) ?? null;
          const change = afterKey === null ? '失去唯一对应' : '改指 ' + afterKey;
          issues.push({ kind: 'at-field-binding', code: 'AT_FIELD_BINDING_CHANGED', entryId, ...opening,
            sourcePath: 'worldbook[' + index + '].text', beforeKey, afterKey,
            message: '原条 ' + entryId + ' 对 ' + beforeKey + ' 的引用将' + change + '。请保留原变量的唯一标签和面板绑定后重新预检。' });
        }
      }
    }
  }
  return issues;
}

// Match checkedHudKeys in the trial runner. The opening may replace the
// entire schema; a key absent there must not inherit the base value.
function pointOpening(card, keys, index, displayByKey) {
  if (!keys || !Number.isSafeInteger(index) || index < 0 || !Array.isArray(card.openings) || index >= card.openings.length)
    throw hostError('AGENT_DRAFT_READ', '请同时点名已有变量和普通开场序号，第一条开场从 0 开始。');
  const active = packForSession(card, { openingIndex: index });
  if (!object(active.stateSchema)) throw hostError('AGENT_DRAFT_READ', '请先核对所选开场的变量声明。');
  const hud = workshopHudIndex(active);
  const byKey = Object.fromEntries(keys.map(key => {
    const rule = Object.hasOwn(active.stateSchema, key) ? active.stateSchema[key] : undefined;
    const watchHud = displayByKey[key].watchHudBase && hud.canWatch(key);
    return [key, { type: typeof rule?.type === 'string' ? rule.type : null, watchHud,
      ...(watchHud && Number.isFinite(rule.initial) && { initial: rule.initial }) }];
  }));
  return { index, independent: active !== card, ...scopeOf(active), byKey };
}

// The working copy can be ahead of an extracted rule. Rejoin by unique ID
// and exact text, not title, position or a remembered activation. Only scan
// indexed rule bodies, using the same field boundaries as settlement.
function pointRuleRefs(card, keys) {
  if (card.authorState?.namespaced || !card.authorStateRules?.length) return [];
  const indexed = new Map();
  for (const rule of card.authorStateRules) {
    if (rule.source === 'worldbook') indexed.set(rule.entryId, rule.text);
  }
  if (!indexed.size) return [];
  const requested = new Set(keys);
  const counts = atWorldbookIdCounts(card.worldbook, !card.stCompatibility);
  const originals = new Map();
  for (const entry of card.stCompatibility?.worldbook.entries ?? []) {
    if (indexed.has(entry.id)) originals.set(entry.id, originals.has(entry.id) ? null : entry);
  }
  const refs = [];
  const active = row => row && row.enabled !== false && !row.disabled && !row.disable;
  for (const [index, row] of card.worldbook.entries()) {
    if (!active(row) || counts.get(row.id) !== 1 || typeof row.text !== 'string' || indexed.get(row.id) !== row.text) continue;
    const original = originals.get(row.id);
    if (card.stCompatibility && (!active(original) || original.content !== row.text)) continue;
    const referenced = new Set();
    for (const { root } of fieldReferences(row.text, card.stateSchema, { keys: requested })) referenced.add(root);
    if (referenced.size) refs.push({ entryId: row.id, title: row.title, sourcePath: `worldbook[${index}].text`,
      keys: [...referenced] });
  }
  return refs;
}

/** 只给声明目录或点名的原规则与显示位置，不把显示引用当作结算。 */
export function readAtState({ card, revision, sourceRevision, sourceChanged }, input) {
  fields(input, ['keys', 'openingIndex']);
  const schema = card.stateSchema ?? {}, { keys, openingIndex } = input;
  if (keys !== undefined && (!Array.isArray(keys) || !keys.length ||
      keys.some(key => typeof key !== 'string' || !Object.hasOwn(schema, key))))
    throw hostError('AGENT_DRAFT_READ', '请用当前变量目录中的准确名称。');
  const detail = keys ? { keys, stateSchema: Object.fromEntries(keys.map(key => [key, schema[key]])), ...pointDisplay(card, keys) }
    : { keys: Object.keys(schema), hud: card.ui?.hud ?? null, ...scopeOf(card) };
  if (keys) {
    const refs = pointRuleRefs(card, keys);
    if (refs.length) detail.ruleRefs = refs;
  }
  if (openingIndex !== undefined) detail.opening = pointOpening(card, keys, openingIndex, detail.displayByKey);
  return structuredClone({ revision, sourceRevision, sourceChanged: !!sourceChanged, ...detail,
    openingOverrides: { normal: openingOverrides(card.openingStates), group: openingOverrides(card.groupOpeningStates) },
    authorProtocol: card.authorState?.enabled ? card.authorState.protocol : null,
    declaredFormulas: card.declaredFormulas === 'on', declaredOwners: card.declaredOwners === 'on',
    supportsStatusBar: !card.stCompatibility });
}

/** 只合并指定声明和固定面板；类型、边界、作者权属和模板绑定交原作品包校验。 */
export function mergeAtStatePatch({ card, revision, sourceRevision, sourceChanged }, patch) {
  fields(patch, Object.keys(atStatePatchSchema.properties), 'AGENT_PROPOSAL_INVALID');
  if (revision !== patch.expectedRevision || sourceRevision !== patch.expectedSourceRevision ||
      (sourceRevision !== undefined && sourceChanged))
    throw hostError('AGENT_DRAFT_CHANGED', '请用 read_at_state 核对当前草稿和底本修订。');
  const { variables, hud } = patch, changes = [], keys = new Set();
  if (variables !== undefined) {
    if (!Array.isArray(variables) || !variables.length) throw invalid('variables 需要至少一项声明。');
    const schema = { ...card.stateSchema };
    for (const entry of variables) {
      fields(entry, Object.keys(variableFields), 'AGENT_PROPOSAL_INVALID');
      const { operation, key, rule } = entry;
      if (typeof key !== 'string' || !key.trim() || keys.has(key)) throw invalid('变量名不能为空或重复。');
      if (!object(rule) || !Object.keys(rule).length) throw invalid('请给出本次变量声明的变化。');
      if (['readonly', 'schema', 'schemaInferred'].some(field => Object.hasOwn(rule, field)))
        throw invalid('变量局改不能修改只读标记、作者协议或推断来源。');
      const exists = Object.hasOwn(schema, key);
      if (operation !== (exists ? 'patch' : 'add')) throw invalid(exists ? '已有同名变量，局改请用 patch。' : '新增变量请用 add。');
      const next = exists ? { ...schema[key], ...rule } : rule;
      if (isDeepStrictEqual(schema[key], next)) throw invalid('这项声明与原值相同：' + key);
      jsonData({ [key]: next });
      schema[key] = next;
      keys.add(key);
    }
    changes.push({ id: 'stateSchema', value: schema });
  }
  if (hud !== undefined) {
    fields(hud, Object.keys(hudFields), 'AGENT_PROPOSAL_INVALID');
    if (!Object.keys(hud).length) throw invalid('请给出要修改的面板属性。');
    for (const [key, value] of Object.entries(hud)) {
      if (key === 'differences') {
        // The pack validator checks each row against the merged HUD and schema.
        if (!Array.isArray(value)) throw invalid('differences 需要差额行数组。');
      } else if (key === 'fields') {
        if (!Array.isArray(value) || value.some(name => typeof name !== 'string')) throw invalid('fields 需要变量名数组。');
      } else if (typeof value !== 'string') throw invalid('标题、HTML 和 CSS 须为文本。');
    }
    const value = { ...card.ui?.hud, ...hud };
    if (isDeepStrictEqual(card.ui?.hud, value)) throw invalid('面板与当前值相同。');
    changes.push({ id: 'ui', value: { ...card.ui, hud: value } });
  }
  if (!changes.length) throw invalid('请给出变量或面板的改动。');
  return { changes, receipt: { keys: [...keys], hud: hud !== undefined } };
}
