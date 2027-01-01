/**
 * native-people-binding@1
 *
 * Pure caller-resolved source binding for native template people. The binding does
 * not infer motives, knowledge, presence or world facts: it only resolves an
 * explicit id, a name quote at an explicit JSON pointer, and an optional complete
 * persona string. No source document is mutated.
 */
import { createHash } from 'node:crypto';

export const NATIVE_PEOPLE_BINDING_CONTRACT = 'native-people-binding@1';
export const NATIVE_PEOPLE_BINDING_CONTRACT_V2 = 'native-people-binding@2';
export const NATIVE_PEOPLE_BINDING_CONTRACT_V3 = 'native-people-binding@3';
const STRUCTURED_V2 = ['motive', 'oldPromise', 'knowledge'];
const ID = /^[A-Za-z0-9_-]+$/;
const POINTER = /^\/(?:[^/~]|~0|~1)*(?:\/(?:[^/~]|~0|~1)*)*$/;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function exactKeys(value, keys, at) {
  if (!isObject(value)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must be an object');
  const actual = Object.keys(value).sort(); const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' has invalid fields');
  }
}
function decode(segment) {
  if (/~(?:[^01]|$)/u.test(segment)) fail('NATIVE_PEOPLE_BINDING_INVALID', 'invalid JSON pointer escape');
  return segment.replace(/~1/gu, '/').replace(/~0/gu, '~');
}
function resolve(root, pointer, at) {
  if (typeof pointer !== 'string' || pointer === '' || !POINTER.test(pointer)) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must be a non-empty JSON pointer');
  }
  let current = root;
  for (const raw of pointer.slice(1).split('/')) {
    const key = decode(raw);
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= current.length) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' points outside candidate');
      current = current[Number(key)];
    } else if (isObject(current)) {
      if (!Object.hasOwn(current, key)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' points to an absent field');
      current = current[key];
    } else {
      fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' traverses a non-object');
    }
  }
  return current;
}
function hash(value) {
  return createHash('sha256').update(Buffer.from(value, 'utf8')).digest('hex');
}
function hashBytes(value) {
  return createHash('sha256').update(value).digest('hex');
}
function text(value, at) {
  if (typeof value !== 'string' || value.trim() === '') fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must be non-empty text');
  return value;
}
function bindingVersion(descriptor) {
  if (descriptor.contract === NATIVE_PEOPLE_BINDING_CONTRACT) return 1;
  if (descriptor.contract === NATIVE_PEOPLE_BINDING_CONTRACT_V2) return 2;
  if (descriptor.contract === NATIVE_PEOPLE_BINDING_CONTRACT_V3) return 3;
  fail('NATIVE_PEOPLE_BINDING_CONTRACT', 'native-people-binding@1, @2 or @3 required');
}
function pointerRef(value, at) {
  exactKeys(value, ['pointer'], at);
  if (typeof value.pointer !== 'string' || value.pointer === '' || !POINTER.test(value.pointer)) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.pointer must be a non-empty JSON pointer');
  }
}
function personKeys(raw, version) {
  const keys = ['id', 'name'];
  if (Object.hasOwn(raw, 'persona')) keys.push('persona');
  if (version >= 2) for (const key of STRUCTURED_V2) if (Object.hasOwn(raw, key)) keys.push(key);
  if (version === 3 && Object.hasOwn(raw, 'aliases')) keys.push('aliases');
  return keys;
}
function knowledgeValue(value, at) {
  if (!Array.isArray(value)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must resolve to a string array');
  for (const [index, item] of value.entries()) text(item, at + '[' + index + ']');
  return [...value];
}

export function validateNativePeopleBindingDescriptor(descriptor, { expectedCandidateSha256 } = {}) {
  exactKeys(descriptor, ['contract', 'candidateSha256', 'people'], 'peopleBinding');
  const version = bindingVersion(descriptor);
  if (typeof descriptor.candidateSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(descriptor.candidateSha256)) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', 'peopleBinding.candidateSha256 must be 64 lowercase hex');
  }
  if (expectedCandidateSha256 !== undefined && expectedCandidateSha256 !== descriptor.candidateSha256) {
    fail('NATIVE_PEOPLE_BINDING_CANDIDATE', 'people binding candidate differs from the confirmed candidate');
  }
  if (!Array.isArray(descriptor.people) || descriptor.people.length === 0) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', 'peopleBinding.people must be a non-empty array');
  }
  const ids = new Set();
  for (const [index, raw] of descriptor.people.entries()) {
    const at = `peopleBinding.people[${index}]`;
    if (!isObject(raw)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must be an object');
    exactKeys(raw, personKeys(raw, version), at);
    if (typeof raw.id !== 'string' || !ID.test(raw.id) || raw.id === '.' || raw.id === '..') {
      fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.id must match actor id grammar');
    }
    if (ids.has(raw.id)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.id is duplicated');
    ids.add(raw.id);
    exactKeys(raw.name, ['pointer', 'quote'], at + '.name');
    if (typeof raw.name.pointer !== 'string' || raw.name.pointer === '' || !POINTER.test(raw.name.pointer)) {
      fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.name.pointer must be a non-empty JSON pointer');
    }
    text(raw.name.quote, at + '.name.quote');
    if (Object.hasOwn(raw, 'persona')) {
      exactKeys(raw.persona, ['pointer'], at + '.persona');
      if (typeof raw.persona.pointer !== 'string' || raw.persona.pointer === '' || !POINTER.test(raw.persona.pointer)) {
        fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.persona.pointer must be a non-empty JSON pointer');
      }
    }
    if (version >= 2) for (const key of STRUCTURED_V2) if (Object.hasOwn(raw, key)) pointerRef(raw[key], at + '.' + key);
    if (version === 3 && Object.hasOwn(raw, 'aliases')) pointerRef(raw.aliases, at + '.aliases');
  }
  const encoded = Buffer.from(JSON.stringify(descriptor, null, 2) + '\n', 'utf8');
  return Object.freeze({ descriptor, identity: Object.freeze({ bytes: encoded.length, sha256: hashBytes(encoded) }) });
}

export function validateNativePeopleBinding(descriptor, { document, expectedCandidateSha256 } = {}) {
  exactKeys(descriptor, ['contract', 'candidateSha256', 'people'], 'peopleBinding');
  const version = bindingVersion(descriptor);
  if (typeof descriptor.candidateSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(descriptor.candidateSha256)) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', 'peopleBinding.candidateSha256 must be 64 lowercase hex');
  }
  if (typeof expectedCandidateSha256 !== 'string' || expectedCandidateSha256 !== descriptor.candidateSha256) {
    fail('NATIVE_PEOPLE_BINDING_CANDIDATE', 'people binding candidate differs from the confirmed candidate');
  }
  if (hashBytes(Buffer.from(JSON.stringify(document), 'utf8')) !== descriptor.candidateSha256) {
    fail('NATIVE_PEOPLE_BINDING_CANDIDATE', 'confirmed document bytes differ from people binding candidate');
  }
  if (!Array.isArray(descriptor.people) || descriptor.people.length === 0) {
    fail('NATIVE_PEOPLE_BINDING_INVALID', 'peopleBinding.people must be a non-empty array');
  }
  const ids = new Set(); const people = [];
  for (const [index, raw] of descriptor.people.entries()) {
    const at = `peopleBinding.people[${index}]`;
    if (!isObject(raw)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + ' must be an object');
    exactKeys(raw, personKeys(raw, version), at);
    if (typeof raw.id !== 'string' || !ID.test(raw.id) || raw.id === '.' || raw.id === '..') {
      fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.id must match actor id grammar');
    }
    if (ids.has(raw.id)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.id is duplicated');
    ids.add(raw.id);
    exactKeys(raw.name, ['pointer', 'quote'], at + '.name');
    const nameText = resolve(document, raw.name.pointer, at + '.name.pointer');
    if (typeof nameText !== 'string') fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.name.pointer must resolve to a string');
    const quote = text(raw.name.quote, at + '.name.quote');
    if (!nameText.includes(quote)) fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.name.quote must be an exact substring of the candidate value');
    const person = { id: raw.id, name: quote };
    if (Object.hasOwn(raw, 'persona')) {
      exactKeys(raw.persona, ['pointer'], at + '.persona');
      const persona = resolve(document, raw.persona.pointer, at + '.persona.pointer');
      if (typeof persona !== 'string') fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.persona.pointer must resolve to a string');
      person.persona = persona;
    }
    if (version >= 2) {
      for (const key of ['motive', 'oldPromise']) {
        if (!Object.hasOwn(raw, key)) continue;
        pointerRef(raw[key], at + '.' + key);
        const value = resolve(document, raw[key].pointer, at + '.' + key + '.pointer');
        if (typeof value !== 'string' || value.trim() === '') fail('NATIVE_PEOPLE_BINDING_INVALID', at + '.' + key + '.pointer must resolve to non-empty text');
        person[key] = value;
      }
      if (Object.hasOwn(raw, 'knowledge')) {
        pointerRef(raw.knowledge, at + '.knowledge');
        const value = resolve(document, raw.knowledge.pointer, at + '.knowledge.pointer');
        person.knowledge = knowledgeValue(value, at + '.knowledge.pointer');
      }
      if (version === 3 && Object.hasOwn(raw, 'aliases')) {
        pointerRef(raw.aliases, at + '.aliases');
        const value = resolve(document, raw.aliases.pointer, at + '.aliases.pointer');
        person.aliases = knowledgeValue(value, at + '.aliases.pointer');
      }
    }
    people.push(Object.freeze(person));
  }
  const normalizedDescriptor = Object.freeze(structuredClone(descriptor));
  const encoded = Buffer.from(JSON.stringify(descriptor, null, 2) + '\n', 'utf8');
  return Object.freeze({ descriptor: normalizedDescriptor, people: Object.freeze(people),
    identity: Object.freeze({ bytes: encoded.length, sha256: hashBytes(encoded) }) });
}
