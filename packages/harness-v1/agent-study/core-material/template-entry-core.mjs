import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseFrontHandoff, publicEntitiesForContent, wrapCallProduct } from './handoff.mjs';
import { clarificationText, isClarificationTurn, normalizeAssignment, projectStoryConversation } from './crew-contract.mjs';
import { rebuildResults } from './programs/compat-bounded-programs.mjs';
import { performActors } from './template-actor-performance.mjs';
import { parseAdjudicationPolicy, runAdjudicationPolicy } from './template-adjudication-policy.mjs';

const STATE_PROPOSAL_MODULE = './packages/harness-v1/agent-study/native-state-proposal.mjs';
let assignmentHookModule = null;
let assignmentHook = null;

function parseJson(text, code) {
  try { const value = JSON.parse(String(text)); if (!value || typeof value !== 'object') throw new Error('not object'); return value; }
  catch (error) { throw Object.assign(new Error(`${code}: ${error.message}`, { cause: error }), { code }); }
}
function assertAssignmentArrays(value) {
  for (const field of ['beats', 'constraints']) {
    if (Object.hasOwn(value, field) && !Array.isArray(value[field])) {
      throw new TypeError(`assignment.${field} must be an array`);
    }
  }
}
const RUNTIME_CALL_ID = /^call-(?:[0-9]{4}|[1-9][0-9]{4,})$/u;
function assignmentTextClass(text) {
  const trimmed = text.trimStart();
  if (trimmed === '') return 'empty';
  const first = trimmed.codePointAt(0);
  if (first === 0x60) return 'fence';
  if (first === 0x7b) return 'object';
  if (first === 0x5b) return 'array';
  if (first === 0x22) return 'string';
  return first < 0x20 || (first >= 0x7f && first <= 0x9f) ? 'other' : 'text';
}
function assignmentParseDiagnostics(result) {
  const text = String(result?.text);
  const rawText = typeof result?.rawText === 'string' ? result.rawText : null;
  const textBytes = Buffer.byteLength(text, 'utf8');
  const diagnostics = {
    stage: 'assignment',
    agentId: 'crew',
    callId: typeof result?.callId === 'string' && RUNTIME_CALL_ID.test(result.callId) ? result.callId : null,
    textBytes,
    textSha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    rawTextBytes: rawText === null ? null : Buffer.byteLength(rawText, 'utf8'),
    rawTextSha256: rawText === null ? null : createHash('sha256').update(rawText, 'utf8').digest('hex'),
    textEqualsRawText: rawText === null ? null : text === rawText,
    firstNonWhitespace: assignmentTextClass(text),
    looksFenced: text.trimStart().startsWith('```')
  };
  return Object.freeze(diagnostics);
}
function assertClarificationHandoff(value) {
  const fail = (at, message) => {
    throw Object.assign(new Error(`${at}: ${message}`), { code: 'AG_HANDOFF_INVALID', at });
  };
  if (value.intent.action !== 'clarify') fail('front/intent/action', 'unresolved requires action clarify');
  if (value.intent.targetId !== null) fail('front/intent/targetId', 'clarification targetId must be null');
  if (value.references.length !== 0) fail('front/references', 'clarification references must be empty');
  if (value.wishes.length !== 0) fail('front/wishes', 'clarification wishes must be empty');
  if (value.contract === 'ag-front-handoff@2' && Object.hasOwn(value, 'contextRefs')) {
    if (!Array.isArray(value.contextRefs)) fail('front/contextRefs', 'clarification contextRefs must be an array');
    if (value.contextRefs.length !== 0) fail('front/contextRefs', 'clarification contextRefs must be empty');
  }
}
const NATIVE_SELECTION_URL = new URL('./native-curator-selection.json', import.meta.url);
const NATIVE_POINTER = /^\/data\/character_book\/entries\/(0|[1-9][0-9]*)$/u;
const NATIVE_CORE = new Map([
  ['/data/name', 'name'],
  ['/data/description', 'description'],
  ['/data/personality', 'personality'],
  ['/data/scenario', 'scenario'],
  ['/data/first_mes', 'first_mes'],
  ['/data/mes_example', 'mes_example']
]);
const NATIVE_HASH = /^[a-f0-9]{64}$/u;
const NATIVE_FRAGMENT_KEYS = ['sourcePointer', 'occurrence', 'order', 'content', 'contentSha256'];
function nativeSelection() {
  let text;
  try { text = readFileSync(NATIVE_SELECTION_URL, 'utf8'); }
  catch (cause) {
    if (cause !== null && typeof cause === 'object' && cause.code === 'ENOENT') {
      throw Object.assign(new Error('native curator selection file is missing'), { code: 'NATIVE_CURATOR_SELECTION_MISSING', cause });
    }
    throw cause;
  }
  let value;
  try { value = JSON.parse(text); }
  catch (cause) { throw Object.assign(new Error('native curator selection is not valid JSON'), { code: 'NATIVE_CURATOR_SELECTION_INVALID', cause }); }
  const invalid = (message, cause) => Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code: 'NATIVE_CURATOR_SELECTION_INVALID' });
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid('native selection must be an object');
  const v3 = value.contract === 'native-curator-selection@3';
  const v2 = value.contract === 'native-curator-selection@2';
  const keys = v3
    ? ['contract', 'expectedSourceSha256', 'candidateSha256', 'selectedEntryPointers', 'selectedFragments', 'coreFields', 'partitionOrder']
    : (v2 ? ['contract', 'expectedSourceSha256', 'selectedEntryPointers', 'selectedFragments'] : ['contract', 'expectedSourceSha256', 'selectedEntryPointers']);
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) throw invalid(v3 ? 'exact native-curator-selection@3 fields required' : (v2 ? 'exact native-curator-selection@2 fields required' : 'exact native-curator-selection@1 fields required'));
  if (v3 ? value.contract !== 'native-curator-selection@3' : (v2 ? value.contract !== 'native-curator-selection@2' : value.contract !== 'native-curator-selection@1')) throw invalid('wrong native selection contract');
  if (typeof value.expectedSourceSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.expectedSourceSha256)) throw invalid('expectedSourceSha256 must be 64 lowercase hex');
  if (v3 && (typeof value.candidateSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.candidateSha256))) throw invalid('candidateSha256 must be 64 lowercase hex');
  if (!Array.isArray(value.selectedEntryPointers)) throw invalid('selectedEntryPointers must be an array');
  const seen = new Set();
  for (const pointer of value.selectedEntryPointers) {
    if (typeof pointer !== 'string' || !NATIVE_POINTER.test(pointer)) throw invalid('pointer must be /data/character_book/entries/<index>');
    if (seen.has(pointer)) throw invalid('duplicate pointer is not allowed');
    seen.add(pointer);
  }
  const base = {
    contract: value.contract,
    expectedSourceSha256: value.expectedSourceSha256,
    selectedEntryPointers: Object.freeze([...value.selectedEntryPointers])
  };
  if (!v2 && !v3) return Object.freeze(base);
  if (!Array.isArray(value.selectedFragments)) throw invalid('selectedFragments must be an array');
  if (v2 && value.selectedFragments.length === 0) throw invalid('selectedFragments must be a non-empty ordered array');
  const identities = new Set();
  for (const [index, row] of value.selectedFragments.entries()) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).length !== NATIVE_FRAGMENT_KEYS.length || !NATIVE_FRAGMENT_KEYS.every(key => Object.hasOwn(row, key))) {
      throw invalid(`selectedFragments[${index}] must have exact fragment fields`);
    }
    if (typeof row.sourcePointer !== 'string' || !seen.has(row.sourcePointer)) throw invalid(`selectedFragments[${index}].sourcePointer must be selected`);
    if (!Number.isSafeInteger(row.occurrence) || row.occurrence < 0) throw invalid(`selectedFragments[${index}].occurrence must be non-negative`);
    if (row.order !== index) throw invalid(`selectedFragments[${index}].order must equal array position`);
    if (typeof row.content !== 'string' || row.content === '') throw invalid(`selectedFragments[${index}].content must be non-empty`);
    if (typeof row.contentSha256 !== 'string' || !NATIVE_HASH.test(row.contentSha256)) throw invalid(`selectedFragments[${index}].contentSha256 must be 64 lowercase hex`);
    const identity = `${row.sourcePointer}\u0000${row.occurrence}`;
    if (identities.has(identity)) throw invalid('duplicate sourcePointer/occurrence identity');
    identities.add(identity);
  }
  if (!v3) return Object.freeze({
    ...base,
    selectedFragments: Object.freeze(value.selectedFragments.map(row => Object.freeze({
      sourcePointer: row.sourcePointer, occurrence: row.occurrence, order: row.order,
      content: row.content, contentSha256: row.contentSha256
    })))
  });
  if (value.partitionOrder === null || typeof value.partitionOrder !== 'object' || !Array.isArray(value.partitionOrder)
    || value.partitionOrder.length !== 2 || value.partitionOrder[0] !== 'worldbook' || value.partitionOrder[1] !== 'core') {
    throw invalid('partitionOrder must be worldbook,core');
  }
  if (!Array.isArray(value.coreFields) || value.coreFields.length === 0) throw invalid('coreFields must be a non-empty ordered array');
  const corePointers = new Set();
  const coreOrders = new Set();
  for (const [index, row] of value.coreFields.entries()) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).length !== 3 || !['sourcePointer', 'order', 'contentSha256'].every(key => Object.hasOwn(row, key))) {
      throw invalid(`coreFields[${index}] must have exact sourcePointer/order/contentSha256`);
    }
    if (!NATIVE_CORE.has(row.sourcePointer) || seen.has(row.sourcePointer)) throw invalid(`coreFields[${index}] pointer invalid or duplicates WB`);
    if (row.order !== index) throw invalid(`coreFields[${index}].order must equal array position`);
    if (corePointers.has(row.sourcePointer) || coreOrders.has(row.order)) throw invalid('duplicate core pointer/order');
    if (typeof row.contentSha256 !== 'string' || !NATIVE_HASH.test(row.contentSha256)) throw invalid(`coreFields[${index}] hash invalid`);
    corePointers.add(row.sourcePointer);
    coreOrders.add(row.order);
  }
  return Object.freeze({
    ...base,
    selectedFragments: Object.freeze(value.selectedFragments.map(row => Object.freeze({
      sourcePointer: row.sourcePointer, occurrence: row.occurrence, order: row.order,
      content: row.content, contentSha256: row.contentSha256
    }))),
    coreFields: Object.freeze(value.coreFields.map(row => Object.freeze({ sourcePointer: row.sourcePointer, order: row.order, contentSha256: row.contentSha256 }))),
    partitionOrder: Object.freeze(['worldbook', 'core'])
  });
}
export async function nativeMaterials(api, selection) {
  const v3 = selection.contract === 'native-curator-selection@3';
  const v2 = selection.contract === 'native-curator-selection@2';
  const request = v3 ? {
    contract: 'native-curator-request@3',
    expectedSourceSha256: selection.expectedSourceSha256,
    selectedEntryPointers: [...selection.selectedEntryPointers],
    selectedFragments: selection.selectedFragments.map(row => ({ ...row })),
    coreFields: selection.coreFields.map(row => ({ ...row })),
    partitionOrder: [...selection.partitionOrder]
  } : (v2 ? {
    contract: 'native-curator-request@2',
    expectedSourceSha256: selection.expectedSourceSha256,
    selectedEntryPointers: [...selection.selectedEntryPointers],
    selectedFragments: selection.selectedFragments.map(row => ({ ...row }))
  } : {
    contract: 'native-curator-request@1',
    expectedSourceSha256: selection.expectedSourceSha256,
    selectedEntryPointers: [...selection.selectedEntryPointers]
  });
  const answer = await api.call('native-curator', [{ role: 'user', content: JSON.stringify(request) }]);
  const invalid = message => Object.assign(new Error(message), { code: 'NATIVE_CURATOR_RESULT_INVALID' });
  let value;
  try { value = JSON.parse(String(answer.text)); }
  catch (cause) { throw Object.assign(invalid('native materials is not valid JSON'), { cause }); }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid('native materials must be an object');
  if (v3 ? value.contract !== 'native-curator-materials@3'
    : (v2 ? value.contract !== 'native-curator-materials@2' : value.contract !== 'native-curator-materials@1')) throw invalid(v3 ? 'native-curator-materials@3 required' : (v2 ? 'native-curator-materials@2 required' : 'native-curator-materials@1 required'));
  if (value.source === null || typeof value.source !== 'object' || value.source.sha256 !== selection.expectedSourceSha256) throw invalid('source binding differs from the selection');
  if (v3) {
    if (value.worldbook === null || typeof value.worldbook !== 'object'
      || value.core === null || typeof value.core !== 'object'
      || !Array.isArray(value.worldbook.materials) || value.worldbook.materials.length !== selection.selectedEntryPointers.length
      || !Array.isArray(value.worldbook.fragments) || value.worldbook.fragments.length !== selection.selectedFragments.length
      || !Array.isArray(value.core.materials) || value.core.materials.length !== selection.coreFields.length) {
      throw invalid('@3 worldbook/core material counts differ');
    }
    const worldbook = [];
    for (const [index, row] of value.worldbook.materials.entries()) {
      if (row === null || typeof row !== 'object' || row.sourcePointer !== selection.selectedEntryPointers[index] || typeof row.content !== 'string') throw invalid('worldbook material identity differs');
      worldbook.push(row.content);
    }
    const fragments = [];
    for (const [index, row] of value.worldbook.fragments.entries()) {
      const expected = selection.selectedFragments[index];
      if (row === null || typeof row !== 'object' || row.sourcePointer !== expected.sourcePointer || row.occurrence !== expected.occurrence || row.order !== expected.order || row.content !== expected.content || row.contentSha256 !== expected.contentSha256) throw invalid('worldbook fragment identity differs');
      fragments.push(row.content);
    }
    const core = [];
    for (const [index, row] of value.core.materials.entries()) {
      const expected = selection.coreFields[index];
      if (row === null || typeof row !== 'object' || row.sourcePointer !== expected.sourcePointer || row.order !== expected.order || row.contentSha256 !== expected.contentSha256 || typeof row.content !== 'string') throw invalid('core material identity differs');
      core.push(row.content);
    }
    return [...(selection.selectedFragments.length > 0 ? fragments : worldbook), ...core];
  }
  if (!Array.isArray(value.materials) || value.materials.length !== selection.selectedEntryPointers.length) throw invalid('materials count differs from the selection');
  const contents = [];
  for (const [index, row] of value.materials.entries()) {
    if (row === null || typeof row !== 'object' || row.sourcePointer !== selection.selectedEntryPointers[index] || typeof row.content !== 'string') {
      throw invalid('material pointer, order or content differs from the selection');
    }
    contents.push(row.content);
  }
  if (!v2) return contents;
  if (!Array.isArray(value.fragments) || value.fragments.length !== selection.selectedFragments.length) throw invalid('fragments count differs from the selection');
  const derived = [];
  for (const [index, row] of value.fragments.entries()) {
    const expected = selection.selectedFragments[index];
    if (row === null || typeof row !== 'object' || row.sourcePointer !== expected.sourcePointer
      || row.occurrence !== expected.occurrence || row.order !== expected.order || row.content !== expected.content
      || row.contentSha256 !== expected.contentSha256) throw invalid('fragment identity, order or content differs from the selection');
    derived.push(row.content);
  }
  return derived;
}
export async function run(api) {
  assignmentHook = null;
  assignmentHookModule = null;
  const config = JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8'));
  const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
  const nativeMode = config.native !== null && typeof config.native === 'object' && config.native.mode === 'explicit';
  const selection = nativeMode ? nativeSelection() : null;
  const stateMode = typeof api.turn?.stateMode === 'string' ? api.turn.stateMode : 'none';
  let stateProduction = null;
  let stateRuntime = null;
  if (existsSync(new URL('./state-production.json', import.meta.url)) && existsSync(new URL('./assignment-state.json', import.meta.url))) {
    throw Object.assign(new Error('stateProduction and assignmentState cannot both be configured'), { code: 'NATIVE_ASSIGNMENT_STATE_PRODUCTION_MUTEX' });
  }
  if (stateMode === 'records') {
    const stateProductionUrl = new URL('./state-production.json', import.meta.url);
    if (existsSync(stateProductionUrl)) {
      stateRuntime = await import(STATE_PROPOSAL_MODULE);
      stateProduction = stateRuntime.loadStateProduction(readFileSync(stateProductionUrl));
    }
  }
  const originalInput = String(api.turn.input);
  if (existsSync(new URL('./assignment-state.json', import.meta.url))) {
    assignmentHookModule = await import('./assignment-state-entry-hook.mjs');
    assignmentHook = assignmentHookModule.prepareAssignmentStage({ api, originalInput, turn: api.turn });
  }
  const assignmentContext = assignmentHook === null ? null : {
    contract: 'native-assignment-front-context@1',
    needsSelection: assignmentHook.clarification,
    targetCount: assignmentHook.resource.openingTargets.length,
    instruction: 'When needsSelection is true, request clarification through the existing strict handoff; do not assume a cast. Preserve originalInput and use only unresolved surfaces present in it.'
  };
  const policyFile = new URL('./judge-policy.json', import.meta.url);
  const judgePolicy = parseAdjudicationPolicy(readFileSync(policyFile));
  if (typeof api.readConversation !== 'function') throw Object.assign(new Error('api.readConversation is required'), { code: 'API_READ_CONVERSATION_MISSING' });
  const conversation = api.readConversation();
  const storyConversation = projectStoryConversation(conversation);
  let front = null;
  let frontFindings = [];
  let frontTurns = [];
  let publicEntities = null;
  if (config.cooperative) {
    frontTurns = storyConversation.slice(-2).map(turn => ({ turnId: turn.turnId, input: turn.input, text: turn.text }));
    publicEntities = publicEntitiesForContent(content);
    const frontResult = await api.call('front', [{ role: 'user', content: JSON.stringify({ mode: 'front', originalInput, recentTurns: frontTurns, publicEntities, ...(assignmentContext === null ? {} : { assignmentContext }) }) }]);
    const parsed = parseFrontHandoff(frontResult.text, { originalInput, publicEntities, recentTurns: frontTurns });
    front = wrapCallProduct('front', frontResult, parsed);
    if (parsed.unresolved.length > 0) {
      assertClarificationHandoff(parsed);
      api.emitText(clarificationText(parsed.unresolved));
      return;
    }
    if (typeof api.toolRecords !== 'function') throw Object.assign(new Error('api.toolRecords is required'), { code: 'API_TOOL_RECORDS_MISSING' });
    frontFindings = api.toolRecords()
      .filter(record => record.agentId === 'front' && record.callId === frontResult.callId &&
        record.toolId === 'public-material.search' && record.status === 'ok')
      .map(record => ({
        agentId: record.agentId, callId: record.callId, toolCallId: record.toolCallId,
        toolId: record.toolId, status: record.status,
        results: Array.isArray(record.result?.results)
          ? record.result.results.slice(0, 8).map(item => ({ id: item.id, basisRef: item.basisRef }))
          : []
      }));
  }
  if (assignmentHook?.clarification) {
    throw Object.assign(new Error('a valid front clarification handoff is required before crew execution'), { code: 'ASSIGNMENT_SELECTION_REQUIRED' });
  }
  let rules = null; let directorMaterials; let recentTurns; let unknowns = null; let material = null;
  if (nativeMode) {
    directorMaterials = await nativeMaterials(api, selection);
    if (!Object.hasOwn(content, 'rules')) {
      rules = [];
      unknowns = Object.freeze(['content.rules']);
    } else {
      if (!Array.isArray(content.rules)) throw Object.assign(new Error('native-provided content.rules must be an array'), { code: 'NATIVE_CURATOR_RULES_INVALID' });
      for (const item of content.rules) {
        if (typeof item !== 'string' || item.trim() === '') throw Object.assign(new Error('native-provided content.rules items must be non-empty strings'), { code: 'NATIVE_CURATOR_RULES_INVALID' });
      }
      rules = content.rules.slice();
      unknowns = Object.freeze([]);
    }
    recentTurns = storyConversation.slice(-1).map(turn => ({ input: turn.input, text: turn.text, turnId: typeof turn.turnId === 'string' ? turn.turnId : null }));
  } else {
    const curatorResult = await api.call('curator', [{ role: 'user', content: JSON.stringify({ contract: 'ag-curator-request@1', originalInput, front, conversation: storyConversation }) }]);
    material = parseJson(curatorResult.text, 'CURATOR_JSON_INVALID');
    if (material.contract !== 'ag-material-handoff@1' || !Array.isArray(material.requiredRules)) throw Object.assign(new Error('CURATOR_CONTRACT_INVALID'), { code: 'CURATOR_CONTRACT_INVALID' });
    if (!material.directorOnly || !Array.isArray(material.directorOnly.materials)) throw Object.assign(new Error('CURATOR_MATERIALS_INVALID'), { code: 'CURATOR_MATERIALS_INVALID' });
    const conversationMaterial = material.directorOnly?.conversation;
    if (!conversationMaterial || conversationMaterial.source !== 'accepted-conversation' || !Array.isArray(conversationMaterial.turns)) throw Object.assign(new Error('CURATOR_CONVERSATION_INVALID'), { code: 'CURATOR_CONVERSATION_INVALID' });
    recentTurns = conversationMaterial.turns.slice(-2).map(turn => {
      if (!turn || typeof turn.input !== 'string' || typeof turn.text !== 'string') throw Object.assign(new Error('CURATOR_CONVERSATION_INVALID'), { code: 'CURATOR_CONVERSATION_INVALID' });
      return { input: turn.input, text: turn.text, turnId: typeof turn.turnId === 'string' ? turn.turnId : null };
    });
    directorMaterials = material.directorOnly?.materials;
  }
  const compat = await api.call('compat-request', [{ role: 'user', content: JSON.stringify({ contract: 'ag-compat-request@1', originalInput, conversation: storyConversation }) }]);
  const prepared = parseJson(compat.text, 'COMPAT_JSON_INVALID');
  if (prepared.contract !== 'ag-compat-prepared@1' || !prepared.request || !Array.isArray(prepared.request.messages)) throw Object.assign(new Error('COMPAT_CONTRACT_INVALID'), { code: 'COMPAT_CONTRACT_INVALID' });
  const preparedMessages = prepared.request.messages;
  const resultMaterials = JSON.parse(readFileSync(new URL('./compat-result.json', import.meta.url), 'utf8'));
  let stateAdjudication = null;
  let stateFinalized = false;
  async function finalize(finalText, finalCallId, crewSource) {
    if (stateFinalized) throw Object.assign(new Error('state finalize already executed for this turn'), { code: 'STATE_FINALIZE_DUPLICATE' });
    stateFinalized = true;
    if (typeof finalText !== 'string' || finalText.trim() === '') throw Object.assign(new Error('EMPTY_FINAL_TEXT'), { code: 'EMPTY_FINAL_TEXT' });
    if (typeof api.turn.turnId !== 'string' || typeof api.instanceId !== 'string') throw Object.assign(new Error('RESULT_SOURCE_MISSING'), { code: 'RESULT_SOURCE_MISSING' });
    const resultConversation = conversation.filter(turn => !isClarificationTurn(turn));
    const rebuilt = await rebuildResults({ conversation: resultConversation, instanceId: api.instanceId, crewSource }, resultMaterials);
    const result = await api.call('compat-result', [{ role: 'user', content: JSON.stringify({ contract: 'ag-compat-result-request@1', rawText: finalText, source: { instanceId: api.instanceId, turnId: api.turn.turnId, crewCallId: finalCallId }, previousProjection: rebuilt.projection }) }]);
    const prepared = parseJson(result.text, 'COMPAT_RESULT_JSON_INVALID');
    if (prepared.contract !== 'ag-compat-result-prepared@1' || prepared.rawText !== finalText) throw Object.assign(new Error('COMPAT_RESULT_INVALID'), { code: 'COMPAT_RESULT_INVALID' });
    if (stateProduction !== null) {
      // records mode: the accepted snapshot is read even when no key is writable,
      // so the state remains foldable/projectable. A failed read is the original
      // error; there is no initial-state fallback.
      const records = api.readRecords();
      const base = stateRuntime.prepareStateBase({ production: stateProduction, records });
      if (stateProduction.updatePolicy.allowedKeys.length > 0) {
        const request = stateRuntime.stateProducerRequest({
          production: stateProduction,
          baseState: base.baseState,
          input: originalInput,
          finalText,
          rules: rules ?? [],
          adjudication: stateAdjudication,
          recentTurns
        });
        const answer = await api.call('state-producer', [{ role: 'user', content: JSON.stringify(request) }]);
        if (answer === null || typeof answer !== 'object' || typeof answer.text !== 'string' || answer.text.trim() === '') {
          throw Object.assign(new Error('state producer returned no text'), { code: 'STATE_PROPOSAL_INVALID' });
        }
        const variables = stateRuntime.parseStateProposal(answer.text, stateProduction);
        if (Object.keys(variables).length > 0) {
          const proposed = stateRuntime.buildStateRecord({
            production: stateProduction,
            records: base.records,
            variables
          });
          api.propose({ worldRecords: proposed.worldRecords });
        }
      }
    }
    if (assignmentHook !== null && assignmentHookModule !== null) {
      await assignmentHookModule.finalizeAssignmentStage({ api, hook: assignmentHook, finalText, originalInput, recentTurns });
    }
    api.emitText(finalText);
  }
  if (!nativeMode) {
    rules = material.requiredRules.map((rule, i) => {
      if (!rule || typeof rule.text !== 'string' || rule.basisRef !== `content.json#/rules/${i}`) throw Object.assign(new Error('CURATOR_RULE_INVALID'), { code: 'CURATOR_RULE_INVALID' });
      return rule.text;
    });
  }
  const directorExtra = nativeMode ? { unknowns } : {};
  if (!config.cooperative) {
    const crew = await api.call('crew', [...preparedMessages, { role: 'user', content: JSON.stringify({ mode: 'write', input: originalInput, rules, materials: directorMaterials, recentTurns, ...directorExtra }) }]);
    await finalize(crew.text, crew.callId, 'unique-crew'); return;
  }
  const castIds = content.people.map(person => person.id);
  const adjudication = await runAdjudicationPolicy({ policy: judgePolicy, originalInput, instanceId: api.instanceId, turnId: api.turn.turnId, api, front: front?.value ?? null, publicEntities, recentTurns: frontTurns });
  stateAdjudication = adjudication.payload ?? null;
  const assignPayload = { mode: 'assign', input: originalInput, rules, materials: directorMaterials, recentTurns, front: front?.value ?? null, toolFindings: frontFindings, ...directorExtra, cast: content.people.map(p => ({ id: p.id, name: p.name })) };
  if (adjudication.payload) assignPayload.judge = adjudication.payload;
  const assignmentResult = await api.call('crew', [...preparedMessages, { role: 'user', content: JSON.stringify(assignPayload) }]);
  let parsedAssignment;
  try {
    parsedAssignment = parseJson(assignmentResult.text, 'ASSIGNMENT_JSON_INVALID');
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ASSIGNMENT_JSON_INVALID') {
      error.diagnostics = assignmentParseDiagnostics(assignmentResult);
    }
    throw error;
  }
  assertAssignmentArrays(parsedAssignment);
  let assignment = normalizeAssignment(parsedAssignment, { actorIds: castIds, visibleFacts: [], authoritativeMechanicalResults: [] });
  if (assignmentHook !== null) {
    const stage = assignmentHook;
    if (stage !== null) {
      assignment = assignmentHookModule.filterActiveAssignment({ assignment, activation: stage.activation });
      assignment = {
        ...assignment,
        cast: assignment.cast.map(member => ({ ...member, note: member.note + '\n[SELF_STATE]\n' + JSON.stringify(stage.projection.fields) }))
      };
      assignmentHook = stage;
    }
  }
  const performances = await performActors({ assignment, originalInput, call: (actorId, messages) => api.call(actorId, messages) });
  if (typeof api.toolRecords !== 'function') throw Object.assign(new Error('api.toolRecords is required'), { code: 'API_TOOL_RECORDS_MISSING' });
  const toolRecords = api.toolRecords();
  if (!Array.isArray(toolRecords)) throw Object.assign(new Error('api.toolRecords must return an array'), { code: 'API_TOOL_RECORDS_INVALID' });
  const sourceRecords = toolRecords.filter(record => record.toolId === 'public-material.search' && record.status === 'ok' && record.agentId === 'crew');
  const exactRecords = sourceRecords.filter(record => record.callId === assignmentResult.callId);
  const toolFindings = (exactRecords.length ? exactRecords : sourceRecords).map(record => ({ toolCallId: record.toolCallId, callId: record.callId, toolId: record.toolId, args: record.args, result: record.result }));
  const editPayload = { mode: 'edit', input: originalInput, assignment, performances, rules, recentTurns, ...(nativeMode ? { materials: directorMaterials, unknowns } : {}), front: front?.value ?? null, toolFindings: [...frontFindings, ...toolFindings], mechanicalResults: [] };
  if (adjudication.payload) editPayload.judge = adjudication.payload;
  const edited = await api.call('crew', [...preparedMessages, { role: 'user', content: JSON.stringify(editPayload) }]);
  await finalize(edited.text, edited.callId, 'last-crew');
}

