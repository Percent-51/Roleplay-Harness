import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { check, exact, copy, encode, sha, checkpoint, equalCheckpoint, ID, HASH, createProjectStoreCore } from '../../scripts/creator-project-store.mjs';
import { createSessionCore } from '../../scripts/creator-project-session.mjs';
import { exportConfirmedStoreSnapshot } from '../../scripts/creator-project-export.mjs';
import { createEditorEngine, editorJson } from './editor-engine.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = bytes => ({ bytes: Buffer.byteLength(bytes), sha256: sha(bytes) });
const documentBytes = document => JSON.stringify(document);
const bindingKeys = ['projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion', 'baseCandidateSha256',
  'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest'];

function normalizedSource(input) {
  const value = editorJson(input);
  check(typeof value.sourceId === 'string' && value.sourceId.trim() !== '', 'EDITOR_SOURCE', 'source ID required');
  const payload = identity(documentBytes(value.document));
  if (!Object.hasOwn(value, 'contract')) {
    exact(value, ['sourceId', 'document'], 'EDITOR_SOURCE');
    // Explicit new/native project input, not an imported verified-source migration.
    return { contract: 'creator-mock-source@1', ...value, payload, original: null,
      sourceArchiveDigest: sha(JSON.stringify({ original: null, payload: payload.sha256 })),
      inventory: { origin: 'native-editor-input' }, compatibility: { supported: ['rpw-editor@1'], unsupported: [] } };
  }
  exact(value, ['contract', 'sourceId', 'document', 'payload', 'original', 'sourceArchiveDigest', 'inventory', 'compatibility'], 'EDITOR_SOURCE');
  check(['creator-verified-source@1', 'creator-mock-source@1'].includes(value.contract), 'EDITOR_SOURCE', 'supported source contract required');
  exact(value.payload, ['bytes', 'sha256'], 'EDITOR_SOURCE');
  check(value.payload.bytes === payload.bytes && value.payload.sha256 === payload.sha256, 'SOURCE_DRIFT', 'source payload identity differs');
  if (value.original !== null) {
    exact(value.original, ['bytes', 'sha256'], 'EDITOR_SOURCE');
    check(Number.isSafeInteger(value.original.bytes) && value.original.bytes >= 0 && HASH.test(value.original.sha256), 'EDITOR_SOURCE', 'original identity invalid');
  }
  check(value.contract !== 'creator-verified-source@1' || value.original !== null, 'EDITOR_SOURCE', 'verified source requires original identity');
  check(value.sourceArchiveDigest === sha(JSON.stringify({ original: value.original?.sha256 ?? null, payload: payload.sha256 })),
    'SOURCE_DRIFT', 'source archive identity differs');
  exact(value.compatibility, ['supported', 'unsupported'], 'EDITOR_SOURCE');
  check([value.compatibility.supported, value.compatibility.unsupported].every(rows => Array.isArray(rows) && rows.every(v => typeof v === 'string')),
    'EDITOR_SOURCE', 'source compatibility must be explicit');
  return value;
}

