import { publicEntitiesForContent } from './handoff.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
function has(value, key) { return value !== null && typeof value === 'object' && Object.hasOwn(value, key); }
function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function missingBase(content, initial) {
  const list = [];
  for (const key of ['scene', 'location']) if (!has(content, key)) list.push('content.' + key);
  for (const key of ['weather', 'day', 'place']) if (!has(initial, key)) list.push('initial.' + key);
  if (!isRecord(initial?.people)) list.push('initial.people');
  return list;
}
export function publicScene(content, initial, { native = false } = {}) {
  if (!native) {
    return { scene: content.scene, location: content.location, weather: initial.weather, day: initial.day, place: initial.place, present: Object.fromEntries(Object.entries(initial.people).map(([id, value]) => [id, { present: value.present }])) };
  }
  const view = {};
  for (const key of ['scene', 'location']) if (has(content, key)) view[key] = content[key];
  for (const key of ['weather', 'day', 'place']) if (has(initial, key)) view[key] = initial[key];
  const present = {};
  if (isRecord(initial?.people)) {
    for (const [id, value] of Object.entries(initial.people)) if (typeof value?.present === 'boolean') present[id] = { present: value.present };
  }
  if (Object.keys(present).length > 0) view.present = present;
  return view;
}
export function buildFrontView({ content, initial, native = false }) {
  if (!native) return clone({ ...publicScene(content, initial), people: publicEntitiesForContent(content) });
  const view = { ...publicScene(content, initial, { native }), people: publicEntitiesForContent(content) };
  view.unknowns = missingBase(content, initial).concat(Array.isArray(content?.people) ? [] : ['content.people']);
  return clone(view);
}
export function buildCuratorView({ content, initial, native = false }) {
  if (!native) return clone({ ...publicScene(content, initial), materials: content.materials });
  const view = { ...publicScene(content, initial, { native }) };
  if (has(content, 'materials')) view.materials = content.materials;
  view.unknowns = missingBase(content, initial).concat(has(content, 'materials') ? [] : ['content.materials']);
  return clone(view);
}
export function buildCrewLeadView({ content, initial, mechanicalResults = [], native = false }) {
  if (!native) return clone({ ...publicScene(content, initial), cast: content.people.map(p => ({ id: p.id, name: p.name })), rules: content.rules, mechanicalResults });
  const people = Array.isArray(content?.people) ? content.people : [];
  const view = {
    ...publicScene(content, initial, { native }),
    cast: people.map(p => ({ id: p.id, name: p.name })),
    rules: Array.isArray(content?.rules) ? content.rules : [],
    mechanicalResults
  };
  view.unknowns = missingBase(content, initial)
    .concat(Array.isArray(content?.rules) ? [] : ['content.rules'])
    .concat(Array.isArray(content?.people) ? [] : ['content.people']);
  return clone(view);
}
export function buildActorView({ content, initial, actorId, visibleFacts = [], directorNote = '', native = false }) {
  const person = (Array.isArray(content?.people) ? content.people : []).find(p => p.id === actorId);
  if (!person) throw new TypeError(`unknown actor: ${actorId}`);
  if (!native) {
    const self = { motive: person.motive, oldPromise: person.oldPromise, knowledge: person.knowledge };
    if (Object.hasOwn(person, 'persona')) self.persona = person.persona;
    return clone({
      actorId, name: person.name, scene: content.scene, location: content.location,
      weather: initial.weather, day: initial.day, place: initial.place,
      present: initial.people[actorId]?.present === true,
      self,
      visibleFacts, directorNote, rules: content.rules,
      forbidden: ['other-actors-private', 'global-history', 'all-material-index']
    });
  }
  const view = { actorId, name: person.name };
  for (const key of ['scene', 'location']) if (has(content, key)) view[key] = content[key];
  for (const key of ['weather', 'day', 'place']) if (has(initial, key)) view[key] = initial[key];
  const supplied = isRecord(initial?.people) ? initial.people[actorId] : undefined;
  const unknowns = missingBase(content, initial);
  if (typeof supplied?.present === 'boolean') view.present = supplied.present;
  else unknowns.push(`initial.people.${person.id}.present`);
  const self = {};
  for (const key of ['motive', 'oldPromise', 'knowledge', 'persona']) {
    if (has(person, key)) self[key] = person[key];
    else if (key !== 'persona') unknowns.push(`content.people.${person.id}.${key}`);
  }
  view.self = self;
  view.visibleFacts = visibleFacts;
  view.directorNote = directorNote;
  view.rules = Array.isArray(content?.rules) ? content.rules : [];
  if (!Array.isArray(content?.rules)) unknowns.push('content.rules');
  view.forbidden = ['other-actors-private', 'global-history', 'all-material-index'];
  view.unknowns = unknowns;
  return clone(view);
}export function normalizeAssignment(raw, { actorIds, visibleFacts = [], authoritativeMechanicalResults = [] }) {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!value || typeof value !== 'object') throw new TypeError('assignment must be an object');
  if (!Array.isArray(value.cast)) throw new TypeError('assignment.cast must be an array');
  if (Object.hasOwn(value, 'mechanicalResults') && JSON.stringify(value.mechanicalResults) !== JSON.stringify(authoritativeMechanicalResults)) throw new TypeError('model cannot create or replace settled mechanicalResults');
  const seen = new Set();
  const cast = value.cast.map(item => {
    if (!item || typeof item.actorId !== 'string' || !actorIds.includes(item.actorId)) throw new TypeError(`unknown cast actor: ${item?.actorId}`);
    if (seen.has(item.actorId)) throw new TypeError(`duplicate cast actor: ${item.actorId}`);
    seen.add(item.actorId);
    return { actorId: item.actorId, note: typeof item.note === 'string' ? item.note : '' };
  });
  return {
    assignmentId: String(value.assignmentId || ''),
    sceneId: String(value.sceneId || ''),
    inputRef: String(value.inputRef || ''),
    cast,
    beats: Array.isArray(value.beats) ? value.beats.map(String) : [],
    constraints: Array.isArray(value.constraints) ? value.constraints.map(String) : [],
    visibleFacts: Array.isArray(value.visibleFacts) ? clone(value.visibleFacts) : clone(visibleFacts),
    mechanicalResults: clone(authoritativeMechanicalResults)
  };
}
export function validateEdit(edit, { actorIds, performanceIds = [], mechanicalResults = [] }) {
  if (!edit || typeof edit !== 'object' || typeof edit.finalText !== 'string' || edit.finalText.trim() === '') throw new TypeError('edit.finalText required');
  const used = Array.isArray(edit.usedPerformances) ? edit.usedPerformances : [];
  for (const id of used) {
    if (!actorIds.includes(id)) throw new TypeError(`unknown performance actor: ${id}`);
    if (!performanceIds.includes(id)) throw new TypeError(`performance not supplied this call: ${id}`);
  }
  if (JSON.stringify(edit.keptMechanicalResults ?? []) !== JSON.stringify(mechanicalResults)) throw new TypeError('mechanical results changed');
  if (!Array.isArray(edit.addedFacts)) throw new TypeError('edit.addedFacts must be an array');
  return { finalText: edit.finalText, usedPerformances: [...used], keptMechanicalResults: clone(mechanicalResults), addedFacts: clone(edit.addedFacts) };
}

