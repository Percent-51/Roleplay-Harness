import { isDeepStrictEqual } from 'node:util';
import { inspectCardSource, findCardBlock, parseSourcePath } from '../desktop-product/card-inspection-model.mjs';
import { originalUiTemplatePaths, readOriginalDraftSection } from '../desktop-product/workshop-card-source-model.mjs';

// Names follow the existing editing projection and the eight inspection sections.
// Some scalar fields are displayed in more than one section by that projection.
export const WORKSHOP_SECTION_FIELDS = Object.freeze({
  basic: Object.freeze(['name', 'description', 'creator', 'character_version', 'tags', 'creator_notes']),
  character: Object.freeze(['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'characters']),
  opening: Object.freeze(['first_mes', 'alternateGreetings', 'alternate_greetings']),
  worldbook: Object.freeze(['worldbook']),
  variable: Object.freeze(['stateSchema', 'variableSchema', 'variable_schema', 'initialVariableState', 'initial_variable_state',
    'variables', 'stat_data', 'legacyHelperVariables', 'uiTemplates', 'tavernHelper']),
  regex: Object.freeze(['regex']),
  ui: Object.freeze(['uiTemplates', 'ui', 'customUi']),
  system: Object.freeze(['system_prompt', 'post_history_instructions', 'guide']),
});
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const variableKeys = new Set(['variableSchema', 'variable_schema', 'initialVariableState', 'initial_variable_state',
  'variables', 'stat_data']);

export function normalizeTargetScope(input) {
  if (input === undefined) return Object.freeze({ mode: 'full' });
  if (!object(input) || Object.keys(input).some(key => !['mode', 'section'].includes(key)) ||
      !['full', 'section'].includes(input.mode) ||
      (input.mode === 'section' ? !Object.hasOwn(WORKSHOP_SECTION_FIELDS, input.section) : input.section !== undefined)) {
    throw Object.assign(new Error('targetScope 须为 full，或 section 加一个明确的工坊区块。'),
      { code: 'WORKSHOP_SCOPE_INPUT' });
  }
  return Object.freeze(input.mode === 'full' ? { mode: 'full' } : { mode: 'section', section: input.section });
}

function changedPaths(before, after, path = []) {
  if (isDeepStrictEqual(before, after)) return [];
  const beforeObject = before !== null && typeof before === 'object';
  const afterObject = after !== null && typeof after === 'object';
  if (beforeObject || afterObject) {
    const keys = new Set([...Object.keys(beforeObject ? before : {}), ...Object.keys(afterObject ? after : {})]);
    if (keys.size) return [...keys].flatMap(key => changedPaths(beforeObject ? before[key] : undefined,
      afterObject ? after[key] : undefined, [...path, key]));
  }
  return [path];
}

function sharedContainerAllowed(change, card, section) {
  let before;
  if (card?.fields) before = card.fields[change.id];
  else if (change.id === 'uiTemplates') {
    const path = originalUiTemplatePaths(card ?? {})[0];
    before = path ? readOriginalDraftSection({ card }, 'card', path) : undefined;
  } else {
    const body = card?.data ?? card ?? {};
    before = body.extensions?.tavern_helper;
  }
  const paths = changedPaths(before, change.delete ? undefined : change.value);
  return paths.every(path => {
    const field = change.id === 'uiTemplates' ? path[1] : path[0];
    const kind = variableKeys.has(field) ? 'variable' : 'ui';
    if (change.id === 'tavernHelper') return kind === 'variable' && section === 'variable';
    return kind === section;
  });
}

const pathStartsWith = (path, prefix) => prefix.length <= path.length && prefix.every((key, index) => String(key) === String(path[index]));
function variableBlockAddresses(nodes) {
  return nodes.flatMap(node => [parseSourcePath(node.path), ...variableBlockAddresses(node.children)]);
}
function blockChangesAllowed(change, block, model, section) {
  const address = parseSourcePath(block.path);
  const templates = model.groups.ui.map(node => parseSourcePath(node.path).path);
  const variables = variableBlockAddresses(model.groups.variable);
  return changedPaths(block.value, change.delete ? undefined : change.value).every(relative => {
    const path = address.inner ? address.path : [...address.path, ...relative];
    const inner = address.inner ? [...address.inner, ...relative] : undefined;
    // Template inspection also presents variable containers in its UI tree.
    // The owning field, not that duplicate presentation, determines write scope.
    const template = templates.find(prefix => pathStartsWith(path, prefix));
    if (template) {
      const kind = variableKeys.has(path[template.length]) ? 'variable' : 'ui';
      return kind === section;
    }
    const variable = variables.some(candidate => candidate.inner
      ? isDeepStrictEqual(candidate.path, path) && inner && pathStartsWith(inner, candidate.inner)
      : pathStartsWith(path, candidate.path));
    return !variable || section === 'variable';
  });
}

/** Reject before registering a proposal or writing through the original draft owner. */
export function assertWorkshopScope({ targetScope, changes, card }) {
  const scope = normalizeTargetScope(targetScope);
  if (scope.mode === 'full') return;
  const allowedFields = WORKSHOP_SECTION_FIELDS[scope.section];
  let model;
  const rejectedFields = changes.filter(change => {
    if (typeof change.id !== 'string') return true;
    if (change.id.startsWith('block:')) {
      model ??= inspectCardSource(card ?? {});
      // Restrict the search to this section: description and first_mes have
      // legitimate copies in multiple existing inspection groups.
      const block = findCardBlock({ groups: { [scope.section]: model.groups[scope.section] } }, change.id.slice(6));
      return block?.editable !== true || !blockChangesAllowed(change, block, model, scope.section);
    }
    if (!allowedFields.includes(change.id)) return true;
    if (['uiTemplates', 'tavernHelper'].includes(change.id)) return !sharedContainerAllowed(change, card, scope.section);
    return false;
  }).map(change => change.id);
  if (rejectedFields.length) throw Object.assign(new Error(`本轮仅可修改 ${scope.section}；允许字段：${allowedFields.join(', ')}。`),
    { code: 'WORKSHOP_SCOPE_RESTRICTED', recoverableTool: true, section: scope.section,
      allowedFields: [...allowedFields], rejectedFields });
}
