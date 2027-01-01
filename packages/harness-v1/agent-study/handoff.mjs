/** 固定包内消息；只校验和复制，不调用模型、不认证来源、不提交。 */
function fail(at, message) {
  throw Object.assign(new Error(`${at}: ${message}`), { code: 'AG_HANDOFF_INVALID', at });
}
function object(value, at) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(at, 'expected JSON object');
}
function fields(value, required, optional, at) {
  object(value, at);
  for (const key of required) if (!Object.hasOwn(value, key)) fail(at, `missing ${key}`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) fail(at, `unknown field ${key}`);
  }
}
function string(value, at, nonempty = true) {
  if (typeof value !== 'string' || (nonempty && !value.trim())) fail(at, 'expected string');
}
function strings(value, at) {
  if (!Array.isArray(value)) fail(at, 'expected string array');
  value.forEach((item, i) => string(item, `${at}/${i}`));
}
function copy(value, at = 'value', ancestors = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object') fail(at, 'expected JSON data');
  if (ancestors.has(value)) fail(at, 'cyclic JSON data');
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) {
    result = Array.from(value, (item, i) => copy(item, `${at}/${i}`, ancestors));
  } else {
    object(value, at);
    result = Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, copy(item, `${at}/${key}`, ancestors)]));
  }
  ancestors.delete(value);
  return result;
}
function publicTable(entities) {
  if (!Array.isArray(entities)) fail('publicEntities', 'expected array');
  const ids = new Set();
  return entities.map((entity, i) => {
    const at = `publicEntities/${i}`;
    fields(entity, ['id', 'name', 'basisRef', 'aliases'], [], at);
    for (const key of ['id', 'name', 'basisRef']) string(entity[key], `${at}/${key}`);
    if (ids.has(entity.id)) fail(at, 'duplicate id');
    ids.add(entity.id);
    if (!Array.isArray(entity.aliases)) fail(`${at}/aliases`, 'expected array');
    const names = [{ surface: entity.name, basisRef: entity.basisRef }];
    entity.aliases.forEach((alias, j) => {
      fields(alias, ['alias', 'basisRef'], [], `${at}/aliases/${j}`);
      string(alias.alias, `${at}/aliases/${j}/alias`);
      string(alias.basisRef, `${at}/aliases/${j}/basisRef`);
      names.push({ surface: alias.alias, basisRef: alias.basisRef });
    });
    return { id: entity.id, names };
  });
}
function matches(table, surface) {
  return table.filter(entity => entity.names.some(name => name.surface === surface));
}
function surfaceInInput(surface, originalInput, at) {
  string(surface, at);
  if (!originalInput.includes(surface)) fail(at, 'surface absent from originalInput');
}

