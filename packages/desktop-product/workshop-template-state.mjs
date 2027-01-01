import { isDeepStrictEqual } from 'node:util';
import { privateKey, privateString, safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { topCharacterPanelReader } from '../compatibility/st-compat/passive-character-panel.mjs';
import { normalizeLegacyWorkshopField, validateLegacyWorkshopValue } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { validateMvuState } from '../compatibility/st-compat/mvu-protocol.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';
import { applyCardBlockChanges, sourcePath, sourceValue } from './card-inspection-model.mjs';
import { checkTemplateMirrors, previewTemplate } from './card-inspection-service.mjs';
import { originalUiTemplatePaths } from './workshop-card-source-model.mjs';

const conflict = '同一模板编号有多份不同声明，请先核对原模板和镜像。';
const scalar = value => ['number', 'string', 'boolean'].includes(typeof value);
const publicText = value => typeof value === 'string' && value.trim() && !privateString(value);

// Use the original containers and positions. Two equal rows inside one array
// are ambiguous, not two copies of a declaration in different containers.
function templateGroups(card) {
  const paths = originalUiTemplatePaths(card);
  if (!card.data && card.character) {
    for (const path of originalUiTemplatePaths(card.character)) paths.push(['character', ...path]);
  }
  const groups = [], active = new Map();
  for (const path of paths) {
    sourceValue(card, path).forEach((row, index) => {
      if (!object(row)) return;
      const address = [...path, index];
      const id = publicText(row.id) ? row.id : undefined;
      const reason = !id ? '模板缺少有效编号。' : row.enabled === false || row.disabled ? '模板已停用。' : undefined;
      if (reason) groups.push({ row, id, paths: [address], reason });
      else {
        if (!active.has(id)) active.set(id, []);
        active.get(id).push({ row, path, address });
      }
    });
  }
  for (const [id, peers] of active) {
    const [{ row }] = peers;
    const different = peers.some(peer => !isDeepStrictEqual(peer.row, row));
    if (different || new Set(peers.map(peer => peer.path)).size !== peers.length) {
      for (const peer of peers) groups.push({ row: peer.row, paths: [peer.address], id, different,
        reason: different ? conflict : '同一来源的模板编号重复。' });
    } else groups.push({ row, id, paths: peers.map(peer => peer.address) });
  }
  return groups;
}

function declarations(schema) {
  if (typeof schema === 'string') {
    try { schema = JSON.parse(schema); }
    catch {
      // Prose has no machine limits. A broken object must not lose its limits silently.
      return ['{', '[', '"'].includes(schema.trim()[0]) ? null : {};
    }
  }
  return schema?.schema?.properties ?? schema?.fieldDefinitions ?? schema?.properties ?? schema ?? {};
}

function scalarRule(key, initial, spec) {
  // The legacy compiler also handles prose hints. Only explicit structured
  // constraints belong to this editor; text remains untouched on the card.
  const raw = object(spec) ? { ...spec, description: '' } : {};
  const rule = normalizeLegacyWorkshopField(key, raw, initial, key);
  if (rule.type === 'any') rule.type = typeof initial;
  const property = { type: rule.type };
  for (const name of ['minLength', 'maxLength']) if (raw[name] != null) property[name] = raw[name];
  if (!rule.numericType) for (const name of ['minimum', 'maximum']) if (rule[name] !== undefined) property[name] = rule[name];
  if (rule.enum !== undefined) {
    if (!Array.isArray(rule.enum) || !rule.enum.every(value => typeof value === typeof initial))
      throw hostError('WORKSHOP_STATE_VALUE', '枚举值须符合原标量类型。');
    safeJson(rule.enum, true);
  }
  function validate(value) {
    safeJson(value, true);
    validateLegacyWorkshopValue(rule, value);
    validateMvuState({ [key]: value }, { id: key, version: 1, schema: { type: 'object', properties: { [key]: property } } });
  }
  validate(initial);
  return { validate, readonly: rule.readonly || raw.readonly === true || raw.readOnly === true,
    details: { type: rule.enum ? 'enum' : rule.type, label: publicText(rule.label) ? rule.label : key,
      ...(rule.enum && { options: rule.enum }), ...(rule.minimum !== undefined && { min: rule.minimum }),
      ...(rule.maximum !== undefined && { max: rule.maximum }) } };
}

function inspect(card, selected) {
  const rows = [], diagnostics = [], panels = [];
  const body = card.data ?? card.character ?? card;
  const groups = templateGroups(card);
  const tops = groups.filter(({ row, reason }) => !reason && row.placement === 'top' && object(row.initialVariableState));
  let updates, signedTop;
  try {
    // Check the existing reader's source constraints offline, never mount a panel or run its scripts.
    const compiled = compileStShellCard({ input: card, ...(tops.length && { cardUi: { iframe: true },
      authorScripts: { kind: 'html-click-callback', enabled: true } }) });
    updates = compiled.sessionUpdates;
    if (tops.length) {
      const readTop = topCharacterPanelReader(compiled, { ejsEnabled: true });
      if (readTop) signedTop = tops.find(({ row, id }) => readTop(row.initialVariableState)?.id === id);
    }
  } catch (error) {
    diagnostics.push({ code: error.code ?? 'CARD_PREVIEW_FAILED', message: '无法核实当前作品的运行更新协议，请核对原稿。' });
  }
  for (const group of groups) {
    const { row, id, paths } = group;
    if (!object(row.initialVariableState)) continue;
    let reason = group.reason, different = group.different, panel;
    if (!reason) {
      try { panel = previewTemplate(card, body, { templateId: id }).templates[0]; }
      catch (error) {
        if (error.code === 'ORIGINAL_UI_CONFLICT') { different = true; reason = conflict; }
        diagnostics.push({ code: error.code ?? 'CARD_PREVIEW_FAILED', message: '无法被动预览模板 ' + id + '，请核对原声明与绑定。' });
      }
    } else if (different) diagnostics.push({ code: 'ORIGINAL_UI_CONFLICT', message: conflict });
    if (group === signedTop && isDeepStrictEqual(row.variableState, row.initialVariableState))
      reason ??= '原作同时声明了初值和当前表，两者须一致才能显示顶栏。为保留顶栏，此处只读。';
    const definitions = declarations(row.variableSchema);
    if (!definitions) reason ??= '模板声明格式有误，请先核对原稿。';
    for (const [key, initial] of Object.entries(row.initialVariableState)) {
      if (!scalar(initial) || !publicText(key) || key.split('.').some(privateKey) ||
          typeof initial === 'string' && privateString(initial)) continue;
      const spec = Array.isArray(definitions) ? definitions.find(item => (item?.key ?? item?.name ?? item?.id) === key)
        : definitions && Object.hasOwn(definitions, key) ? definitions[key] : undefined;
      let rule, blocked = reason;
      try { rule = scalarRule(key, initial, spec); }
      catch { blocked ??= '初值和原变量声明不一致，请先核对原稿。'; }
      if (rule?.readonly) blocked ??= '原声明将该项设为只读。';
      const updater = rule?.readonly ? '原声明固定不变' : updates && updates.id === id && !updates.unsupported &&
        updates.fields?.some(field => field.field === key) && !blocked ? '主笔按原模板更新，宿主校验后写入' : '按原作协议核对，未确认本项的更新来源';
      const field = { key, initial, type: typeof initial, label: key, ...rule?.details,
        paths: paths.map(path => [...path, 'initialVariableState', key]), editable: !blocked,
        ...(blocked && { reason: blocked }), updater, panels: panel?.bindings.includes(key) ? [id] : [],
        ...(id && { templateId: id }) };
      rows.push({ field, different, validate: rule?.validate });
    }
    if (panel && id === selected) {
      panels.push({ id, title: publicText(panel.title) ? panel.title : id, documentHtml: panel.documentHtml });
      for (const { code, message } of panel.diagnostics) diagnostics.push({ code, message });
    }
  }
  if (!rows.length) diagnostics.push({ code: 'WORKSHOP_STATE_FIELD', message: '没有可展示的模板标量初值。' });
  return { rows, fields: rows.map(row => row.field), diagnostics, panels, signedTopId: signedTop?.id };
}

export function workshopTemplateState(current, change) {
  const original = inspect(current.card);
  if (change === undefined) return { fields: original.fields, diagnostics: original.diagnostics };
  fields(change, ['paths', 'value'], 'WORKSHOP_STATE_FIELD');
  const target = original.rows.find(({ field }) => isDeepStrictEqual(change.paths, field.paths));
  if (target?.different) throw hostError('ORIGINAL_UI_CONFLICT', conflict);
  if (!target?.field.editable) throw hostError('WORKSHOP_STATE_FIELD', '请选择可编辑初值，并原样提交全部关联路径。');
  try { target.validate(change.value); }
  catch { throw hostError('WORKSHOP_STATE_VALUE', '初值不符合原声明的类型或约束。'); }
  const card = applyCardBlockChanges(current.card, target.field.paths.map(path => ({ path: sourcePath(path), value: change.value })));
  checkTemplateMirrors(current.card, card);
  const { fields: updated, diagnostics, panels, signedTopId } = inspect(card, target.field.templateId);
  if (original.signedTopId && original.signedTopId === target.field.templateId && signedTopId !== original.signedTopId)
    throw hostError('WORKSHOP_STATE_VALUE', '修改「' + target.field.key + '」后，原作顶栏将无法显示。请恢复原值或换一个符合顶栏显示要求的值。');
  return { card, fields: updated, diagnostics, preview: { panels, diagnostics } };
}
