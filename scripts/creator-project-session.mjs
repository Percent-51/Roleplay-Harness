import { randomUUID } from 'node:crypto';
import { CreatorSessionError, check, copy, createProjectStoreCore, ID, inspectProjectStoreCore, textValue } from './creator-project-store.mjs';
import { createDocumentDomain } from './creator-document-profile.mjs';
import { exportConfirmedStoreSnapshot } from './creator-project-export.mjs';

function freeze(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export function createSessionCore({ store, domain, sessionId, call, idFactory = randomUUID, initialProposal = null }) {
  const binding = Object.freeze({ ...domain.binding });
  const policy = Object.freeze({ ...domain, binding });
  let queue = Promise.resolve();
  let generation = 0;
  let activeRequest = initialProposal?.binding.requestId ?? null;
  let proposal = initialProposal;
  let pending = false;
  let saving = false;
  let closing = false;
  let closed = false;
  let closePromise = null;
  let lastFailure = null;
  function enqueue(operation) {
    const task = queue.then(operation);
    queue = task.catch(() => {});
    return task;
  }
  function writable() {
    check(!closing && !closed, 'SESSION_CLOSED', 'session is closing or closed');
    store.assertCurrent();
  }
  function remember(error, stage) {
    lastFailure = { stage, code: error?.code ?? null, message: error?.message ?? String(error), ...policy.failureDetails?.(error) };
  }
  function stillCurrent(token) { return !closing && !closed && token.generation === generation && token.requestId === activeRequest; }
  function requireProposal(value) {
    binding.validate(value);
    check(value.projectId === store.state().projectId, 'PROJECT_MISMATCH', 'binding belongs to another project');
    check(value.sessionId === sessionId, 'SESSION_MISMATCH', 'binding belongs to another session');
    check(proposal && binding.equal(proposal.binding, value), 'PROPOSAL_STALE', 'binding does not identify the current final proposal');
    const state = store.state();
    check(value.baseVersion === state.version && value.baseCandidateSha256 === state.candidate.sha256, 'BASE_STALE', 'binding no longer matches the saved candidate');
  }
  function getState() {
    const state = store.state();
    const value = policy.visible(state);
    if (proposal && !closing && !closed) {
      const active = value.authorRecords.suggestions.findLast(item => binding.equal(item.binding, proposal.binding));
      if (active) active.status = 'pending';
    }
    return { ...value, sessionId, status: closed ? 'closed' : closing ? 'closing' : store.uncertain() ? 'commit_unknown' : saving ? 'saving' : pending ? 'model_pending' : proposal ? 'proposal_ready' : 'idle',
      proposal: !closing && !closed ? copy(proposal) : null, lastFailure: policy.publicFailure ? policy.publicFailure(lastFailure) : copy(lastFailure),
      uncertainty: policy.publicUncertainty(store.uncertain()), ...policy.extraState(state) };
  }
  function bindInitial(state, requestId, value) {
    return binding.create({ projectId: state.projectId, sessionId, requestId, proposalId: idFactory(),
      baseVersion: state.version, baseCandidateSha256: state.candidate.sha256, ...policy.baseFields(state) }, value);
  }
  function finishProposal(token, value, origin) {
    const state = store.state();
    const bound = bindInitial(state, token.requestId, value);
    const next = policy.makeProposalView(state, bound, value);
    store.append(policy.proposedEvent(bound, value, origin, 'initial'));
    proposal = next;
    return copy(proposal);
  }
  return {
    getState,
    async propose(input) {
      const capturedInput = policy.captureRequest ? policy.captureRequest(input) : copy(input);
      const request = policy.parseRequest(capturedInput, store.state());
      if (policy.requiresCall(request)) check(typeof call === 'function', 'CALL_REQUIRED', 'an explicit call(agentId, messages) dependency is required');
      const token = await enqueue(() => {
        writable();
        const requestId = idFactory();
        try { store.append(policy.requestedEvent(request, requestId, sessionId)); }
        catch (error) { remember(error, 'request'); throw error; }
        generation += 1; activeRequest = null; proposal = null; pending = false; lastFailure = null;
        activeRequest = requestId;
        pending = policy.requiresCall(request);
        return { generation, requestId, request,
          messages: pending ? freeze(policy.messages(store.state(), request)) : null };
      });
      if (!policy.requiresCall(request)) return enqueue(() => {
        check(stillCurrent(token), 'STALE_RESPONSE', 'request was superseded before proposal creation');
        try { writable(); return finishProposal(token, policy.initialValue(request), 'author'); }
        catch (error) { remember(error, 'proposal'); throw error; }
      });
      check(stillCurrent(token), 'STALE_RESPONSE', 'request was superseded before model dispatch');
      let rawReply;
      try { rawReply = await call(policy.agentId, token.messages); }
      catch (error) {
        await enqueue(() => { if (stillCurrent(token)) { pending = false; remember(error, 'model'); } });
        throw error;
      }
      return enqueue(() => {
        check(stillCurrent(token), 'STALE_RESPONSE', 'late model reply cannot replace current state');
        try {
          writable();
          const value = policy.parseProposal(rawReply, store.state(), request);
          return finishProposal(token, value, 'model');
        } catch (error) { remember(error, 'proposal'); throw error; }
        finally { pending = false; }
      });
    },
    async revise(value, input) {
      const captured = copy(value);
      const capturedInput = policy.captureRevision ? policy.captureRevision(input) : copy(input);
      return enqueue(() => {
        writable(); requireProposal(captured);
        const state = store.state();
        const nextValue = policy.reviseValue(state, proposal, capturedInput);
        if (policy.sameValue(proposal, nextValue)) return copy(proposal);
        const nextBinding = binding.create(captured, nextValue);
        const next = policy.makeProposalView(state, nextBinding, nextValue);
        store.append(policy.proposedEvent(nextBinding, nextValue, 'author', 'revision'));
        proposal = next;
        return copy(proposal);
      });
    },
    async reject(value, reason) {
      const captured = copy(value); textValue(reason, 'reason');
      return enqueue(() => {
        writable(); requireProposal(captured);
        store.append({ kind: 'rejected', binding: captured, reason });
        proposal = null; generation += 1; activeRequest = null;
        return getState();
      });
    },
    async confirm(value) {
      const captured = copy(value);
      return enqueue(async () => {
        writable(); binding.validate(captured);
        check(captured.projectId === store.state().projectId, 'PROJECT_MISMATCH', 'binding belongs to another project');
        check(captured.sessionId === sessionId, 'SESSION_MISMATCH', 'binding belongs to another session');
        const previous = store.state().confirmed.find(item => binding.equal(item.binding, captured));
        if (previous) return { status: 'already_committed', commit: policy.publicCommit?.(previous) ?? previous, ...policy.visible(store.state()) };
        requireProposal(captured);
        saving = true;
        let stage = 'preflight'; let attemptPath = null;
        try {
          const attempt = store.createAttempt(idFactory());
          attemptPath = attempt.dir;
          const state = store.state();
          await policy.prepareCandidate({ state, proposal: copy(proposal), attempt, setStage: value => { stage = value; } });
          stage = 'postcheck'; store.assertCurrent();
          const result = policy.captureCandidate({ state, proposal: copy(proposal), attempt, context: store.context });
          stage = 'project_commit'; store.append(policy.confirmedEvent(captured, result));
          proposal = null; activeRequest = null; generation += 1; lastFailure = null;
          const commit = store.state().confirmed.at(-1);
          return { status: 'committed', commit: policy.publicCommit?.(commit) ?? commit, ...policy.visible(store.state()) };
        } catch (cause) {
          let residualFiles; let residualError;
          try { residualFiles = store.listResidual(attemptPath); } catch (error) { residualFiles = []; residualError = error; }
          const error = new CreatorSessionError('SAVE_FAILED', 'candidate save did not reach a known successful project commit', { cause, stage, attemptPath, residualFiles, ...(residualError ? { residualError } : {}), commitStatus: store.uncertain() ? 'unknown' : 'not_committed' });
          remember(error, stage); throw error;
        } finally { saving = false; }
      });
    },
    async reconcile() {
      return enqueue(() => {
        check(!closed && !closing, 'SESSION_CLOSED', 'session is closing or closed');
        try {
          const result = store.reconcile();
          if (result.status === 'no_uncertainty') return result;
          // No requested event reached the chain: the old request/proposal is still authoritative.
          // This also preserves an old model request still pending without replaying its call.
          if (result.status === 'not_committed' && result.event.kind === 'requested') {
            lastFailure = null;
            return result;
          }
          generation += 1; pending = false;
          const recovered = policy.recover({ result, proposal, state: store.state(), sessionId });
          proposal = recovered.proposal; activeRequest = recovered.activeRequest;
          lastFailure = null;
          return result;
        } catch (error) { remember(error, 'reconcile'); throw error; }
      });
    },
    close() {
      if (closed) return Promise.resolve(getState());
      if (closePromise) return closePromise;
      if (store.uncertain()) {
        const error = new CreatorSessionError('COMMIT_UNKNOWN', 'reconcile the uncertain record explicitly before closing');
        remember(error, 'close');
        return Promise.reject(error);
      }
      closing = true; pending = false; generation += 1; activeRequest = null;
      closePromise = enqueue(() => {
        check(!store.uncertain(), 'COMMIT_UNKNOWN', 'save became uncertain while closing; reconcile explicitly before closing');
        store.release(); closed = true; proposal = null;
        return getState();
      }).catch(error => { closePromise = null; if (error.code === 'COMMIT_UNKNOWN') closing = false; remember(error, 'close'); throw error; });
      return closePromise;
    },
  };
}
function documentSession(options, mode, resume = null) {
  const { dataRoot, source, expected, profile, io, call, idFactory = randomUUID, projectId, includeCurrentValues } = options;
  check(typeof idFactory === 'function' && (call === undefined || typeof call === 'function'), 'DEPENDENCY_INVALID', 'invalid document dependency');
  check(projectId === undefined || (typeof projectId === 'string' && ID.test(projectId)), 'PROJECT_ID_INVALID', 'projectId must be a UUID');
  const domain = createDocumentDomain({ source: mode === 'create' ? source : undefined, profile, idFactory, projectId, includeCurrentValues });
  const sessionId = resume?.sessionId ?? idFactory();
  check(typeof sessionId === 'string' && ID.test(sessionId), 'SESSION_INVALID', 'idFactory must produce a UUID sessionId');
  const store = createProjectStoreCore({ dataRoot, mode, expected: expected && copy(expected), sessionId, io, domain });
  let initialProposal = null;
  if (resume !== null) {
    try {
      check(mode === 'open' && typeof resume.consume === 'function', 'RESUME_INVALID', 'resume requires a trusted consume operation');
      store.assertCurrent();
      if (resume.proposal === null) {
        check(typeof resume.restoreEmpty === 'function', 'RESUME_INVALID', 'empty resume requires a trusted failed-draft witness');
        const visible = domain.visible(store.state());
        check(visible.version === 0 && visible.authorRecords.explicit.length === 0 && visible.authorRecords.suggestions.length === 0 &&
          resume.restoreEmpty({ projectId: visible.projectId, sessionId, checkpoint: copy(visible.checkpoint) }) === true,
          'RESUME_INVALID', 'empty resume cannot replace existing typed author work');
      } else initialProposal = domain.resumePending({ state: store.state(), sessionId, expectedProposal: resume.proposal });
      // Consume the close snapshot under the real owner, before returning any
      // writable state. Reopening never appends a synthetic author event.
      resume.consume();
      store.assertCurrent();
    } catch (error) {
      try { store.release(); }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'draft resume failed and owner release failed', { cause: error }); }
      throw error;
    }
  }
  const session = createSessionCore({ store, domain, sessionId, call, idFactory, initialProposal });
  return {
    ...session,
    exportConfirmed({ expected }) {
      const status = session.getState().status;
      check(status !== 'closed' && status !== 'closing', 'SESSION_CLOSED', 'session is closing or closed');
      check(status !== 'saving' && status !== 'commit_unknown' && status !== 'model_pending', 'PROJECT_BUSY', 'session is not ready for confirmed export');
      return exportConfirmedStoreSnapshot({ store, expected });
    }
  };
}
export function createCreatorProjectSession(options) { return documentSession(options, 'create'); }
export function openCreatorProjectSession(options) { return documentSession(options, 'open'); }
/** Host-only opt-in. The caller verifies and consumes its clean-close snapshot. */
export function resumeCreatorProjectSession(options, resume) { return documentSession(options, 'open', resume); }
export function inspectCreatorDocumentProject({ dataRoot, projectId, profile, io }) {
  const domain = createDocumentDomain({ profile, idFactory: randomUUID });
  return inspectProjectStoreCore({ dataRoot, projectId, profile, io, domain });
}
