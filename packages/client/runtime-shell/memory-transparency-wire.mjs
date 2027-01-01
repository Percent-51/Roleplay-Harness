export const MEMORY_TRANSPARENCY_ENDPOINT = '/api/memory-transparency';
export const MEMORY_TRANSPARENCY_BOOT_GLOBAL = '__RPH_MEMORY_TRANSPARENCY__';
export const MEMORY_SCOPE_FIELDS = Object.freeze(['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId']);
export const MEMORY_ACTIONS = Object.freeze(['read', 'setGlobalEnabled', 'setSessionEnabled', 'setBlocked', 'clear']);
export const memoryWireError = (code, message) => Object.assign(new Error(message), { code });
const bad = () => { throw memoryWireError('MEMORY_TRANSPARENCY_INPUT', '记忆操作格式无效。'); };
const shape = () => { throw memoryWireError('MEMORY_TRANSPARENCY_REPLY', '记忆回执不属于当前完整绑定。'); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const text = value => typeof value === 'string' && value.trim().length > 0;
export const exact = (value, keys) => plain(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key) && Object.getOwnPropertyDescriptor(value, key)?.get === undefined
    && Object.getOwnPropertyDescriptor(value, key)?.set === undefined);
const revision = value => Number.isSafeInteger(value) && value >= 0;
export const sameMemoryScope = (left, right) => MEMORY_SCOPE_FIELDS.every(key => text(left?.[key]) && left[key] === right?.[key]);
export function validateMemoryScope(value) {
  if (!exact(value, MEMORY_SCOPE_FIELDS) || MEMORY_SCOPE_FIELDS.some(key => !text(value[key]))) bad();
  return Object.freeze(Object.fromEntries(MEMORY_SCOPE_FIELDS.map(key => [key, value[key]])));
}
export function validateMemoryBootstrap(value) {
  if (!exact(value, ['contract', 'endpoint', 'bindingId', 'bindingKey', 'scope', 'playRevision'])
    || value.contract !== 'memory-transparency-binding@1' || value.endpoint !== MEMORY_TRANSPARENCY_ENDPOINT
    || !(text(value.playRevision) || Number.isSafeInteger(value.playRevision) && value.playRevision >= 0)
    || !text(value.bindingId) || !text(value.bindingKey)) bad();
  return Object.freeze({ ...value, scope: validateMemoryScope(value.scope) });
}
function ref(value, scope) {
  if (!exact(value, [...MEMORY_SCOPE_FIELDS, 'sourceId', 'revision']) || !sameMemoryScope(value, scope)
    || !text(value.sourceId) || !revision(value.revision)) bad();
  return { ...scope, sourceId: value.sourceId, revision: value.revision };
}
export function validateMemoryActionInput(action, value, scope) {
  const keys = action === 'read' ? [] : action === 'clear' ? ['expectedRevision']
    : action === 'setBlocked' ? ['ref', 'blocked', 'expectedRevision'] : ['enabled', 'expectedRevision'];
  if (!MEMORY_ACTIONS.includes(action) || !exact(value, keys)
    || action !== 'read' && !revision(value.expectedRevision)
    || ['setGlobalEnabled', 'setSessionEnabled'].includes(action) && typeof value.enabled !== 'boolean'
    || action === 'setBlocked' && typeof value.blocked !== 'boolean') bad();
  return action === 'setBlocked' ? { ref: ref(value.ref, scope), blocked: value.blocked, expectedRevision: value.expectedRevision } : { ...value };
}
function control(value, scope) {
  if (!plain(value) || !sameMemoryScope(value.scope, scope)
    || ['enabled', 'globalEnabled', 'sessionEnabled'].some(key => typeof value[key] !== 'boolean')
    || value.enabled !== (value.globalEnabled && value.sessionEnabled)
    || !revision(value.globalRevision) || !revision(value.sessionRevision)
    || !Array.isArray(value.blocked) || value.blocked.some(id => !text(id))
    || !Array.isArray(value.clearedThrough) || value.clearedThrough.some(row => !text(row?.sourceId) || !revision(row?.revision))) shape();
  return { scope: { ...scope }, enabled: value.enabled, globalEnabled: value.globalEnabled, sessionEnabled: value.sessionEnabled,
    globalRevision: value.globalRevision, sessionRevision: value.sessionRevision, blocked: [...value.blocked],
    clearedThrough: value.clearedThrough.map(row => ({ sourceId: row.sourceId, revision: row.revision })) };
}
function budget(value) {
  if (value === null) return null;
  if (!plain(value)) shape();
  const fields = ['addedTokens', 'maxAddedTokens', 'elapsedMs', 'maxLatencyMs', 'addedBytes', 'maxAddedBytes',
    'preparedAddedTokens', 'preparedAddedBytes', 'preparedElapsedMs', 'validationElapsedMs'];
  for (const key of ['addedTokens', 'maxAddedTokens', 'elapsedMs', 'maxLatencyMs']) if (!Object.hasOwn(value, key)) shape();
  const result = {};
  for (const key of fields) if (Object.hasOwn(value, key)) {
    if (!Number.isFinite(value[key]) || value[key] < 0) shape();
    result[key] = value[key];
  }
  if (value.budgetMode !== undefined) {
    if (!['accurate', 'estimated'].includes(value.budgetMode)) shape();
    result.budgetMode = value.budgetMode;
  }
  if (value.estimator !== undefined) {
    if (!plain(value.estimator) || ['name', 'version', 'model', 'serializer'].some(key => !text(value.estimator[key]))) shape();
    result.estimator = Object.fromEntries(['name', 'version', 'model', 'serializer'].map(key => [key, value.estimator[key]]));
  }
  return result;
}
const matchKinds = new Set(['lexical-anchor', 'role-speech-act-key', 'role-lexical-filter',
  'metadata-speaker-anchor', 'explicit-alias-source', 'explicit-alias-match', 'bounded-explicit-alias-chain',
  'role-self-described-speech-language', 'role-name-structure-language']);
function publicProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor?.get !== undefined || descriptor?.set !== undefined) shape();
  return descriptor?.value;
}
function publicMatchSpans(value, body) {
  if (!Array.isArray(value)) shape();
  return value.map(span => {
    if (!plain(span)) shape();
    const start = publicProperty(span, 'start'), end = publicProperty(span, 'end');
    const text = publicProperty(span, 'text');
    if (!revision(start) || !Number.isSafeInteger(end) || end <= start || end > body.length
      || typeof text !== 'string' || body.slice(start, end) !== text) shape();
    return { start, end, text };
  });
}
/** Retrieval reasons explain already-public sources; they carry no native proof or grant. */
function publicMatches(value, item, scope) {
  if (!Array.isArray(value)) shape();
  return value.flatMap(match => {
    if (!plain(match)) shape();
    const kind = publicProperty(match, 'kind');
    if (!text(kind)) shape();
    if (!matchKinds.has(kind)) return []; // Never inspect unknown reason internals.
    const out = { kind };
    const requiredText = key => {
      const value = publicProperty(match, key);
      if (!text(value)) shape();
      out[key] = value; return value;
    };
    const optionalText = key => {
      const value = publicProperty(match, key);
      if (value !== undefined) { if (!text(value)) shape(); out[key] = value; }
      return value;
    };
    const spans = required => {
      const value = publicProperty(match, 'spans');
      if (value !== undefined) out.spans = publicMatchSpans(value, item.text);
      if (required && !out.spans?.length) shape();
    };
    if (kind === 'lexical-anchor') {
      requiredText('term'); spans(false);
    } else if (kind === 'role-speech-act-key' || kind === 'role-lexical-filter') {
      if (requiredText('speaker') !== item.speaker
        || !['query-speaker', 'interlocutor'].includes(requiredText('queryRole'))
        || requiredText('keySource') !== 'snapshot-query-roles') shape();
      if (kind === 'role-speech-act-key') {
        if (!['name-instruction', 'future-boundary-statement'].includes(requiredText('category'))) shape();
        const meaning = optionalText('meaning');
        if (meaning !== undefined && meaning !== 'historical-wording-not-current-name-or-valid-promise') shape();
        spans(true);
      }
      // role-lexical-filter does not claim a text-local span or speech-act category.
    } else if (kind === 'role-self-described-speech-language') {
      if (requiredText('speaker') !== item.speaker
        || !['query-speaker', 'interlocutor'].includes(requiredText('queryRole'))
        || requiredText('keySource') !== 'snapshot-query-roles'
        || !['self-described-explanation', 'self-described-position'].includes(requiredText('frameKind'))
        || requiredText('meaning') !== 'raw-frame-relevance-not-native-direct-speaker-recipient-or-valid-promise') shape();
      out.frameSpan = publicMatchSpans([publicProperty(match, 'frameSpan')], item.text)[0];
      spans(true);
    } else if (kind === 'role-name-structure-language') {
      if (requiredText('speaker') !== item.speaker
        || !['query-speaker', 'interlocutor'].includes(requiredText('queryRole'))
        || requiredText('keySource') !== 'snapshot-query-roles'
        || !['raw-label-request-wording', 'raw-earlier-later-name-wording'].includes(requiredText('wordingKind'))
        || requiredText('meaning') !== 'structural-raw-topic-not-native-direct-inner-speaker-current-name-or-update-group') shape();
      out.structureSpan = publicMatchSpans([publicProperty(match, 'structureSpan')], item.text)[0];
      out.operatorSpan = publicMatchSpans([publicProperty(match, 'operatorSpan')], item.text)[0];
      const withinStructure = span => span.start >= out.structureSpan.start && span.end <= out.structureSpan.end;
      if (!withinStructure(out.operatorSpan)) shape();
      const slots = publicProperty(match, 'slots');
      if (!Array.isArray(slots)) shape();
      out.slots = slots.map(value => {
        if (!plain(value)) shape();
        const slot = publicProperty(value, 'slot');
        if (!['label-wording', 'earlier-wording', 'later-wording'].includes(slot)) shape();
        const span = publicMatchSpans([value], item.text)[0];
        if (!withinStructure(span)) shape();
        return { slot, ...span };
      });
      if (out.wordingKind === 'raw-label-request-wording') {
        if (out.slots.length !== 1 || out.slots[0].slot !== 'label-wording'
          || out.slots[0].start < out.operatorSpan.end) shape();
      } else if (out.slots.length !== 2 || out.slots[0].slot !== 'earlier-wording'
        || out.slots[1].slot !== 'later-wording' || out.slots[0].end > out.operatorSpan.start
        || out.slots[1].start < out.operatorSpan.end) shape();
      const wrapper = publicProperty(match, 'rawWrapperSpan');
      if (wrapper !== undefined) out.rawWrapperSpan = publicMatchSpans([wrapper], item.text)[0];
    } else if (kind === 'metadata-speaker-anchor') {
      if (requiredText('speaker') !== item.speaker || requiredText('field') !== 'speaker') shape();
      optionalText('queryName'); optionalText('displayName');
      const keySource = optionalText('keySource');
      if (keySource !== undefined && keySource !== 'snapshot-speaker-directory') shape();
    } else {
      const aliases = publicProperty(match, 'aliases');
      if (!Array.isArray(aliases) || !aliases.length || aliases.some(alias => !text(alias))) shape();
      out.aliases = [...aliases]; optionalText('matchedAlias'); optionalText('relation');
      const via = publicProperty(match, 'via');
      if (via !== undefined) {
        if (Array.isArray(via)) out.via = via.map(value => ref(value, scope));
        else out.via = ref(via, scope);
      }
      if (kind === 'bounded-explicit-alias-chain') {
        const maxAliasHops = publicProperty(match, 'maxAliasHops');
        if (maxAliasHops !== undefined) { if (maxAliasHops !== 2) shape(); out.maxAliasHops = 2; }
      } else spans(false);
    }
    return [out];
  });
}
function recallCoverage(value, itemCount) {
  if (!plain(value) || itemCount === 0) shape();
  const fields = ['mode', 'reason', 'completeTimeline', 'notice'];
  const out = Object.fromEntries(fields.map(key => [key, publicProperty(value, key)]));
  if (out.mode !== 'partial-history' || out.reason !== 'recall-budget' || out.completeTimeline !== false
    || out.notice !== '本轮预算内选录部分历史原文；不能据此判断全部、最早最新或当前有效。') shape();
  return out;
}
function turn(value, scope) {
  if (value === null) return null;
  if (!plain(value) || !sameMemoryScope(value.scope, scope) || !text(value.turnId)
    || !['prepared', 'dispatched', 'skipped', 'completed', 'failed', 'cancelled'].includes(value.status)
    || typeof value.used !== 'boolean' || !Array.isArray(value.items)
    || value.reason !== null && !text(value.reason)) shape();
  const items = value.items.map(item => {
    if (!plain(item) || item.active !== true || item.audience !== 'public-narrative'
      || ['text', 'speaker', 'kind'].some(key => !text(item[key])) || !revision(item.order)) shape();
    // The engine's proof-bearing provenance is deliberately not a browser DTO.
    return { ref: ref(item.ref, scope), active: true, audience: 'public-narrative', text: item.text,
      speaker: item.speaker, kind: item.kind, order: item.order, provenance: {},
      ...(Object.hasOwn(item, 'matches') ? { matches: publicMatches(publicProperty(item, 'matches'), item, scope) } : {}) };
  });
  if (value.trigger !== null && (!plain(value.trigger) || !text(value.trigger.kind) || !text(value.trigger.source))) shape();
  if (!plain(value.sdkUsage)) shape();
  const sdkUsage = Object.fromEntries(['inputTokens', 'outputTokens', 'totalTokens'].map(key => {
    if (value.sdkUsage[key] !== null && !revision(value.sdkUsage[key])) shape();
    return [key, value.sdkUsage[key]];
  }));
  return { turnId: value.turnId, scope: { ...scope }, status: value.status, used: value.used, items,
    trigger: value.trigger === null ? null : { kind: value.trigger.kind, source: value.trigger.source },
    budget: budget(value.budget), sdkUsage, reason: value.reason,
    ...(Object.hasOwn(value, 'recallCoverage') ? { recallCoverage: recallCoverage(publicProperty(value, 'recallCoverage'), items.length) } : {}) };
}
/** Whitelist DTO fields, never recursively copy native/proof-bearing objects. */
export function projectMemoryTransparencyResult(action, value, scope) {
  if (action !== 'read') return control(value, scope);
  if (!plain(value) || value.format !== 'memory-v2-control-panel@1' || value.recall?.format !== 'memory-v2-transparency@1'
    || !sameMemoryScope(value.recall.scope, scope)) shape();
  return { format: 'memory-v2-control-panel@1', control: control(value.control, scope),
    recall: { format: 'memory-v2-transparency@1', scope: { ...scope }, turn: turn(value.recall.turn, scope) } };
}
