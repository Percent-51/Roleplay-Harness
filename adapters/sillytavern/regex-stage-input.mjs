/**
 * ST regex stage input supplier (read-only).
 *
 * Resolves the parser-provided regex-script pointers against the original
 * parsed document. It does not re-parse the card, compile regexes, execute
 * replacements, or turn ordinary text into executable scripts.
 */
export const ST_REGEX_STAGE_INPUT_CONTRACT = 'sillytavern-regex-stage-input@1';
export const ST_REGEX_STAGE_SCRIPT_CONTRACT = 'sillytavern-regex-stage-script@1';

const SOURCE_CONTRACT = 'sillytavern-source@1';
const KNOWN_FIELDS = Object.freeze([
  'id', 'name', 'scriptName', 'regex', 'flags', 'findRegex', 'replacement',
  'replaceString', 'placement', 'enabled', 'markdownOnly', 'promptOnly',
  'runOnEdit', 'minDepth', 'maxDepth', 'scope', 'disabled'
]);
const ALIAS_FIELDS = Object.freeze([
  'regex', 'findRegex', 'replacement', 'replaceString', 'flags', 'regexFlags',
  'name', 'scriptName', 'disabled', 'enabled'
]);

function fail(code, message, path) {
  const error = new Error(message);
  error.code = code;
  if (path !== undefined) error.path = path;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => clone(item));
  const result = {};
  for (const key of Object.keys(value)) result[key] = clone(value[key]);
  return result;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function own(object, key) {
  return Object.hasOwn(object, key);
}

function readPointer(document, pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
    fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script pointer must be an absolute JSON pointer', pointer);
  }
  const parts = pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  let current = document;
  for (const part of parts) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(part)) {
        fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script pointer has an invalid array index', pointer);
      }
      const index = Number(part);
      if (index >= current.length) {
        fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script pointer does not resolve', pointer);
      }
      current = current[index];
      continue;
    }
    if (!isObject(current) || !own(current, part)) {
      fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script pointer does not resolve', pointer);
    }
    current = current[part];
  }
  return current;
}

function aliasFields(raw) {
  const result = {};
  for (const key of ALIAS_FIELDS) if (own(raw, key)) result[key] = clone(raw[key]);
  return result;
}

function scriptInput(raw, pointer, index) {
  if (!isObject(raw)) {
    fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script pointer must resolve to an object', pointer);
  }
  const fields = Object.keys(raw).sort();
  const input = {
    contract: ST_REGEX_STAGE_SCRIPT_CONTRACT,
    pointer,
    index,
    fields: Object.freeze(fields),
    unknownFields: Object.freeze(fields.filter(field => !KNOWN_FIELDS.includes(field))),
    raw: deepFreeze(clone(raw)),
    placement: own(raw, 'placement') ? clone(raw.placement) : null,
    markdownOnly: raw.markdownOnly === true,
    promptOnly: raw.promptOnly === true,
    minDepth: own(raw, 'minDepth') ? clone(raw.minDepth) : null,
    maxDepth: own(raw, 'maxDepth') ? clone(raw.maxDepth) : null,
    ...aliasFields(raw)
  };
  return Object.freeze(input);
}

/**
 * Resolve parser-provided regex script pointers against the original document.
 * @param {{parsed: object, document: object}} input
 * @returns {object} frozen, ordered script-input record
 */
export function readRegexScripts({ parsed, document } = {}) {
  if (!isObject(parsed) || parsed.contract !== SOURCE_CONTRACT) {
    fail('ST_REGEX_STAGE_INPUT_INVALID', 'parsed SillyTavern source is required', '/parsed');
  }
  const scriptsMeta = parsed.regexScripts?.scripts;
  if (!isObject(parsed.regexScripts) || !Array.isArray(scriptsMeta)) {
    fail('ST_REGEX_STAGE_INPUT_INVALID', 'parsed regexScripts.scripts must be an array', '/parsed/regexScripts/scripts');
  }
  if (!isObject(document)) {
    fail('ST_REGEX_STAGE_INPUT_INVALID', 'original document must be an object', '/document');
  }
  const scripts = scriptsMeta.map((meta, index) => {
    if (!isObject(meta) || typeof meta.pointer !== 'string') {
      fail('ST_REGEX_STAGE_SCRIPT_INVALID', 'regex script metadata requires a pointer', `/parsed/regexScripts/scripts/${index}`);
    }
    return scriptInput(readPointer(document, meta.pointer), meta.pointer, index);
  });
  return Object.freeze({
    contract: ST_REGEX_STAGE_INPUT_CONTRACT,
    source: Object.freeze({
      contract: parsed.contract,
      kind: typeof parsed.kind === 'string' ? parsed.kind : null,
      format: typeof parsed.format === 'string' ? parsed.format : null,
      pointerBase: parsed.source?.pointerBase ?? null
    }),
    count: scripts.length,
    scripts: Object.freeze(scripts)
  });
}