export function parseFrontHandoff(text, { originalInput, publicEntities, recentTurns = [] }) {
  string(text, 'text');
  string(originalInput, 'originalInput', false);
  const table = publicTable(publicEntities);
  const value = JSON.parse(text); // 保留 SyntaxError；没有清洗或自动修复。
  const isV2 = value?.contract === 'ag-front-handoff@2';
  fields(value, ['contract', 'originalInput', 'kind', 'intent', 'references',
    'wishes', 'settledResults', 'unresolved'], isV2 ? ['contextRefs'] : [], 'front');
  if (!['ag-front-handoff@1', 'ag-front-handoff@2'].includes(value.contract)) fail('front/contract', 'expected ag-front-handoff@1 or @2');
  if (value.kind !== 'formal-text') fail('front/kind', 'expected formal-text');
  if (value.originalInput !== originalInput) fail('front/originalInput', 'formal input differs');
  fields(value.intent, ['action', 'targetId', 'object'], [], 'front/intent');
  string(value.intent.action, 'front/intent/action');
  for (const key of ['targetId', 'object']) {
    if (value.intent[key] !== null) string(value.intent[key], `front/intent/${key}`);
  }
  strings(value.wishes, 'front/wishes');
  if (!Array.isArray(value.settledResults) || value.settledResults.length !== 0) {
    fail('front/settledResults', 'wishes cannot settle results');
  }
  if (!Array.isArray(value.references)) fail('front/references', 'expected array');
  value.references.forEach((reference, i) => {
    const at = `front/references/${i}`;
    fields(reference, ['surface', 'entityId', 'basisRef'], [], at);
    surfaceInInput(reference.surface, originalInput, `${at}/surface`);
    const found = matches(table, reference.surface);
    if (found.length !== 1 || found[0].id !== reference.entityId ||
        !found[0].names.some(name => name.surface === reference.surface && name.basisRef === reference.basisRef)) {
      fail(at, 'reference must match one explicit public entity and basisRef');
    }
  });
  if (value.intent.targetId !== null &&
      !value.references.some(reference => reference.entityId === value.intent.targetId)) {
    // @2 may resolve a pronoun through a fully validated contextRef instead of a
    // name reference; @1 remains reference-only. Checked again after contextRefs.
    if (!isV2) fail('front/intent/targetId', 'target requires a resolved public reference');
  }
  if (!Array.isArray(value.unresolved)) fail('front/unresolved', 'expected array');
  value.unresolved.forEach((item, i) => {
    const at = `front/unresolved/${i}`;
    fields(item, ['surface', 'candidates', 'reason'], [], at);
    surfaceInInput(item.surface, originalInput, `${at}/surface`);
    strings(item.candidates, `${at}/candidates`);
    const found = matches(table, item.surface).map(entity => entity.id).sort();
    const supplied = [...item.candidates].sort();
    const reason = found.length > 1 ? 'ambiguous-public-reference' : 'no-public-reference';
    if (found.length === 1 || item.reason !== reason || JSON.stringify(found) !== JSON.stringify(supplied)) {
      fail(at, 'unresolved must preserve all ambiguous candidates or an unknown reference');
    }
  });
  if (isV2) {
    if (!Array.isArray(recentTurns)) fail('recentTurns', 'expected array');
    const suppliedTurns = recentTurns.slice(-2).map((turn, i) => {
      const at = `recentTurns/${i}`;
      object(turn, at);
      string(turn.turnId, `${at}/turnId`);
      string(turn.input, `${at}/input`, false);
      string(turn.text, `${at}/text`, false);
      return { turnId: turn.turnId, input: turn.input, text: turn.text };
    });
    const refs = Object.hasOwn(value, 'contextRefs') ? value.contextRefs : [];
    if (!Array.isArray(refs)) fail('front/contextRefs', 'expected array');
    refs.forEach((ref, i) => {
      const at = `front/contextRefs/${i}`;
      fields(ref, ['surface', 'entityId', 'basisRef', 'turnId', 'field', 'quote'], [], at);
      surfaceInInput(ref.surface, originalInput, `${at}/surface`);
      string(ref.entityId, `${at}/entityId`);
      string(ref.basisRef, `${at}/basisRef`);
      string(ref.turnId, `${at}/turnId`);
      if (!['input', 'text'].includes(ref.field)) fail(`${at}/field`, 'expected input or text');
      string(ref.quote, `${at}/quote`);
      const turn = suppliedTurns.find(candidate => candidate.turnId === ref.turnId);
      if (!turn) fail(`${at}/turnId`, 'turnId not supplied');
      if (!turn[ref.field].includes(ref.quote)) fail(`${at}/quote`, 'quote not an exact substring of the supplied field');
      const entities = table.filter(entity => entity.id === ref.entityId);
      if (entities.length !== 1 || !entities[0].names.some(name => name.basisRef === ref.basisRef)) {
        fail(at, 'contextRef must match one explicit public entity and basisRef');
      }
    });
    if (value.intent.targetId !== null &&
        !value.references.some(reference => reference.entityId === value.intent.targetId) &&
        !refs.some(reference => reference.entityId === value.intent.targetId)) {
      fail('front/intent/targetId', 'target requires a resolved reference or a validated contextRef');
    }
  }
  return copy(value);
}

export function wrapCallProduct(agentId, result, value) {
  string(agentId, 'producer/agentId');
  object(result, 'result');
  string(result.callId, 'result/callId');
  if (!['model', 'program'].includes(result.execution)) fail('result/execution', 'expected model or program');
  return { producer: { agentId, callId: result.callId, execution: result.execution }, value: copy(value) };
}