export function projectStoryConversation(conversation) {
  if (!Array.isArray(conversation)) throw new TypeError('conversation must be an array');
  return conversation.map((turn, index) => {
    if (!turn || typeof turn !== 'object' || typeof turn.turnId !== 'string' || turn.turnId.trim() === '' || typeof turn.input !== 'string' || typeof turn.text !== 'string') throw new TypeError('conversation turn ' + index + ' requires turnId/input/text');
    return { turnId: turn.turnId, input: turn.input, text: turn.text };
  });
}

/** Deterministic clarification text; migrated verbatim from template-entry.mjs. */
export function clarificationText(unresolved) {
  const first = unresolved[0] ?? {};
  const surface = String(first.surface ?? '').replace(/\s+/gu, ' ').slice(0, 40);
  const candidates = Array.isArray(first.candidates) ? first.candidates.filter(item => typeof item === 'string') : [];
  if (candidates.length > 0) return `与「${surface}」对应的公开对象有多个，请说明是哪一位：${candidates.slice(0, 4).join('、')}。`;
  return `没有找到与「${surface}」对应的公开对象，请补充更明确的指代。`;
}

/**
 * Narrow recognition of a committed clarification turn: exactly one persisted
 * front/model call with a real callId, no crew/actor/program call, the front's
 * actual `text` (the value api.call returned and entry parsed) is strict @1/@2
 * with input match, action=clarify, targetId=null, empty references/wishes/
 * settledResults, empty/absent contextRefs, canonical unresolved, and the
 * committed turn.text equals the deterministic renderer.
 */
