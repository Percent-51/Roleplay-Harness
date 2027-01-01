import { clone, failure, identifier, object, requireText } from './protocol.mjs';
import { isDeepStrictEqual } from 'node:util';

export function stateConditionMatches(condition, state) {
  const value = state[condition.key];
  return condition.op === 'eq' ? value === condition.value : condition.op === 'gte' ? value >= condition.value : value <= condition.value;
}
export function validateStateCondition(condition, schema) {
  if (!object(condition) || Object.keys(condition).some(key => !['key', 'op', 'value'].includes(key)) ||
    !Object.hasOwn(schema, condition.key) || !['eq', 'gte', 'lte'].includes(condition.op)) throw failure('PACK_INVALID', '行动条件无效');
  const rule = schema[condition.key], value = condition.value;
  if (condition.op !== 'eq' && !['number', 'integer'].includes(rule.type)) throw failure('PACK_INVALID', '行动大小比较只用于数值');
  if (!(rule.type === 'integer' ? Number.isSafeInteger(value) : rule.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : rule.type === 'boolean' ? typeof value === 'boolean' : rule.type === 'enum' ? rule.enum.includes(value) : typeof value === 'string')) throw failure('PACK_INVALID', '行动条件值类型无效');
}
export function validateActionCatalog(catalog, schema) {
  if (!object(catalog) || Object.keys(catalog).some(key => !['resources', 'actions'].includes(key)) || !Array.isArray(catalog.resources) ||
    !Array.isArray(catalog.actions) || catalog.actions.length < 2 || catalog.actions.length > 40) throw failure('PACK_INVALID', '行动目录需要资源声明与2–40个行动');
  const resources = new Set(), actions = new Set();
  for (const resource of catalog.resources) {
    if (!object(resource) || Object.keys(resource).some(key => !['id', 'kind', 'stateKey', 'values'].includes(key)) || !['item', 'place'].includes(resource.kind) ||
      !Object.hasOwn(schema, resource.stateKey) || !Array.isArray(resource.values) || !resource.values.length) throw failure('PACK_INVALID', '资源须绑定已获得或可用状态');
    identifier(resource.id, '资源ID');
    if (resources.has(resource.id)) throw failure('PACK_INVALID', '资源ID重复'); resources.add(resource.id);
    resource.values.forEach(value => validateStateCondition({ key: resource.stateKey, op: 'eq', value }, schema));
  }
  for (const action of catalog.actions) {
    if (!object(action) || Object.keys(action).some(key => !['id', 'label', 'input', 'when', 'resourceIds'].includes(key))) throw failure('PACK_INVALID', '行动只能声明文案、条件与资源引用');
    identifier(action.id, '行动ID'); requireText(action.label, '行动标签'); requireText(action.input, '行动输入');
    if (actions.has(action.id)) throw failure('PACK_INVALID', '行动ID重复'); actions.add(action.id);
    if (!Array.isArray(action.when ?? []) || !Array.isArray(action.resourceIds ?? []) ||
      (action.resourceIds ?? []).some(id => !resources.has(id))) throw failure('PACK_INVALID', '行动引用未声明资源');
    (action.when ?? []).forEach(condition => validateStateCondition(condition, schema));
  }
  if (new Set(catalog.actions.map(action => action.input)).size !== catalog.actions.length) throw failure('PACK_INVALID', '行动输入不能重复');
  return catalog;
}
export function availableActions(pack, state) {
  if (!pack.actionCatalog) return null;
  const allowed = new Set(pack.actionCatalog.resources.filter(resource => resource.values.includes(state[resource.stateKey])).map(resource => resource.id));
  return pack.actionCatalog.actions.filter(action => (action.when ?? []).every(condition => stateConditionMatches(condition, state)) &&
    (action.resourceIds ?? []).every(id => allowed.has(id))).map(action => ({ actionId: action.id, label: action.label, input: action.input }));
}
/** Resolve only author-owned prose. A model's metadata is never evidence that an item exists. */
export function resolveCatalogOptions(pack, sourceState, result, nextState = sourceState) {
  if (!pack.actionCatalog) return null;
  if (usesSceneSuggestions(pack) && !Object.hasOwn(result, 'optionIds')) return null;
  const before = new Map(availableActions(pack, sourceState).map(action => [action.actionId, action]));
  const after = new Set(availableActions(pack, nextState).map(action => action.actionId));
  let ids;
  if (Object.hasOwn(result, 'optionIds')) {
    if (Object.hasOwn(result, 'options')) throw failure('OPTION_CATALOG_INVALID', '不能同时传optionIds与自由文案');
    ids = result.optionIds;
  } else {
    if (!Array.isArray(result.options)) throw failure('OPTION_CATALOG_INVALID', '目录模式需要optionIds');
    ids = result.options.map(option => {
      if (!object(option) || Object.keys(option).sort().join(',') !== 'input,label') throw failure('OPTION_CATALOG_INVALID', '旧选项只接受完全匹配的label/input');
      const match = [...before.values()].find(action => action.label === option.label && action.input === option.input);
      if (!match) throw failure('OPTION_CATALOG_INVALID', '建议文案未在当前受权目录中');
      return match.actionId;
    });
  }
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4 || new Set(ids).size !== ids.length ||
    ids.some(id => typeof id !== 'string' || !before.has(id) || !after.has(id))) throw failure('OPTION_CATALOG_INVALID', '选项须是2–4个当前可用且结算后仍可用的不同ID');
  return { optionIds: clone(ids), options: ids.map(id => { const action = before.get(id); return { label: action.label, input: action.input }; }) };
}
export function visibleOptions(pack, session, turn) {
  if (!turn?.settled) return [];
  if (!pack.actionCatalog || usesSceneSuggestions(pack) || turn.perceptionSuggestions) return clone(turn.options);
  const available = availableActions(pack, session.state);
  return turn.options.filter(option => available.some(action => action.label === option.label && action.input === option.input)).map(clone);
}
export const openStoryActionCatalog = () => ({ resources: [], actions: [
  { id: 'clarify', label: '请对方说清楚', input: '我请对方把刚才那句话说清楚，先不作新的承诺。' },
  { id: 'observe', label: '仔细观察眼前', input: '我先仔细观察眼前的细节，不拿走东西，也不替别人作决定。' },
  { id: 'ask-evidence', label: '追问可以核查的证据', input: '我追问刚才的判断有什么可以核查的证据，先区分事实和猜测。' },
  { id: 'listen', label: '让对方继续说', input: '我暂不采取新的行动，让对方继续说下去。' },
] });

// 导入器给的开场快捷项不是作者目录。只要作者动过任一条目，就按完整目录校验。
export function usesSceneSuggestions(pack) {
  return pack.storyMode === 'open' && pack.suggestionMode === 'scene' && !pack.settlementSchema
    && isDeepStrictEqual(pack.actionCatalog, openStoryActionCatalog());
}