export function createEditorDomain({ engine, source, idFactory = randomUUID, projectId }) {
  const profileSha256 = sha(encode(engine.descriptor));
  const initial = source === undefined ? undefined : normalizedSource(source);
  if (initial) {
    engine.validateDocument(initial.document);
  }
  const sourceFiles = value => {
    const bytes = documentBytes(value.document);
    const descriptorBytes = encode(engine.descriptor);
    const manifest = { contract: 'rpw-editor-source@1', source: Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'document')),
      original: copy(value.original),
      document: { path: 'source/document.json', ...identity(bytes) },
      descriptor: { path: 'source/editor.json', ...identity(descriptorBytes) } };
    return { manifest, rows: [{ path: 'source/document.json', data: bytes },
      { path: 'source/editor.json', data: descriptorBytes }, { path: 'source/source-manifest.json', data: encode(manifest) }] };
  };
  const binding = {
    validate(bound) {
      exact(bound, bindingKeys, 'BINDING_INVALID');
      for (const key of bindingKeys.slice(0, 4)) check(ID.test(bound[key]), 'BINDING_INVALID', 'invalid ' + key);
      check(Number.isSafeInteger(bound.baseVersion) && bound.baseVersion >= 0, 'BINDING_INVALID', 'invalid baseVersion');
      for (const key of bindingKeys.slice(5)) check(HASH.test(bound[key]), 'BINDING_INVALID', 'invalid ' + key);
    },
    create(base, operations) {
      const body = { ...Object.fromEntries(bindingKeys.slice(0, 6).map(key => [key, base[key]])),
        profileSha256: base.profileSha256 ?? profileSha256, sourceArchiveDigest: base.sourceArchiveDigest,
        changesDigest: sha(encode(operations)) };
      return { ...body, digest: sha(encode(body)) };
    },
    equal: (a, b) => bindingKeys.every(key => a?.[key] === b?.[key])
  };
  const parsedOperations = (document, operations) => engine.apply(document, operations).operations;
  function proposalView(state, bound, operations) {
    const result = engine.apply(state.document, operations);
    return { binding: copy(bound), operations: result.operations, changes: result.operations,
      differences: result.differences, changed: !same(result.document, state.document),
      applied: false, runtimeVerified: false };
  }
  function candidateData(state, proposal, attempt) {
    const result = engine.apply(state.document, proposal.operations);
    const bytes = documentBytes(result.document);
    const rows = [{ path: attempt + '/candidate/document.json', data: bytes },
      { path: attempt + '/candidate/operations.json', data: encode(result.operations) },
      { path: attempt + '/preview/differences.json', data: encode(result.differences) }];
    return { document: result.document, rows, files: rows.map(row => ({ path: row.path, ...identity(row.data) })),
      candidate: { dir: attempt + '/candidate', ...identity(bytes) } };
  }
  function currentSuggestion(state, bound) {
    binding.validate(bound);
    const current = state.suggestions.at(-1);
    check(current?.status === 'pending' && binding.equal(current.binding, bound), 'PROPOSAL_STALE', 'proposal is not pending');
    check(bound.projectId === state.projectId && bound.baseVersion === state.version && bound.baseCandidateSha256 === state.candidate.sha256,
      'BASE_STALE', 'proposal candidate is stale');
    return current;
  }
  const domain = {
    descriptor: {
      recordContract: 'rpw-editor-record@1', encode,
      createHeader() {
        check(initial !== undefined, 'EDITOR_SOURCE', 'source required');
        const files = sourceFiles(initial);
        const id = projectId ?? idFactory(); check(ID.test(id), 'PROJECT_ID_INVALID', 'UUID project ID required');
        return { contract: 'rpw-editor-project@1', projectId: id, sourceId: initial.sourceId,
          sourceArchiveDigest: initial.sourceArchiveDigest, sourceManifestDigest: sha(encode(files.manifest)), profileSha256 };
      },
      validateHeader(header) {
        exact(header, ['contract', 'projectId', 'sourceId', 'sourceArchiveDigest', 'sourceManifestDigest', 'profileSha256'], 'PROJECT_INVALID');
        check(header.contract === 'rpw-editor-project@1' && ID.test(header.projectId), 'PROJECT_INVALID', 'editor project required');
        check(header.profileSha256 === profileSha256 && HASH.test(header.sourceManifestDigest) && HASH.test(header.sourceArchiveDigest), 'EDITOR_IDENTITY', 'editor descriptor differs');
      },
      initialFiles: () => sourceFiles(initial).rows
    },
    initialize({ project, projectBytes, context }) {
      const manifestBytes = context.read('source/source-manifest.json');
      check(sha(manifestBytes) === project.sourceManifestDigest, 'SOURCE_DRIFT', 'source manifest changed');
      const manifest = context.parse('source/source-manifest.json');
      const document = context.parse('source/document.json');
      const loaded = normalizedSource({ ...manifest.source, document });
      check(loaded.sourceId === project.sourceId && loaded.sourceArchiveDigest === project.sourceArchiveDigest, 'SOURCE_DRIFT', 'source archive differs');
      const expected = sourceFiles(loaded);
      check(same(manifest, expected.manifest), 'SOURCE_DRIFT', 'source identity changed');
      for (const row of expected.rows) check(context.read(row.path).equals(Buffer.from(row.data)), 'SOURCE_DRIFT', 'source bytes changed');
      engine.validateDocument(document);
      return { projectId: project.projectId, sequence: 0, headSha256: sha(projectBytes), version: 0,
        sourceId: project.sourceId, sourceManifestDigest: project.sourceManifestDigest,
        sourceArchiveDigest: project.sourceArchiveDigest, profileSha256,
        document, candidate: { dir: null, ...identity(documentBytes(document)) },
        compatibility: copy(loaded.compatibility),
        explicit: [], suggestions: [], rejected: [], confirmed: [] };
    },
    reduceEvent({ state: previous, event, context }) {
      const state = copy(previous);
      if (event.kind === 'requested') {
        exact(event, ['kind', 'requestId', 'sessionId', 'authorInput', 'mode', 'checkpoint', 'editorIdentity'], 'EVENT_INVALID');
        check(ID.test(event.requestId) && ID.test(event.sessionId), 'EVENT_INVALID', 'invalid request identity');
        check(typeof event.authorInput === 'string' && event.authorInput.trim() !== '' && ['author', 'model'].includes(event.mode), 'EVENT_INVALID', 'invalid request');
        check(equalCheckpoint(event.checkpoint, checkpoint(state)), 'CHECKPOINT_STALE', 'queued request checkpoint is stale');
        check(isDeepStrictEqual(event.editorIdentity, engine.editorIdentity), 'EDITOR_IDENTITY', 'queued editor identity differs');
        check(!state.explicit.some(row => row.requestId === event.requestId), 'REQUEST_DUPLICATE', 'request already exists');
        for (const suggestion of state.suggestions) if (suggestion.status === 'pending') suggestion.status = 'superseded';
        state.explicit.push({ requestId: event.requestId, sessionId: event.sessionId, text: event.authorInput, mode: event.mode });
      } else if (event.kind === 'proposed') {
        exact(event, ['kind', 'binding', 'operations', 'origin', 'phase'], 'EVENT_INVALID');
        binding.validate(event.binding);
        const request = state.explicit.at(-1); const bound = event.binding;
        check(request?.requestId === bound.requestId && request.sessionId === bound.sessionId && bound.projectId === state.projectId &&
          bound.baseVersion === state.version && bound.baseCandidateSha256 === state.candidate.sha256, 'BASE_STALE', 'request/base differs');
        const operations = parsedOperations(state.document, event.operations);
        check(bound.profileSha256 === profileSha256 && bound.sourceArchiveDigest === state.sourceArchiveDigest &&
          binding.equal(binding.create(bound, operations), bound), 'DIGEST_MISMATCH', 'operation or editor identity differs');
        if (event.phase === 'initial') {
          check(!state.suggestions.some(row => row.binding.requestId === bound.requestId), 'PROPOSAL_DUPLICATE', 'initial proposal exists');
          check(event.origin === request.mode, 'EVENT_INVALID', 'initial origin differs');
        } else {
          const suggestion = currentSuggestion(state, state.suggestions.at(-1)?.binding);
          check(event.phase === 'revision' && event.origin === 'author' && suggestion.binding.proposalId === bound.proposalId, 'EVENT_INVALID', 'invalid revision');
          suggestion.status = 'revised';
        }
        state.suggestions.push({ binding: copy(bound), operations, origin: event.origin, phase: event.phase, status: 'pending' });
      } else if (event.kind === 'rejected') {
        exact(event, ['kind', 'binding', 'reason'], 'EVENT_INVALID');
        check(typeof event.reason === 'string' && event.reason.trim() !== '', 'EVENT_INVALID', 'reason required');
        const suggestion = currentSuggestion(state, event.binding); suggestion.status = 'rejected';
        state.rejected.push({ binding: copy(event.binding), operations: copy(suggestion.operations), reason: event.reason });
      } else if (event.kind === 'confirmed') {
        exact(event, ['kind', 'binding', 'candidate', 'files'], 'EVENT_INVALID');
        const suggestion = currentSuggestion(state, event.binding);
        exact(event.candidate, ['dir', 'bytes', 'sha256'], 'CANDIDATE_MISMATCH');
        check(typeof event.candidate.dir === 'string' && /^attempts\/[0-9a-f-]{36}\/candidate$/.test(event.candidate.dir) &&
          ID.test(event.candidate.dir.split('/')[1]), 'PATH_INVALID', 'candidate path invalid');
        const attempt = event.candidate.dir.slice(0, -'/candidate'.length);
        const expected = candidateData(state, proposalView(state, event.binding, suggestion.operations), attempt);
        check(same(event.candidate, expected.candidate) && same(event.files, expected.files), 'CANDIDATE_MISMATCH', 'candidate differs from operations');
        check(same(context.list(attempt).sort(), ['candidate', 'preview']) &&
          same(context.list(attempt + '/candidate').sort(), ['document.json', 'operations.json']) &&
          same(context.list(attempt + '/preview'), ['differences.json']), 'ARTIFACT_MISMATCH', 'unexpected candidate artifacts');
        for (const row of expected.rows) check(context.read(row.path).equals(Buffer.from(row.data)), 'ARTIFACT_MISMATCH', 'candidate bytes differ');
        state.document = expected.document; state.candidate = copy(event.candidate); state.version++;
        suggestion.status = 'confirmed';
        state.confirmed.push({ binding: copy(event.binding), changes: copy(suggestion.operations),
          authorInput: state.explicit.at(-1).text, version: state.version, candidate: copy(event.candidate), files: copy(event.files) });
      } else check(false, 'EVENT_INVALID', 'unknown event kind');
      return state;
    },
    visible: state => copy({ projectId: state.projectId, sourceId: state.sourceId, profileId: engine.descriptor.descriptorId,
      profileSha256, sourceArchiveDigest: state.sourceArchiveDigest, sourceManifestDigest: state.sourceManifestDigest,
      checkpoint: checkpoint(state), version: state.version, candidate: state.candidate, compatibility: state.compatibility,
      editorIdentity: engine.editorIdentity, authorRecords: { explicit: state.explicit, suggestions: state.suggestions.map(row => ({ ...row, status: row.status === 'pending' ? 'inactive' : row.status })),
        rejected: state.rejected, confirmed: state.confirmed }, applied: false, runtimeVerified: false }),
    binding,
    parseRequest(input, state) {
      const request = editorJson(input);
      exact(request, ['mode', 'authorInput', 'checkpoint', 'editorIdentity', ...(request.mode === 'author' ? ['operations'] : [])], 'EDITOR_REQUEST');
      check(['author', 'model'].includes(request.mode) && typeof request.authorInput === 'string' && request.authorInput.trim() !== '', 'EDITOR_REQUEST', 'invalid request');
      check(equalCheckpoint(request.checkpoint, checkpoint(state)), 'CHECKPOINT_STALE', 'request checkpoint is stale');
      check(isDeepStrictEqual(request.editorIdentity, engine.editorIdentity), 'EDITOR_IDENTITY', 'editor identity differs');
      if (request.mode === 'author') request.operations = parsedOperations(state.document, request.operations);
      return request;
    },
    captureRequest: editorJson, captureRevision: editorJson,
    requiresCall: request => request.mode === 'model', agentId: 'rpw-editor',
    requestedEvent: (request, requestId, sessionId) => ({ kind: 'requested', requestId, sessionId, authorInput: request.authorInput, mode: request.mode,
      checkpoint: request.checkpoint, editorIdentity: request.editorIdentity }),
    messages: (state, request) => [{ role: 'system', content: 'Return only JSON {"operations":[...]}. Propose only; author confirmation is required.' },
      { role: 'user', content: JSON.stringify({ authorInput: request.authorInput, descriptor: engine.descriptor, modules: engine.read(state.document) }) }],
    parseProposal(raw, state) {
      check(typeof raw === 'string', 'EDITOR_PROPOSAL', 'JSON text required');
      const value = JSON.parse(raw); exact(value, ['operations'], 'EDITOR_PROPOSAL');
      return parsedOperations(state.document, value.operations);
    },
    initialValue: request => request.operations,
    makeProposalView: proposalView,
    proposedEvent: (bound, operations, origin, phase) => ({ kind: 'proposed', binding: bound, operations, origin, phase }),
    reviseValue: (state, proposal, operations) => parsedOperations(state.document, operations),
    sameValue: (proposal, operations) => same(proposal.operations, operations),
    async prepareCandidate({ state, proposal, attempt, setStage }) {
      setStage('candidate'); attempt.mkdir('candidate'); attempt.mkdir('preview');
      for (const row of candidateData(state, proposal, attempt.relative).rows) attempt.write(row.path.slice(attempt.relative.length + 1), row.data);
    },
    captureCandidate({ state, proposal, attempt }) {
      const data = candidateData(state, proposal, attempt.relative);
      return { candidate: data.candidate, files: data.rows.map(row => attempt.identity(row.path.slice(attempt.relative.length + 1))) };
    },
    confirmedEvent: (bound, result) => ({ kind: 'confirmed', binding: bound, ...result }),
    recover({ result, proposal, state, sessionId }) {
      if (result.status === 'committed' && result.event.kind === 'proposed') {
        check(result.event.binding.sessionId === sessionId, 'SESSION_MISMATCH', 'recovered session differs');
        return { proposal: proposalView(state, result.event.binding, result.event.operations), activeRequest: result.event.binding.requestId };
      }
      if (result.status === 'committed' || result.event.kind === 'requested' ||
        (result.event.kind === 'proposed' && result.event.phase === 'initial')) return { proposal: null, activeRequest: null };
      return { proposal, activeRequest: proposal?.binding.requestId ?? null };
    },
    baseFields: state => ({ profileSha256, sourceArchiveDigest: state.sourceArchiveDigest }),
    publicUncertainty: value => value ? { sequence: value.sequence } : null,
    publicFailure: value => value ? { code: value.code, stage: value.stage } : null,
    extraState: () => ({})
  };
  return domain;
}