/**
 * The one public entity table. Front view supply, entry validation and the curator
 * handoff all call this, so they cannot drift into three different tables.
 * Only public fields: no motive/oldPromise/knowledge/materials.
 */
export function publicEntitiesForContent(content) {
  object(content, 'content');
  if (!Array.isArray(content.people)) fail('content/people', 'expected array');
  return content.people.map((person, index) => {
    const at = `content/people/${index}`;
    object(person, at);
    string(person.id, `${at}/id`);
    string(person.name, `${at}/name`);
    if (Object.hasOwn(person, 'aliases')) strings(person.aliases, `${at}/aliases`);
    return {
      id: person.id,
      name: person.name,
      basisRef: `content.json#/people/${index}/name`,
      aliases: (person.aliases ?? []).map((alias, j) => ({
        alias,
        basisRef: `content.json#/people/${index}/aliases/${j}`
      }))
    };
  });
}

export function prepareMaterialHandoff({ front, originalInput, conversation, content, initial, recentTurns = [] }) {
  string(originalInput, 'originalInput', false);
  object(content, 'content');
  object(initial, 'initial');
  if (content.contract !== 'agent-study-content@1') fail('content/contract', 'expected agent-study-content@1');
  if (initial.contract !== 'agent-study-initial@1') fail('initial/contract', 'expected agent-study-initial@1');
  for (const key of ['scene', 'location']) string(content[key], `content/${key}`);
  strings(content.rules, 'content/rules');
  if (!content.rules.length) fail('content/rules', 'required rules missing');
  strings(content.materials, 'content/materials');
  if (!Array.isArray(content.people)) fail('content/people', 'expected array');
  const people = content.people.map((person, i) => {
    object(person, `content/people/${i}`);
    string(person.id, `content/people/${i}/id`);
    string(person.name, `content/people/${i}/name`);
    if (Object.hasOwn(person, 'aliases')) strings(person.aliases, `content/people/${i}/aliases`);
    for (const key of ['motive', 'oldPromise']) {
      if (Object.hasOwn(person, key)) string(person[key], `content/people/${i}/${key}`, false);
    }
    if (Object.hasOwn(person, 'knowledge')) strings(person.knowledge, `content/people/${i}/knowledge`);
    return Object.fromEntries(['id', 'name', 'aliases', 'motive', 'oldPromise', 'knowledge']
      .filter(key => Object.hasOwn(person, key)).map(key => [key, copy(person[key])]));
  });
  const publicEntities = publicEntitiesForContent(content);
  publicTable(publicEntities);
  let checkedFront = null;
  if (front !== null) {
    fields(front, ['producer', 'value'], [], 'frontProduct');
    fields(front.producer, ['agentId', 'callId', 'execution'], [], 'frontProduct/producer');
    checkedFront = wrapCallProduct(front.producer.agentId, front.producer,
      parseFrontHandoff(JSON.stringify(front.value), { originalInput, publicEntities, recentTurns }));
  }
  if (!Array.isArray(conversation)) fail('conversation', 'expected actual conversation array');
  conversation.forEach((turn, i) => {
    object(turn, `conversation/${i}`);
    string(turn.input, `conversation/${i}/input`, false);
    string(turn.text, `conversation/${i}/text`, false);
  });
  const initialKeys = ['weather', 'day', 'place', 'people', 'knowledge', 'agreements'];
  for (const key of initialKeys) if (!Object.hasOwn(initial, key)) fail('initial', `missing ${key}`);
  return {
    contract: 'ag-material-handoff@1', audience: 'crew-lead', originalInput, front: checkedFront,
    requiredRules: content.rules.map((text, i) => ({ text, basisRef: `content.json#/rules/${i}` })),
    projectionInput: { publicEntities },
    directorOnly: {
      scene: content.scene, location: content.location, materials: copy(content.materials), people,
      declaredInitial: { basis: 'static-package-initial', basisRef: 'initial-state.json#',
        value: Object.fromEntries(initialKeys.map(key => [key, copy(initial[key])])) },
      conversation: { source: 'accepted-conversation', turns: copy(conversation) }
    },
    limitations: ['world-reducer-not-connected', 'character-relations-not-connected',
      'actor-projection-required', 'adjudication-not-connected']
  };
}