export function isClarificationTurn(turn) {
  if (!turn || typeof turn !== 'object') return false;
  if (typeof turn.input !== 'string' || typeof turn.text !== 'string') return false;
  if (!Array.isArray(turn.agentCalls) || turn.agentCalls.length !== 1) return false;
  const call = turn.agentCalls[0];
  if (!call || typeof call !== 'object') return false;
  if (call.agentId !== 'front' || call.execution !== 'model') return false;
  if (typeof call.callId !== 'string' || call.callId.trim() === '') return false;
  if (typeof call.text !== 'string') return false;
  let value;
  try { value = JSON.parse(call.text); } catch { return false; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!['ag-front-handoff@1', 'ag-front-handoff@2'].includes(value.contract)) return false;
  const required = ['contract', 'originalInput', 'kind', 'intent', 'references', 'wishes', 'settledResults', 'unresolved'];
  const allowed = value.contract === 'ag-front-handoff@2' ? [...required, 'contextRefs'] : required;
  const keys = Object.keys(value);
  if (!required.every(key => Object.hasOwn(value, key)) || keys.some(key => !allowed.includes(key))) return false;
  if (value.contract === 'ag-front-handoff@1' && Object.hasOwn(value, 'contextRefs')) return false;
  if (value.contract === 'ag-front-handoff@2' && Object.hasOwn(value, 'contextRefs') &&
      (!Array.isArray(value.contextRefs) || value.contextRefs.length !== 0)) return false;
  if (value.kind !== 'formal-text' || value.originalInput !== turn.input) return false;
  const intent = value.intent;
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) return false;
  if (Object.keys(intent).sort().join(',') !== 'action,object,targetId') return false;
  if (intent.action !== 'clarify' || intent.targetId !== null) return false;
  if (!Object.hasOwn(intent, 'object') || (intent.object !== null && (typeof intent.object !== 'string' || intent.object.trim() === ''))) return false;
  if (!Array.isArray(value.references) || value.references.length !== 0) return false;
  if (!Array.isArray(value.wishes) || value.wishes.length !== 0) return false;
  if (!Array.isArray(value.settledResults) || value.settledResults.length !== 0) return false;
  if (!Array.isArray(value.unresolved) || value.unresolved.length === 0) return false;
  for (const item of value.unresolved) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    if (Object.keys(item).sort().join(',') !== 'candidates,reason,surface') return false;
    if (typeof item.surface !== 'string' || item.surface.trim() === '' || !turn.input.includes(item.surface)) return false;
    if (!Array.isArray(item.candidates) || item.candidates.some(id => typeof id !== 'string' || id.trim() === '')) return false;
    if (typeof item.reason !== 'string') return false;
    if (item.reason === 'no-public-reference') {
      if (item.candidates.length !== 0) return false;
    } else if (item.reason === 'ambiguous-public-reference') {
      if (item.candidates.length < 2 || new Set(item.candidates).size !== item.candidates.length) return false;
    } else return false;
  }
  return turn.text === clarificationText(value.unresolved);
}
