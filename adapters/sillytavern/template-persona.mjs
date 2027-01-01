/**
 * Bounded SillyTavern persona conversion (K1-003).
 *
 * Copies the literal `/data/description` of a confirmed CCv2 export into the
 * `persona` of exactly one existing `content.people[]` entry. It never creates
 * characters, invents ids, splits description into other facts, writes other
 * characters, executes source content, or touches template builders/views.
 * The returned content is an independent JSON copy; mapping carries pointers
 * only and stays private material, never public compatibility DTO.
 */
export const SILLYTAVERN_PERSONA_CONTRACT = 'sillytavern-template-persona@1';

const SOURCE_POINTER = '/data/description';
const INPUT_INVALID = 'ST_TEMPLATE_PERSONA_INPUT_INVALID';
const CONFLICT = 'ST_TEMPLATE_PERSONA_CONFLICT';

const fail = (code, at, message) => {
  throw Object.assign(new Error(message), { code, at });
};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function copyJson(value) {
  try {
    return structuredClone(value);
  } catch {
    fail(INPUT_INVALID, 'content', 'content must be JSON data');
  }
}

/**
 * @param {{document: object, content: object, personId: string}} input
 * @returns {{content: object, mapping: null | {sourcePointer: string, targetPointer: string}}}
 */
export function applySillyTavernPersona(input = {}) {
  const { document, content, personId } = input ?? {};
  if (!isObject(document)) fail(INPUT_INVALID, 'document', 'document must be an object');
  if (document.spec !== 'chara_card_v2') fail(INPUT_INVALID, 'document.spec', 'document must be a chara_card_v2 root');
  if (!isObject(document.data)) fail(INPUT_INVALID, 'document.data', 'document.data must be an object');
  if (!isObject(content)) fail(INPUT_INVALID, 'content', 'content must be an object');
  if (!Array.isArray(content.people)) fail(INPUT_INVALID, 'content.people', 'content.people must be an array');
  if (typeof personId !== 'string' || personId.trim() === '') fail(INPUT_INVALID, 'personId', 'personId must be non-empty text');

  const matches = [];
  for (const [index, person] of content.people.entries()) {
    if (isObject(person) && person.id === personId) matches.push(index);
  }
  if (matches.length !== 1) fail(INPUT_INVALID, 'content.people[].id', 'personId must match exactly one existing person');

  const index = matches[0];
  const data = document.data;
  if (!Object.hasOwn(data, 'description')) {
    return { content: copyJson(content), mapping: null };
  }
  const description = data.description;
  if (typeof description !== 'string' || description.trim() === '') {
    fail(INPUT_INVALID, 'document.data.description', 'description must be a non-empty string when present');
  }

  const result = copyJson(content);
  const target = result.people[index];
  const targetPointer = `/people/${index}/persona`;
  if (Object.hasOwn(target, 'persona')) {
    if (target.persona === description) {
      return { content: result, mapping: { sourcePointer: SOURCE_POINTER, targetPointer } };
    }
    fail(CONFLICT, `content.people[${index}].persona`, 'existing persona differs from source description');
  }
  target.persona = description;
  return { content: result, mapping: { sourcePointer: SOURCE_POINTER, targetPointer } };
}
