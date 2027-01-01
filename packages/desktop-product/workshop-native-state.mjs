import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { initialState, normalizePack, PACK_FORMAT, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { extractDeclaredFormulas } from '../agent-tavern-runtime/declared-formulas.mjs';
import { activeOwnerRules } from '../agent-tavern-runtime/declared-owners.mjs';
import { projectVisualUi } from '../agent-tavern-runtime/visual-ui.mjs';
import { buildStaticDisplayDocument } from '../client/runtime-shell/custom-ui/sandboxed-surface.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { atFieldBindingIssues, mergeAtStatePatch, readAtState } from './workshop-at-state.mjs';

const types = new Set(['integer', 'number', 'boolean', 'string', 'enum']);
const wrongField = () => hostError('WORKSHOP_STATE_FIELD', '请重新读取作品，选择当前可编辑的初值或显示名。');
const wrongValue = () => hostError('WORKSHOP_STATE_VALUE', '请核对初值的类型、范围、可选值和作品规则。');

const supportsBaseState = card => card?.format === PACK_FORMAT && card.stCompatibility === undefined &&
  !card.authorState?.enabled && !card.authorSettlement;

function describe(current, pack, atSource) {
  const keys = Object.keys(pack.stateSchema);
  const diagnostics = [];
  if (!keys.length) return { fields: [], diagnostics: [{ code: 'AT_STATE_EMPTY', message: '作品没有声明基础变量。' }] };
  const { displayByKey, openingOverrides } = readAtState({ ...current, card: pack }, { keys });
  for (const [mode, label] of [['normal', '普通'], ['group', '群聊']]) {
    const indexes = openingOverrides[mode];
    if (indexes.length) diagnostics.push({ code: 'AT_OPENING_OVERRIDE',
      message: label + '开场第 ' + indexes.map(n => n + 1).join('、') + ' 项有独立变量表，不沿用本次基础初值。' });
  }
  const formulas = new Set(pack.declaredFormulas === 'on' ? extractDeclaredFormulas(pack).ownedFields : []);
  const owners = activeOwnerRules(pack);
  const ownerUpdates = new Map();
  for (const { nameField, fields } of owners?.groups ?? []) {
    for (const key of fields) ownerUpdates.set(key, key === nameField
      ? '姓名用于核对人物归属，回合结算不能改名。'
      : '回合结算须有本人行动或反应的当轮原文证据才能更新。');
  }
  for (const { fields } of owners?.blocked ?? []) {
    for (const key of fields) ownerUpdates.set(key, '人物归属声明冲突，回合结算不能改写这一组。');
  }
  // A draft can remove or replace cardOrigin. Check the library pack from
  // this read, including after an adopted draft has been rebased.
  const fromLibrary = current.sourceRevision && !current.sourceChanged && !current.generation &&
    atSource?.sourceRevision === current.sourceRevision && atSource.card?.id === pack.id && atSource.card.version === pack.version;
  const nativeSource = fromLibrary && supportsBaseState(atSource.card) &&
    [atSource.card, pack].every(card => (card.cardOrigin?.family ?? 'native') === 'native');
  // projectVisualUi derives the displayed clock label from both string roots.
  const clock = typeof pack.stateSchema.timeDisplay?.initial === 'string' &&
    typeof pack.stateSchema.hourDisplay?.initial === 'string';
  if (clock) diagnostics.push({ code: 'AT_STATE_DISPLAY_CLOCK',
    message: '时间标签按 hourDisplay 显示小时，不会改写 timeDisplay 的原值。' });
  const fields = keys.map(key => {
    const rule = pack.stateSchema[key];
    const refs = [displayByKey[key]];
    if (clock && key === 'hourDisplay') refs.push(displayByKey.timeDisplay);
    const panels = ['hud', 'inline_card', 'panel_stage'].filter(id => refs.some(ref =>
      id === 'hud' && ref.hudList !== 'omitted' || ref.textBindings.includes(id)));
    const scalar = types.has(rule.type);
    const reason = rule.readonly ? '作者声明为固定值。' : !scalar ? '这里只能试填标量初值。' : undefined;
    const updater = rule.readonly ? '固定值，回合结算不改写。' : formulas.has(key) ? '由作品声明的公式更新。'
      : ownerUpdates.get(key) ?? '由回合结算按变量声明更新。';
    return { key, label: rule.label ?? key, type: rule.type, initial: scalar ? rule.initial : null,
      paths: [['stateSchema', key, 'initial']], editable: !reason, ...(reason && { reason }), updater, panels,
      ...(nativeSource && !reason && Object.hasOwn(rule, 'label') && { labelPaths: [['stateSchema', key, 'label']] }),
      ...(rule.min !== undefined && { min: rule.min }), ...(rule.max !== undefined && { max: rule.max }),
      ...(rule.type === 'enum' && { options: [...rule.enum] }) };
  });
  if (!nativeSource && fields.some(row => row.editable && Object.hasOwn(pack.stateSchema[row.key], 'label'))) {
    diagnostics.push({ code: 'AT_LABEL_SOURCE', message: fromLibrary
      ? '这份作品保留了兼容来源，不能在这里改原生变量的显示名。'
      : '仅凭当前工作稿无法确认正式底本的来源，暂时不能改显示名。' });
  }
  return { fields, diagnostics };
}

function preview(pack, field) {
  if (!field.panels.length) return { panels: [], diagnostics: [{ code: 'AT_STATE_NO_PANEL', message: '当前面板未引用这一项。' }] };
  // Identify the base projection independently of any live delivery or selected opening.
  const session = { sessionId: 'workshop-preview', branchId: 'base', revision: 0,
    state: initialState(pack), turns: [], progress: { chapter: 0, beat: 0 } };
  const { surfaces } = projectVisualUi({ pack, session, showActionChoices: false });
  const panels = surfaces.filter(row => field.panels.includes(row.kind)).map(({ kind, title, html, css }) => ({
    id: kind, title, documentHtml: buildStaticDisplayDocument({ html, css, nonce: randomUUID(), token: randomUUID() }),
  }));
  return { panels, diagnostics: [] };
}

export function workshopNativeState(current, change, atSource) {
  const { card, revision, sourceRevision } = current;
  if (!supportsBaseState(card)) {
    if (change !== undefined) throw wrongField();
    return { fields: [], diagnostics: [{ code: 'AT_STATE_SCOPE', message: '这里只支持原生 AT 基础变量，不改写兼容来源或作者协议。' }] };
  }
  const pack = normalizePack(card);
  const original = describe(current, pack, atSource);
  if (change === undefined) return original;
  const rename = original.fields.find(row => row.labelPaths && isDeepStrictEqual(row.labelPaths, change?.paths));
  const field = rename ?? original.fields.find(row => isDeepStrictEqual(row.paths, change?.paths));
  if (!field?.editable) throw wrongField();
  const { value } = change;
  const property = rename ? 'label' : 'initial';
  if (rename) {
    if (typeof value !== 'string' || !value.trim()) throw hostError('WORKSHOP_STATE_VALUE', '请填写非空的变量显示名。');
  } else if (!['string', 'number', 'boolean'].includes(typeof value)) throw wrongValue();
  if (value === field[property]) return { card, ...original, preview: preview(pack, field) };

  // Validate with the runtime pack, but return the unnormalised draft so that
  // generated defaults, entry IDs and unrelated author metadata stay untouched.
  let candidate, checked;
  try {
    const { changes } = mergeAtStatePatch(current, { expectedRevision: revision, expectedSourceRevision: sourceRevision,
      variables: [{ operation: 'patch', key: field.key, rule: { [property]: value } }] });
    candidate = { ...card, stateSchema: changes[0].value };
    checked = normalizePack(candidate);
    validateRuleAdoption(checked, pack);
  } catch (error) {
    if (['STATE_INVALID', 'INPUT_INVALID', 'AGENT_PROPOSAL_INVALID', 'PACK_INVALID', 'AT_RULES_STALE'].includes(error.code)) {
      if (rename) throw hostError('WORKSHOP_STATE_VALUE', '该显示名不符合原作声明，请保留原名并核对变量规则。');
      throw wrongValue();
    }
    throw error;
  }
  if (rename) {
    const [issue] = atFieldBindingIssues(card, candidate);
    if (issue) throw hostError('WORKSHOP_STATE_VALUE', issue.message);
  }
  const updated = describe(current, checked, atSource);
  return { card: candidate, ...updated, preview: preview(checked, updated.fields.find(row => row.key === field.key)) };
}
