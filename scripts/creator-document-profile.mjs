import { checkpoint, check, copy, encode, exact, fail, HASH, ID, sha, textValue } from './creator-project-store.mjs';

const BINDING_KEYS = ['projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion', 'baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest'];
const compact = value => JSON.stringify(value);
const identity = data => ({ bytes: Buffer.byteLength(data), sha256: sha(data) });
const same = (a, b) => compact(a) === compact(b);
function jsonData(value, label) {
  const visit = item => {
    check(item === null || ['string', 'boolean', 'number', 'object'].includes(typeof item), 'DATA_INVALID', `${label} must be JSON data`);
    if (typeof item === 'number') check(Number.isFinite(item), 'DATA_INVALID', `${label} must be JSON data`);
    if (item && typeof item === 'object') {
      check(Array.isArray(item) || Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null, 'DATA_INVALID', `${label} must be JSON data`);
      for (const key of Object.keys(item)) {
        visit(item[key]);
      }
    }
  };
  visit(value);
  return copy(value);
}
function strings(value, label) {
  check(Array.isArray(value) && value.every(item => typeof item === 'string') && new Set(value).size === value.length, 'PROFILE_INVALID', `${label} must be unique strings`);
  return [...value];
}
function capabilities(value) {
  exact(value, ['supported', 'unsupported'], 'PROFILE_INVALID');
  return { supported: strings(value.supported, 'supported'), unsupported: strings(value.unsupported, 'unsupported') };
}
export function decodePointer(pointer) {
  check(typeof pointer === 'string' && pointer.startsWith('/') && !/~(?![01])/u.test(pointer), 'POINTER_INVALID', 'a strictly encoded non-root JSON pointer is required');
  const parts = pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  check(parts.every(part => !['__proto__', 'prototype', 'constructor'].includes(part)), 'POINTER_INVALID', 'unsafe pointer key');
  return parts;
}
function locate(document, pointer) {
  const parts = decodePointer(pointer);
  let value = document;
  let parent;
  let key;
  for (const part of parts) {
    check(value !== null && typeof value === 'object', 'FIELD_PATH_INVALID', 'field must identify an existing leaf');
    if (Array.isArray(value)) check(/^(0|[1-9][0-9]*)$/.test(part) && Number.isSafeInteger(Number(part)) && Number(part) < value.length, 'FIELD_PATH_INVALID', 'array pointer must use an existing canonical index');
    check(Object.hasOwn(value, part), 'FIELD_PATH_INVALID', 'field must identify an existing leaf');
    parent = value; key = part; value = value[part];
  }
  check(value === null || typeof value !== 'object', 'FIELD_PATH_INVALID', 'only existing leaves are editable');
  return { parent, key, value };
}
function leafType(value) { return value === null ? 'null' : typeof value; }
export function validateCreatorProfile(input) {
  exact(input, ['contract', 'profileId', 'sourceFormat', 'hostProfile', 'fields', 'capabilities'], 'PROFILE_INVALID');
  check(input.contract === 'creator-document-profile@1', 'PROFILE_INVALID', 'unsupported profile contract');
  for (const key of ['profileId', 'sourceFormat', 'hostProfile']) textValue(input[key], key);
  check(Array.isArray(input.fields), 'PROFILE_INVALID', 'fields must be an array');
  const ids = new Set();
  const paths = new Set();
  const fields = input.fields.map(field => {
    exact(field, ['fieldId', 'pointer', 'type', 'operations', 'consumer', 'impact'], 'PROFILE_INVALID');
    textValue(field.fieldId, 'fieldId'); textValue(field.impact, 'impact');
    const decoded = compact(decodePointer(field.pointer));
    check(!ids.has(field.fieldId) && !paths.has(decoded), 'PROFILE_INVALID', 'duplicate field or pointer mapping');
    ids.add(field.fieldId); paths.add(decoded);
    check(['string', 'number', 'boolean', 'null'].includes(field.type), 'PROFILE_INVALID', 'only scalar field types are supported');
    check(same(field.operations, ['set-value']), 'PROFILE_INVALID', 'only set-value is supported');
    exact(field.consumer, ['status', 'evidence'], 'PROFILE_INVALID');
    check(['verified', 'pending', 'unsupported'].includes(field.consumer.status), 'PROFILE_INVALID', 'invalid consumer status');
    check(typeof field.consumer.evidence === 'string', 'PROFILE_INVALID', 'consumer evidence must be a string');
    if (field.consumer.status === 'verified') textValue(field.consumer.evidence, 'consumer evidence');
    return { fieldId: field.fieldId, pointer: field.pointer, type: field.type, operations: ['set-value'],
      consumer: { status: field.consumer.status, evidence: field.consumer.evidence }, impact: field.impact };
  });
  const profile = { contract: input.contract, profileId: input.profileId, sourceFormat: input.sourceFormat, hostProfile: input.hostProfile, fields, capabilities: capabilities(input.capabilities) };
  return { profile, bytes: encode(profile), sha256: sha(encode(profile)) };
}
function checkIdentity(value, label) {
  exact(value, ['bytes', 'sha256'], 'SOURCE_INVALID');
  check(Number.isSafeInteger(value.bytes) && value.bytes >= 0 && typeof value.sha256 === 'string' && HASH.test(value.sha256), 'SOURCE_INVALID', `invalid ${label} identity`);
}
function normalizeSource(input, profile) {
  exact(input, ['contract', 'sourceId', 'document', 'payload', 'original', 'sourceArchiveDigest', 'inventory', 'compatibility'], 'SOURCE_INVALID');
  check(['creator-verified-source@1', 'creator-mock-source@1'].includes(input.contract), 'SOURCE_INVALID', 'unsupported source contract');
  textValue(input.sourceId, 'sourceId');
  const document = jsonData(input.document, 'document');
  check(document !== null && typeof document === 'object', 'SOURCE_INVALID', 'document must be structured JSON');
  checkIdentity(input.payload, 'payload');
  const payload = identity(compact(document));
  check(input.payload.bytes === payload.bytes && input.payload.sha256 === payload.sha256, 'SOURCE_DRIFT', 'source payload identity differs from document');
  if (input.original !== null) checkIdentity(input.original, 'original');
  check(input.contract !== 'creator-verified-source@1' || input.original !== null, 'SOURCE_INVALID', 'verified source requires original identity');
  const original = input.original === null ? null : { bytes: input.original.bytes, sha256: input.original.sha256 };
  const archiveDigest = sha(compact({ original: original?.sha256 ?? null, payload: payload.sha256 }));
  check(input.sourceArchiveDigest === archiveDigest, 'SOURCE_DRIFT', 'source archive digest differs');
  const inventory = jsonData(input.inventory, 'inventory');
  const compatibility = capabilities(input.compatibility);
  for (const field of profile.fields) check(leafType(locate(document, field.pointer).value) === field.type, 'TYPE_MISMATCH', 'profile type differs from source leaf');
  return { contract: input.contract, sourceId: input.sourceId, document, payload, original,
    sourceArchiveDigest: archiveDigest, inventory, compatibility };
}
function selectionFor(profile, value) {
  check(Array.isArray(value) && value.every(item => typeof item === 'string') && new Set(value).size === value.length, 'SELECTION_INVALID', 'selection must contain unique field IDs');
  for (const id of value) check(profile.fields.some(field => field.fieldId === id), 'FIELD_NOT_ALLOWED', 'field is not registered');
  return [...value];
}
function changesFor(profile, document, selection, changes) {
  check(Array.isArray(changes), 'CHANGES_INVALID', 'changes must be an array');
  const seen = new Set();
  return changes.map(change => {
    exact(change, ['op', 'fieldId', 'value'], 'CHANGES_INVALID');
    check(change.op === 'set-value' && typeof change.fieldId === 'string', 'CHANGES_INVALID', 'invalid change operation');
    check(!seen.has(change.fieldId), 'CHANGES_INVALID', 'duplicate field change'); seen.add(change.fieldId);
    const field = profile.fields.find(item => item.fieldId === change.fieldId);
    check(field !== undefined, 'FIELD_NOT_ALLOWED', 'field is not registered');
    check(selection.includes(change.fieldId), 'SELECTION_INVALID', 'change is outside selected fields');
    check(field.consumer.status === 'verified', 'CONSUMER_UNVERIFIED', 'field consumer is not verified');
    const value = jsonData(change.value, 'change value');
    check(leafType(value) === field.type && (value === null || typeof value !== 'object'), 'TYPE_MISMATCH', 'change type differs from field declaration');
    check(leafType(locate(document, field.pointer).value) === field.type, 'TYPE_MISMATCH', 'parent field type differs');
    return { op: 'set-value', fieldId: change.fieldId, value };
  }).sort((a, b) => a.fieldId < b.fieldId ? -1 : a.fieldId > b.fieldId ? 1 : 0);
}
export function createDocumentDomain({ source, profile: inputProfile, idFactory, projectId, includeCurrentValues = false }) {
  const normalized = validateCreatorProfile(inputProfile);
  const profile = normalized.profile;
  const profileSha256 = normalized.sha256;
  check(projectId === undefined || (typeof projectId === 'string' && ID.test(projectId)), 'PROJECT_ID_INVALID', 'explicit projectId must be a UUID');
  const initialSource = source === undefined ? undefined : normalizeSource(copy(source), profile);
  const profileFile = { path: 'source/profile.json', ...identity(normalized.bytes) };
  function sourceFiles(value) {
    const documentText = compact(value.document);
    const inventoryText = encode(value.inventory);
    const manifest = { contract: 'creator-source-manifest@1', sourceId: value.sourceId, sourceContract: value.contract,
      original: value.original, payload: value.payload, sourceArchiveDigest: value.sourceArchiveDigest,
      document: { path: 'source/document.json', ...identity(documentText) },
      inventory: { path: 'source/inventory.json', ...identity(inventoryText) }, profile: profileFile,
      compatibility: value.compatibility };
    return { manifest, rows: [
      { path: 'source/document.json', data: documentText }, { path: 'source/inventory.json', data: inventoryText },
      { path: 'source/profile.json', data: normalized.bytes }, { path: 'source/source-manifest.json', data: encode(manifest) },
    ] };
  }
  function verifySource(project, context) {
    check(project.profileSha256 === profileSha256, 'PROFILE_MISMATCH', 'project profile differs');
    const manifestBytes = context.read('source/source-manifest.json');
    check(sha(manifestBytes) === project.sourceManifestDigest, 'SOURCE_DRIFT', 'source manifest identity differs');
    const manifest = context.parse('source/source-manifest.json');
    exact(manifest, ['contract', 'sourceId', 'sourceContract', 'original', 'payload', 'sourceArchiveDigest', 'document', 'inventory', 'profile', 'compatibility'], 'SOURCE_INVALID');
    check(manifest.contract === 'creator-source-manifest@1', 'SOURCE_INVALID', 'invalid source manifest contract');
    for (const row of [manifest.document, manifest.inventory, manifest.profile]) {
      exact(row, ['path', 'bytes', 'sha256'], 'SOURCE_INVALID');
      check(same(context.identity(row.path), row), 'SOURCE_DRIFT', 'source artifact identity differs');
    }
    check(manifest.document.path === 'source/document.json' && manifest.inventory.path === 'source/inventory.json' && same(manifest.profile, profileFile), 'SOURCE_DRIFT', 'source artifact mapping differs');
    const loaded = normalizeSource({ contract: manifest.sourceContract, sourceId: manifest.sourceId,
      document: context.parse('source/document.json'), payload: manifest.payload, original: manifest.original,
      sourceArchiveDigest: manifest.sourceArchiveDigest, inventory: context.parse('source/inventory.json'), compatibility: manifest.compatibility }, profile);
    check(project.sourceId === loaded.sourceId && project.sourceArchiveDigest === loaded.sourceArchiveDigest, 'SOURCE_DRIFT', 'project source identity differs');
    check(same(sourceFiles(loaded).manifest, manifest), 'SOURCE_DRIFT', 'source manifest content differs');
    return loaded;
  }
  const binding = {
    validate(value) {
      exact(value, BINDING_KEYS, 'BINDING_INVALID');
      for (const key of BINDING_KEYS.slice(0, 4)) check(typeof value[key] === 'string' && ID.test(value[key]), 'BINDING_INVALID', `invalid ${key}`);
      check(Number.isSafeInteger(value.baseVersion) && value.baseVersion >= 0, 'BINDING_INVALID', 'invalid baseVersion');
      for (const key of BINDING_KEYS.slice(5)) check(typeof value[key] === 'string' && HASH.test(value[key]), 'BINDING_INVALID', `invalid ${key}`);
    },
    create(base, changes) {
      const identityFields = Object.fromEntries(BINDING_KEYS.slice(0, 6).map(key => [key, base[key]]));
      const body = { ...identityFields, profileSha256: base.profileSha256 ?? profileSha256,
        sourceArchiveDigest: base.sourceArchiveDigest, changesDigest: sha(compact(changes)) };
      return { ...body, digest: sha(encode(body)) };
    },
    equal: (a, b) => BINDING_KEYS.every(key => a[key] === b[key]),
  };
  function view(state, bound, changes, selection) {
    return { binding: copy(bound), changes: copy(changes), targetSelection: [...selection],
      changed: changes.some(change => {
        const field = profile.fields.find(item => item.fieldId === change.fieldId);
        return !same(locate(state.document, field.pointer).value, change.value);
      }),
      differences: changes.flatMap(change => {
        const field = profile.fields.find(item => item.fieldId === change.fieldId);
        const before = locate(state.document, field.pointer).value;
        return same(before, change.value) ? [] : [{ fieldId: change.fieldId, before: copy(before), after: copy(change.value) }];
      }), applied: false, runtimeVerified: false };
  }
  function candidateData(state, proposal, attempt) {
    const document = copy(state.document);
    for (const change of proposal.changes) {
      const field = profile.fields.find(item => item.fieldId === change.fieldId);
      const target = locate(document, field.pointer); target.parent[target.key] = copy(change.value);
    }
    const documentText = compact(document);
    const changesText = compact(proposal.changes);
    const request = state.explicit.find(item => item.requestId === proposal.binding.requestId);
    const preview = { contract: 'creator-document-preview@1', binding: proposal.binding, authorInput: request.text,
      mode: request.mode, targetSelection: request.targetSelection, differences: proposal.differences,
      sourceArchiveDigest: state.sourceArchiveDigest, sourceManifestDigest: state.sourceManifestDigest,
      profileSha256, parent: state.candidate, candidate: identity(documentText), unsupported: state.compatibility.unsupported,
      applied: false, runtimeVerified: false };
    const rows = [
      { path: `${attempt}/candidate/document.json`, data: documentText },
      { path: `${attempt}/candidate/author-changes.json`, data: changesText },
      { path: `${attempt}/preview/preview.json`, data: encode(preview) },
    ];
    const files = rows.map(row => ({ path: row.path, ...identity(row.data) }));
    const manifest = { contract: 'creator-document-candidate@1', sourceArchiveDigest: state.sourceArchiveDigest,
      sourceManifestDigest: state.sourceManifestDigest, profileSha256, binding: proposal.binding,
      parent: state.candidate, authorChangesDigest: sha(changesText), files };
    const manifestText = encode(manifest);
    rows.push({ path: `${attempt}/candidate/candidate-manifest.json`, data: manifestText });
    files.push({ path: `${attempt}/candidate/candidate-manifest.json`, ...identity(manifestText) });
    return { document, rows, files, candidate: { dir: `${attempt}/candidate`, ...identity(documentText) } };
  }
  function pending(state, bound) {
    binding.validate(bound);
    const suggestion = state.suggestions.at(-1);
    check(suggestion?.status === 'pending' && binding.equal(suggestion.binding, bound), 'PROPOSAL_STALE', 'proposal binding is not current');
    check(bound.projectId === state.projectId && bound.baseVersion === state.version && bound.baseCandidateSha256 === state.candidate.sha256, 'BASE_STALE', 'proposal base is stale');
    return suggestion;
  }
  function parseRequest(input, state) {
    check(input && typeof input === 'object' && !Array.isArray(input), 'REQUEST_INVALID', 'request must be an object');
    exact(input, Object.hasOwn(input, 'changes') ? ['mode', 'authorInput', 'targetSelection', 'changes'] : ['mode', 'authorInput', 'targetSelection'], 'REQUEST_INVALID');
    check(['preserve', 'author', 'model'].includes(input.mode), 'REQUEST_INVALID', 'invalid proposal mode');
    textValue(input.authorInput, 'authorInput');
    const targetSelection = selectionFor(profile, input.targetSelection);
    if (input.mode === 'preserve') check(targetSelection.length === 0 && (!Object.hasOwn(input, 'changes') || same(input.changes, [])), 'REQUEST_INVALID', 'preserve requires empty selection and changes');
    if (input.mode === 'author') check(Object.hasOwn(input, 'changes'), 'REQUEST_INVALID', 'author mode requires changes');
    if (input.mode === 'model') check(!Object.hasOwn(input, 'changes'), 'REQUEST_INVALID', 'model mode cannot provide changes');
    const changes = input.mode === 'model' ? undefined : changesFor(profile, state.document, targetSelection, input.changes ?? []);
    return { mode: input.mode, authorInput: input.authorInput, targetSelection, ...(changes === undefined ? {} : { changes }) };
  }
  const domain = {
    descriptor: {
      recordContract: 'creator-document-record@1', encode,
      createHeader() {
        check(initialSource !== undefined, 'SOURCE_REQUIRED', 'create requires a verified source input');
        const files = sourceFiles(initialSource);
        return { contract: 'creator-document-project@1', projectId: projectId ?? idFactory(), sourceId: initialSource.sourceId,
          sourceArchiveDigest: initialSource.sourceArchiveDigest, sourceManifestDigest: sha(encode(files.manifest)), profileSha256 };
      },
      validateHeader(project) {
        exact(project, ['contract', 'projectId', 'sourceId', 'sourceArchiveDigest', 'sourceManifestDigest', 'profileSha256'], 'PROJECT_INVALID');
        check(project.contract === 'creator-document-project@1' && ID.test(project.projectId), 'PROJECT_INVALID', 'invalid project identity');
        for (const key of ['sourceArchiveDigest', 'sourceManifestDigest', 'profileSha256']) check(HASH.test(project[key]), 'PROJECT_INVALID', `invalid ${key}`);
      },
      initialFiles: () => sourceFiles(initialSource).rows,
    },
    initialize({ project, projectBytes, context }) {
      const loaded = verifySource(project, context);
      return { projectId: project.projectId, sequence: 0, headSha256: sha(projectBytes), version: 0,
        sourceId: loaded.sourceId, sourceArchiveDigest: loaded.sourceArchiveDigest,
        sourceManifestDigest: project.sourceManifestDigest, profileSha256,
        candidate: { dir: null, ...loaded.payload }, document: loaded.document, compatibility: loaded.compatibility,
        explicit: [], suggestions: [], rejected: [], confirmed: [] };
    },
    reduceEvent({ state: previous, event, context }) {
      const state = copy(previous);
      check(event && typeof event === 'object', 'EVENT_INVALID', 'event must be an object');
      if (event.kind === 'requested') {
        exact(event, ['kind', 'requestId', 'sessionId', 'authorInput', 'mode', 'targetSelection'], 'EVENT_INVALID');
        check(ID.test(event.requestId) && ID.test(event.sessionId), 'EVENT_INVALID', 'invalid request identity');
        textValue(event.authorInput, 'authorInput');
        check(['preserve', 'author', 'model'].includes(event.mode), 'EVENT_INVALID', 'invalid request mode');
        const selection = selectionFor(profile, event.targetSelection);
        check(event.mode !== 'preserve' || selection.length === 0, 'EVENT_INVALID', 'preserve selection must be empty');
        check(!state.explicit.some(item => item.requestId === event.requestId), 'REQUEST_DUPLICATE', 'request identity already exists');
        for (const suggestion of state.suggestions) if (suggestion.status === 'pending') suggestion.status = 'superseded';
        state.explicit.push({ requestId: event.requestId, sessionId: event.sessionId, text: event.authorInput, mode: event.mode, targetSelection: selection });
      } else if (event.kind === 'proposed') {
        exact(event, ['kind', 'binding', 'changes', 'origin', 'phase'], 'EVENT_INVALID');
        binding.validate(event.binding);
        const request = state.explicit.at(-1);
        const bound = event.binding;
        check(request?.requestId === bound.requestId && request.sessionId === bound.sessionId && bound.projectId === state.projectId && bound.baseVersion === state.version && bound.baseCandidateSha256 === state.candidate.sha256, 'BASE_STALE', 'proposal does not bind to current request and candidate');
        const changes = changesFor(profile, state.document, request.targetSelection, event.changes);
        check(request.mode !== 'preserve' || changes.length === 0, 'EVENT_INVALID', 'preserve changes must be empty');
        check(bound.profileSha256 === profileSha256 && bound.sourceArchiveDigest === state.sourceArchiveDigest && binding.equal(binding.create(bound, changes), bound), 'DIGEST_MISMATCH', 'proposal digest does not bind source, profile and changes');
        if (event.phase === 'initial') {
          check(!state.suggestions.some(item => item.binding.requestId === request.requestId), 'PROPOSAL_DUPLICATE', 'initial proposal already exists');
          check(event.origin === (request.mode === 'model' ? 'model' : 'author'), 'EVENT_INVALID', 'invalid initial origin');
        } else {
          check(event.phase === 'revision' && event.origin === 'author', 'EVENT_INVALID', 'invalid proposal phase');
          const current = state.suggestions.at(-1);
          check(current?.status === 'pending' && current.binding.proposalId === bound.proposalId && current.binding.requestId === bound.requestId, 'PROPOSAL_STALE', 'author revision has no current proposal');
          current.status = 'revised';
        }
        state.suggestions.push({ binding: copy(bound), changes, origin: event.origin, phase: event.phase, status: 'pending' });
      } else if (event.kind === 'rejected') {
        exact(event, ['kind', 'binding', 'reason'], 'EVENT_INVALID'); textValue(event.reason, 'reason');
        const suggestion = pending(state, event.binding); suggestion.status = 'rejected';
        state.rejected.push({ binding: copy(event.binding), changes: copy(suggestion.changes), reason: event.reason });
      } else if (event.kind === 'confirmed') {
        exact(event, ['kind', 'binding', 'candidate', 'files'], 'EVENT_INVALID');
        const suggestion = pending(state, event.binding);
        exact(event.candidate, ['dir', 'bytes', 'sha256'], 'CANDIDATE_MISMATCH');
        check(/^attempts\/[0-9a-f-]{36}\/candidate$/.test(event.candidate.dir) && ID.test(event.candidate.dir.split('/')[1]), 'PATH_INVALID', 'invalid candidate path');
        const request = state.explicit.find(item => item.requestId === event.binding.requestId);
        const proposal = view(state, event.binding, suggestion.changes, request.targetSelection);
        const attempt = event.candidate.dir.slice(0, -'/candidate'.length);
        const expected = candidateData(state, proposal, attempt);
        check(same(event.files, expected.files), 'ARTIFACT_MISMATCH', 'saved artifact identities differ');
        check(same(context.list(attempt).sort(), ['candidate', 'preview']) &&
          same(context.list(`${attempt}/candidate`).sort(), ['author-changes.json', 'candidate-manifest.json', 'document.json']) &&
          same(context.list(`${attempt}/preview`).sort(), ['preview.json']), 'ARTIFACT_MISMATCH', 'candidate has undeclared or missing artifacts');
        for (const row of expected.rows) check(context.read(row.path).equals(Buffer.from(row.data)), 'ARTIFACT_MISMATCH', 'saved artifact bytes differ');
        check(same(event.candidate, expected.candidate), 'CANDIDATE_MISMATCH', 'candidate differs from permitted changes');
        state.document = expected.document; state.candidate = copy(event.candidate); state.version += 1;
        suggestion.status = 'confirmed';
        state.confirmed.push({ binding: copy(event.binding), changes: copy(suggestion.changes), authorInput: request.text,
          version: state.version, candidate: copy(event.candidate), files: copy(event.files) });
      } else fail('EVENT_INVALID', 'unknown project event');
      return state;
    },
    visible(state) {
      return copy({ projectId: state.projectId, sourceId: state.sourceId, profileId: profile.profileId,
        profileSha256, sourceArchiveDigest: state.sourceArchiveDigest, sourceManifestDigest: state.sourceManifestDigest,
        checkpoint: checkpoint(state), version: state.version, candidate: { bytes: state.candidate.bytes, sha256: state.candidate.sha256 },
        registry: includeCurrentValues ? profile.fields.map(field => field.consumer.status === 'verified'
          ? { ...field, currentValue: locate(state.document, field.pointer).value } : field) : profile.fields,
        compatibility: state.compatibility,
        authorRecords: {
          explicit: state.explicit,
          suggestions: state.suggestions.map(item => ({ ...item, status: item.status === 'pending' ? 'inactive' : item.status })),
          rejected: state.rejected,
          confirmed: state.confirmed.map(item => ({ binding: item.binding, changes: item.changes, authorInput: item.authorInput,
            version: item.version, candidate: { bytes: item.candidate.bytes, sha256: item.candidate.sha256 } })),
        }, applied: false, runtimeVerified: false });
    },
    publicCommit: item => copy({ binding: item.binding, changes: item.changes, authorInput: item.authorInput,
      version: item.version, candidate: { bytes: item.candidate.bytes, sha256: item.candidate.sha256 } }),
    binding,
    parseRequest,
    requiresCall: request => request.mode === 'model',
    requestedEvent: (request, requestId, sessionId) => ({ kind: 'requested', requestId, sessionId, authorInput: request.authorInput, mode: request.mode, targetSelection: request.targetSelection }),
    messages(state, request) {
      return [
        { role: 'system', content: 'Return only JSON {"changes":[{"op":"set-value","fieldId":"declared ID","value":"typed value"}]}. You can suggest changes only; you cannot save or execute code.' },
        { role: 'user', content: compact({ task: request.authorInput, fields: request.targetSelection.map(id => {
          const field = profile.fields.find(item => item.fieldId === id);
          return { ...field, value: locate(state.document, field.pointer).value };
        }), authorRecords: { explicit: state.explicit.map(item => ({ text: item.text })), rejected: state.rejected.map(item => ({ changes: item.changes, reason: item.reason })), confirmed: state.confirmed.map(item => ({ changes: item.changes, authorInput: item.authorInput })) } }) },
      ];
    },
    agentId: 'creator-document',
    parseProposal(raw, state, request) {
      try {
        check(typeof raw === 'string', 'PROPOSAL_INVALID', 'call must return JSON text');
        let value;
        try { value = JSON.parse(raw); } catch (cause) { fail('PROPOSAL_JSON_INVALID', 'model reply is not valid JSON', { cause }); }
        exact(value, ['changes'], 'PROPOSAL_INVALID');
        return changesFor(profile, state.document, request.targetSelection, value.changes);
      } catch (error) { error.rawReply = raw; throw error; }
    },
    initialValue: request => request.changes,
    makeProposalView(state, bound, changes) {
      const request = state.explicit.find(item => item.requestId === bound.requestId);
      return view(state, bound, changes, request.targetSelection);
    },
    resumePending({ state, sessionId, expectedProposal }) {
      check(state.version === 0 && expectedProposal?.binding?.sessionId === sessionId,
        'RESUME_INVALID', 'only the cleanly closed unconfirmed proposal can resume');
      const suggestion = pending(state, expectedProposal.binding);
      const request = state.explicit.at(-1);
      check(request?.requestId === suggestion.binding.requestId && request.sessionId === sessionId && request.mode === 'model',
        'RESUME_INVALID', 'resume must retain the original model request');
      const proposal = domain.makeProposalView(state, suggestion.binding, suggestion.changes);
      check(same(proposal, expectedProposal), 'RESUME_INVALID', 'resume snapshot differs from the current typed proposal');
      return proposal;
    },
    proposedEvent: (bound, changes, origin, phase) => ({ kind: 'proposed', binding: bound, changes, origin, phase }),
    reviseValue(state, proposal, changes) { return changesFor(profile, state.document, proposal.targetSelection, changes); },
    sameValue: (proposal, changes) => same(proposal.changes, changes),
    async prepareCandidate({ state, proposal, attempt, setStage }) {
      setStage('candidate');
      attempt.mkdir('candidate'); attempt.mkdir('preview');
      const prepared = candidateData(state, proposal, attempt.relative);
      for (const row of prepared.rows) attempt.write(row.path.slice(attempt.relative.length + 1), row.data);
    },
    captureCandidate({ state, proposal, attempt }) {
      const prepared = candidateData(state, proposal, attempt.relative);
      const files = prepared.rows.map(row => attempt.identity(row.path.slice(attempt.relative.length + 1)));
      return { candidate: prepared.candidate, files };
    },
    confirmedEvent: (bound, result) => ({ kind: 'confirmed', binding: bound, candidate: result.candidate, files: result.files }),
    recover({ result, proposal: current, state, sessionId }) {
      const event = result.event;
      if (result.status === 'committed' && event.kind === 'proposed') {
        check(event.binding.sessionId === sessionId, 'SESSION_MISMATCH', 'reconciled proposal belongs to another session');
        return { proposal: domain.makeProposalView(state, event.binding, event.changes), activeRequest: event.binding.requestId };
      }
      if (result.status === 'committed' || event.kind === 'requested' || (event.kind === 'proposed' && event.phase === 'initial')) return { proposal: null, activeRequest: null };
      return { proposal: current, activeRequest: current?.binding.requestId ?? null };
    },
    baseFields: state => ({ profileSha256, sourceArchiveDigest: state.sourceArchiveDigest }),
    publicUncertainty: value => value ? { sequence: value.sequence } : null,
    failureDetails: error => ({ unknown: ['COMMIT_UNKNOWN', 'RECOVERY_UNRESOLVED', 'RECOVERY_CONFLICT'].includes(error?.code) || error?.commitStatus === 'unknown',
      ...(error?.commitStatus ? { commitStatus: error.commitStatus } : {}) }),
    publicFailure(value) {
      if (value === null) return null;
      const known = new Set(['COMMIT_UNKNOWN', 'SAVE_FAILED', 'RECOVERY_UNRESOLVED', 'RECOVERY_CONFLICT', 'SESSION_CLOSED',
        'PROPOSAL_INVALID', 'PROPOSAL_JSON_INVALID', 'FIELD_NOT_ALLOWED', 'CONSUMER_UNVERIFIED', 'TYPE_MISMATCH', 'SELECTION_INVALID',
        'CHANGES_INVALID', 'BINDING_INVALID', 'PROPOSAL_STALE', 'BASE_STALE', 'OWNER_MISMATCH', 'CHECKPOINT_STALE']);
      return { code: known.has(value.code) ? value.code : 'UNKNOWN_ERROR', stage: value.stage, unknown: value.unknown === true,
        recoverability: value.unknown ? 'reconcile_required' : 'refresh_state',
        ...(value.commitStatus ? { commitStatus: value.commitStatus } : {}) };
    },
    extraState: () => ({}),
  };
  return domain;
}