export function createEditorSession({ mode = 'create', dataRoot, io, source, descriptor, adapter, expected,
  projectId, call, idFactory = randomUUID, writeRecord } = {}) {
  check(typeof idFactory === 'function' && (call === undefined || typeof call === 'function'), 'DEPENDENCY_INVALID', 'invalid editor dependency');
  const engine = createEditorEngine({ descriptor, adapter });
  const domain = createEditorDomain({ engine, source, idFactory, projectId });
  const sessionId = idFactory(); check(ID.test(sessionId), 'SESSION_INVALID', 'UUID session required');
  const store = createProjectStoreCore({ dataRoot, mode, io, expected, sessionId, domain, writeRecord });
  const session = createSessionCore({ store, domain, sessionId, idFactory, call });
  const readable = () => {
    check(!['closing', 'closed', 'commit_unknown', 'saving'].includes(session.getState().status), 'PROJECT_BUSY', 'project not readable');
    store.assertCurrent(); return store.state();
  };
  return Object.freeze({ ...session,
    describeTemplateEditor: () => copy(engine.descriptor),
    readAuthorModules({ projectId, checkpoint: selected, editorIdentity }) {
      const state = readable();
      check(projectId === state.projectId, 'PROJECT_MISMATCH', 'project differs');
      check(equalCheckpoint(selected, checkpoint(state)), 'CHECKPOINT_STALE', 'read checkpoint differs');
      check(isDeepStrictEqual(editorIdentity, engine.editorIdentity), 'EDITOR_IDENTITY', 'editor identity differs');
      return { projectId, checkpoint: checkpoint(state), editorIdentity: copy(engine.editorIdentity), modules: engine.read(state.document) };
    },
    exportConfirmed({ expected }) {
      check(session.getState().status !== 'model_pending', 'PROJECT_BUSY', 'session is not ready for confirmed export');
      readable(); return exportConfirmedStoreSnapshot({ store, expected });
    }
  });
}
