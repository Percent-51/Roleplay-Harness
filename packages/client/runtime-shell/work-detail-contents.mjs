import { parseCardInitVariables } from '../../compatibility/st-compat/card-formats.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const collectionCount = value => value === undefined ? 0 : Array.isArray(value) ? value.length : object(value) ? Object.keys(value).length : null;
const rows = value => Array.isArray(value) ? value : object(value) ? Object.values(value) : [];
const scriptTag = value => typeof value === 'string' && /<script\b/i.test(value);
const scriptDeclared = row => {
  if (!object(row) || row.enabled === false || row.disabled === true) return false;
  const script = row.value ?? row;
  return object(script) && script.enabled !== false && script.disabled !== true
    && (row.type === 'script' || typeof script.content === 'string' && !!script.content.trim());
};
/** Read declarations, not model prose. Nothing from the original card is rendered as HTML or executed. */
export function describeOriginalCardContents(card) {
  if (!object(card)) throw new TypeError('完整原卡未提供');
  const data = object(card.data) ? card.data : card, extensions = data.extensions ?? {}, sourceHelper = extensions.tavern_helper;
  const legacyHelperKnown = Array.isArray(sourceHelper) && sourceHelper.every(row => Array.isArray(row) && row.length === 2 && typeof row[0] === 'string');
  const helper = legacyHelperKnown ? Object.fromEntries(sourceHelper) : sourceHelper;
  const variableNames = new Set(); let variablesKnown = sourceHelper === undefined || object(sourceHelper) || legacyHelperKnown;
  const collectVariables = (value, path = []) => {
    for (const [name, child] of Object.entries(value)) {
      const next = [...path, name]; variableNames.add(JSON.stringify(next));
      if (object(child)) collectVariables(child, next);
    }
  };
  for (const declarations of [helper?.variables, extensions.TavernHelper_characterScriptVariables,
    data.initialVariableState, data.initial_variable_state, extensions.initialVariableState, extensions.initial_variable_state]) {
    if (declarations === undefined) continue;
    if (!object(declarations)) { variablesKnown = false; continue; }
    collectVariables(declarations);
  }
  for (const entry of rows(data.character_book?.entries)) {
    if (!/\[InitVar\]/i.test(entry?.comment ?? entry?.name ?? '')) continue;
    try {
      const declarations = parseCardInitVariables(entry.content);
      if (!object(declarations)) variablesKnown = false;
      else collectVariables(declarations);
    } catch { variablesKnown = false; }
  }
  const scripts = [helper?.scripts, extensions.TavernHelper_scripts];
  const regex = extensions.regex_scripts;
  const scriptDetected = scripts.some(value => rows(value).some(scriptDeclared))
    || scriptTag(data.first_mes) || rows(regex).some(row => row?.disabled !== true && scriptTag(row?.replaceString));
  return { characters: Array.isArray(data.characters) ? data.characters.length : typeof data.name === 'string' && data.name.trim() ? 1 : 0,
    worldbook: collectionCount(data.character_book?.entries), regex: collectionCount(regex),
    variables: variablesKnown ? variableNames.size : null, scriptDetected,
    missingOpening: typeof data.first_mes !== 'string' || !data.first_mes.trim() };
}
/** Known missing-field names are copy only; identifiers in the actual card remain unchanged. */
export function playerDetailReadinessMessage(message) {
  return String(message).replace(/（(?:first_mes|worldbook|workId|title|description|name|play|premise)）/g, '');
}
