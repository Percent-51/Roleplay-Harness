import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MIDTERM_DSH_PLAYER_ATTACHMENT_ACTION_FORMAT, isNativePlayerAttachmentInput, nativePlayerInputText }
  from './native-player-action-preparation.candidate.mjs';

export { MIDTERM_DSH_PLAYER_ATTACHMENT_ACTION_FORMAT };

export const MIDTERM_DSH_PLAYER_ACTION_FORMAT = 'midterm-dsh-player-action@1';
export const MIDTERM_DSH_HISTORY_CLAIM_PERMIT_FORMAT = 'midterm-dsh-player-history-claim-permit@1';
const grantKeys = ['format', 'id', 'instanceRoot', 'maxResponses', 'owner', 'runtimeId', 'sessionId', 'status', 'workId'];
const actionKeys = ['format', 'id', 'instanceRoot', 'installation', 'runRoot', 'workId', 'sessionId',
  'requestId', 'text', 'turn', 'startSeq', 'inputSeq', 'binding', 'expiresAt', 'maxResponses'].sort();
const bindingKeys = ['executionDocument', 'executionVersion', 'rendererTicket', 'sessionId', 'workId'];
const parentKeys = ['binding', 'inputSeq', 'parentSessionId', 'requestId', 'startSeq', 'text', 'turn'];
const nativeIO = Object.freeze({ readFile, readFileSync, writeFileSync });
const fail = code => Object.assign(new Error(code), { code });
const requireValue = (value, code) => { if (!value) throw fail(code); };
const text = value => typeof value === 'string' && value.trim().length > 0;
const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && isDeepStrictEqual(Object.keys(value).sort(), keys);
function freeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
  return Object.freeze(value);
}
function snapshot(value) { return freeze(structuredClone(value)); }

/** Only the current application-test section can authorize this action.
 * A development headline or a historical held marker is not a permission. */
function currentApplicationHeld(source, id) {
  const lines = String(source).split(/\r?\n/u);
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(#{1,6})\s+当前应用真测安排(?:[：:]|\s*$)/u.exec(lines[i]);
    if (match) headings.push({ index: i, level: match[1].length });
  }
  requireValue(headings.length === 1, 'MIDTERM_DSH_ACTION_APPLICATION_AUTHORIZATION');
  const { index, level } = headings[0];
  let end = index + 1;
  for (; end < lines.length; end++) {
    const next = /^(#{1,6})\s+/u.exec(lines[end]);
    if (next && next[1].length <= level) break;
  }
  const section = lines.slice(index, end).join('\n');
  requireValue(!/当前无\s*held|停止新工程发稿/u.test(section)
    && section.includes('`' + id + ' / held`'), 'MIDTERM_DSH_ACTION_APPLICATION_AUTHORIZATION');
}

/** New engineering action only. No credential, connection, Session or grant is created. */
export function createMidtermDshPlayerActionAuthority({ admission, intent, io = nativeIO, now = Date.now,
  memoryOwner, permitEvidence, userPlayer } = {}) {
  requireValue(admission && ['preview', 'use', 'inspect'].includes(admission.mode), 'MIDTERM_DSH_ACTION_ADMISSION');
  if (admission.mode === 'inspect') {
    let stopped = false;
    const deny = () => { throw fail('MIDTERM_DSH_ACTION_INSPECTION_ONLY'); };
    const dispose = () => { stopped = true; };
    return Object.freeze({ beforeFetch: async () => deny(), onInvocation: deny, dispose, deregister: dispose,
      status: () => Object.freeze({ inspectionOnly: true, stopped, attemptReservations: 0 }) });
  }
  const user = userPlayer !== undefined;
  if (user && (!userPlayer || ['readAction', 'assertCurrent'].some(key => typeof userPlayer[key] !== 'function')))
    throw new TypeError('Trusted USER player action/current dependencies required');
  if (!user && (!memoryOwner || ['isMemoryScope', 'matchesMemoryPreparationAction', 'assertHistoryClaimPermit']
    .some(key => typeof memoryOwner[key] !== 'function')))
    throw new TypeError('Original nativePlayerOwner via memoryOwner required for engineering/history authority');
  requireValue((user ? ['instanceRoot', 'installation', 'runRoot'] : ['instanceRoot', 'installation', 'runRoot', 'actionFile', 'grantFile', 'authorizationFile'])
    .every(key => typeof admission[key] === 'string' && isAbsolute(admission[key])), 'MIDTERM_DSH_ACTION_ADMISSION');
  if (user) {
    const local = relative(resolve(admission.instanceRoot), resolve(admission.runRoot));
    requireValue(admission.mode === 'use' && local && local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local), 'DSHT_PLAYER_USER_PATH');
  }
  requireValue((user ? ['writeFileSync'] : ['readFile', 'readFileSync', 'writeFileSync']).every(key => typeof io[key] === 'function')
    && typeof now === 'function', 'MIDTERM_DSH_ACTION_IO');
  const permit = intent?.format === MIDTERM_DSH_HISTORY_CLAIM_PERMIT_FORMAT;
  const proposed = permit ? intent.expectedAction : intent;
  const attachment = proposed?.format === MIDTERM_DSH_PLAYER_ATTACHMENT_ACTION_FORMAT || user && proposed?.format === 'dsh-player-user-action@2';
  if (user) requireValue(!permit && (attachment ? proposed?.format === 'dsh-player-user-action@2' : proposed?.format === 'dsh-player-user-action@1')
    && proposed.purpose === 'user-player' && /^user-dsh-player-[a-z0-9-]+$/u.test(proposed.id), 'DSHT_PLAYER_USER_ACTION');
  const expectedKeys = ['expiresAt', 'format', 'id', 'installation', 'instanceRoot', 'maxResponses', 'requestId', 'runRoot', 'sessionId', 'text', 'workId'];
  if (permit) requireValue(admission.actionPreparation === 'first-native-history-claim'
    && exactKeys(intent, ['claimed', 'expectedAction', 'format']) && permitEvidence
    && exactKeys(proposed, attachment ? [...expectedKeys, 'input'].sort() : expectedKeys)
    && (attachment ? isNativePlayerAttachmentInput(proposed.input) && proposed.text === nativePlayerInputText(proposed.input)
      : proposed.format === MIDTERM_DSH_PLAYER_ACTION_FORMAT && text(proposed.text))
    && ['id', 'workId', 'sessionId', 'requestId'].every(key => text(proposed[key]))
    && ['instanceRoot', 'installation', 'runRoot'].every(key => proposed[key] === admission[key])
    && Number.isSafeInteger(proposed.expiresAt) && Number.isSafeInteger(proposed.maxResponses) && proposed.maxResponses > 0
    && exactKeys(intent.claimed, ['binding', 'input', 'messageId', 'parentSessionId', 'requestId', 'startSeq', 'text', 'turn'])
    && Number.isSafeInteger(intent.claimed.turn) && intent.claimed.turn > 0
    && Number.isSafeInteger(intent.claimed.startSeq) && intent.claimed.startSeq >= 0
    && text(intent.claimed.messageId) && Array.isArray(intent.claimed.input)
    && exactKeys(intent.claimed.binding, bindingKeys) && bindingKeys.every(key => text(intent.claimed.binding[key]))
    && intent.claimed.binding.workId === proposed.workId && intent.claimed.binding.sessionId === proposed.sessionId
    && intent.claimed.parentSessionId === proposed.sessionId && intent.claimed.requestId === proposed.requestId
    && intent.claimed.text === proposed.text, 'MIDTERM_DSH_ACTION_INTENT');
  else requireValue(exactKeys(intent, user ? [...actionKeys, 'purpose', ...(attachment ? ['input'] : [])].sort() : attachment ? [...actionKeys, 'input'].sort() : actionKeys)
    && (attachment ? isNativePlayerAttachmentInput(intent.input) && intent.text === nativePlayerInputText(intent.input)
      : (user ? intent.format === 'dsh-player-user-action@1' : intent.format === MIDTERM_DSH_PLAYER_ACTION_FORMAT) && text(intent.text))
    && ['id', 'workId', 'sessionId', 'requestId'].every(key => text(intent[key]))
    && ['instanceRoot', 'installation', 'runRoot'].every(key => intent[key] === admission[key])
    && ['turn', 'startSeq', 'inputSeq'].every(key => Number.isSafeInteger(intent[key]) && intent[key] >= 0)
    && Number.isSafeInteger(intent.expiresAt) && Number.isSafeInteger(intent.maxResponses) && intent.maxResponses > 0
    && exactKeys(intent.binding, bindingKeys) && bindingKeys.every(key => text(intent.binding[key]))
    && intent.binding.workId === intent.workId && intent.binding.sessionId === intent.sessionId,
  'MIDTERM_DSH_ACTION_INTENT');
  const document = snapshot(intent), action = permit ? snapshot(proposed) : document;
  const paths = Object.freeze(Object.fromEntries((user ? ['instanceRoot', 'installation', 'runRoot'] : ['instanceRoot', 'installation', 'runRoot', 'actionFile', 'grantFile',
    'authorizationFile']).map(key => [key, admission[key]])));
  const userRequest = user ? snapshot(Object.fromEntries(Object.entries(document).filter(([key]) => !['binding', 'turn', 'startSeq', 'inputSeq'].includes(key)))) : null;
  function checkUser() {
    requireValue(userPlayer.assertCurrent(userRequest) === true, 'DSHT_PLAYER_USER_REVOKED');
  }
  const expectedGrant = Object.freeze({ format: 'private-test-model-grant@1', status: 'held', id: action.id,
    owner: 'main', runtimeId: 'dsh-tavern', instanceRoot: action.instanceRoot, workId: action.workId,
    sessionId: action.sessionId, maxResponses: action.maxResponses });
  let parent = permit ? null : snapshot({ parentSessionId: action.sessionId, requestId: action.requestId, turn: action.turn,
    startSeq: action.startSeq, inputSeq: action.inputSeq, text: action.text, binding: action.binding,
    ...(attachment && { input: action.input }) });
  const expectedParentKeys = attachment ? [...parentKeys, 'input'].sort() : parentKeys;
  const startedAt = now();
  let stopped = false, attemptReservations = 0, claimFailure, closeFailure;
  let pending = new WeakMap();
  const active = () => {
    if (stopped) throw claimFailure ?? fail('MIDTERM_DSH_ACTION_STOPPED');
    requireValue(now() < action.expiresAt, 'MIDTERM_DSH_ACTION_EXPIRED');
  };
  const checkFiles = (grant, authorization, currentAction) => {
    active();
    requireValue(exactKeys(grant, grantKeys) && isDeepStrictEqual(grant, expectedGrant), 'MIDTERM_DSH_ACTION_GRANT');
    requireValue(isDeepStrictEqual(currentAction, document), 'MIDTERM_DSH_ACTION_INTENT_CHANGED');
    currentApplicationHeld(authorization, action.id);
  };
  function checkSync() {
    active();
    if (user) { checkUser(); return; }
    // Final reads and exclusive claim share one synchronous invocation; no await gap.
    const grant = JSON.parse(io.readFileSync(paths.grantFile, 'utf8'));
    const authorization = io.readFileSync(paths.authorizationFile, 'utf8');
    const currentAction = JSON.parse(io.readFileSync(paths.actionFile, 'utf8'));
    checkFiles(grant, authorization, currentAction);
  }
  async function checkAsync() {
    active();
    if (user) { checkUser(); return; }
    const [grant, authorization, currentAction] = await Promise.all([
      io.readFile(paths.grantFile, 'utf8'), io.readFile(paths.authorizationFile, 'utf8'), io.readFile(paths.actionFile, 'utf8'),
    ]);
    checkFiles(JSON.parse(grant), authorization, JSON.parse(currentAction));
  }
  function proof(scope, options) {
    active();
    const memory = scope && ['memory-chapter-locator', 'memory-chapter-summary'].includes(scope.kind);
    if (user) requireValue(!memory, 'DSHT_PLAYER_USER_SCOPE');
    requireValue(scope && (memory ? memoryOwner.isMemoryScope(scope, options)
      : ['foreground', 'settlement', 'stage-director'].includes(scope.kind))
      && typeof scope.assertCurrent === 'function' && text(scope.sessionId) && options
      && options.sessionId === scope.sessionId && (memory ? options.purpose === scope.kind : options.purpose === undefined)
      && options.signal instanceof AbortSignal, 'MIDTERM_DSH_ACTION_SCOPE');
    options.signal.throwIfAborted();
    if (permit) {
      if (['stage-director', 'settlement'].includes(scope.kind)) {
        requireValue(parent && isDeepStrictEqual(scope.parentAction, parent)
          && scope.parentSessionId === action.sessionId && (scope.requestId === undefined || scope.requestId === action.requestId),
        'MIDTERM_DSH_ACTION_PARENT_PROOF');
      } else {
        const actual = memoryOwner.assertHistoryClaimPermit(permitEvidence, scope, options);
        requireValue(isDeepStrictEqual(actual.claimed, document.claimed), 'MIDTERM_DSH_ACTION_PARENT_PROOF');
        if (actual.phase === 'committed') {
          requireValue(exactKeys(actual.parentAction, expectedParentKeys), 'MIDTERM_DSH_ACTION_PARENT_PROOF');
          if (!parent) parent = snapshot(actual.parentAction);
          requireValue(isDeepStrictEqual(parent, actual.parentAction), 'MIDTERM_DSH_ACTION_PARENT_PROOF');
        } else requireValue(!parent && scope.kind === 'memory-chapter-locator', 'MIDTERM_DSH_ACTION_PARENT_PROOF');
      }
      return { scope, options, signal: options.signal, kind: scope.kind, sessionId: scope.sessionId,
        requestId: scope.requestId ?? null, purpose: options.purpose, parentAction: parent,
        preparationAction: parent ? null : document.claimed, assertCurrent: scope.assertCurrent };
    }
    const preparation = memory && scope.kind === 'memory-chapter-locator' && scope.parentAction === null;
    requireValue(preparation ? memoryOwner.matchesMemoryPreparationAction?.(scope, options, parent) === true
      : exactKeys(scope.parentAction, expectedParentKeys) && isDeepStrictEqual(scope.parentAction, parent),
      'MIDTERM_DSH_ACTION_PARENT_PROOF');
    if (scope.kind === 'foreground') requireValue(scope.sessionId === action.sessionId && scope.requestId === action.requestId,
      'MIDTERM_DSH_ACTION_PARENT_PROOF');
    else requireValue(scope.parentSessionId === action.sessionId
      && (scope.requestId === undefined || scope.requestId === action.requestId), 'MIDTERM_DSH_ACTION_PARENT_PROOF');
    return { scope, options, signal: options.signal, kind: scope.kind, sessionId: scope.sessionId,
      requestId: scope.requestId ?? null, purpose: options.purpose, parentAction: preparation ? null : snapshot(scope.parentAction),
      preparationAction: preparation ? snapshot(scope.preparationAction) : null,
      assertCurrent: scope.assertCurrent };
  }
  function checkSame(captured, scope, options) {
    proof(scope, options);
    requireValue(captured.scope === scope && captured.options === options && captured.signal === options.signal
      && captured.kind === scope.kind && captured.sessionId === options.sessionId
      && captured.requestId === (scope.requestId ?? null) && captured.purpose === options.purpose
      && captured.assertCurrent === scope.assertCurrent && isDeepStrictEqual(captured.parentAction, scope.parentAction)
      && isDeepStrictEqual(captured.preparationAction, permit ? parent ? null : document.claimed
        : scope.parentAction === null ? scope.preparationAction : null),
    'MIDTERM_DSH_ACTION_INVOCATION_CONTEXT');
  }
  if (user) { active(); checkUser(); }
  // Persistent exclusive owner is never removed, even after normal shutdown.
  io.writeFileSync(join(paths.runRoot, 'OWNER.json'), JSON.stringify({ format: 'midterm-dsh-player-action-owner@1',
    action: document, paths, mode: admission.mode, pid: process.pid, startedAt }, null, 2) + '\n', { flag: 'wx' });

  async function beforeFetch(scope, options) {
    try {
    const captured = proof(scope, options);
    requireValue(await scope.assertCurrent() === true, 'MIDTERM_DSH_ACTION_SCOPE');
    checkSame(captured, scope, options);
    await checkAsync();
    requireValue(await scope.assertCurrent() === true, 'MIDTERM_DSH_ACTION_SCOPE');
    checkSame(captured, scope, options);
    let scopes = pending.get(options);
    if (!scopes) { scopes = new Map(); pending.set(options, scopes); }
    const queue = scopes.get(scope) ?? [];
    queue.push(captured); scopes.set(scope, queue);
    return true;
    } catch (error) { if (permit) { claimFailure ??= error; stopped = true; } throw error; }
  }
  function onInvocation(dto) {
    active();
    const { scope, options } = dto ?? {};
    const queue = options && pending.get(options)?.get(scope);
    requireValue(queue?.length > 0, 'MIDTERM_DSH_ACTION_INVOCATION_CONTEXT');
    const captured = queue.shift();
    checkSame(captured, scope, options);
    requireValue(dto.kind === captured.kind && dto.sessionId === captured.sessionId && dto.requestId === captured.requestId,
      'MIDTERM_DSH_ACTION_INVOCATION_CONTEXT');
    checkSync();
    checkSame(captured, scope, options); // Reads may themselves expose cancellation in a Mock or synchronous callback.
    if (['memory-chapter-locator', 'memory-chapter-summary'].includes(scope.kind)) scope.assertSynchronous();
    requireValue(attemptReservations < action.maxResponses, 'MIDTERM_DSH_ACTION_BUDGET');
    const attempt = ++attemptReservations;
    try {
      io.writeFileSync(join(paths.runRoot, 'ATTEMPT-' + String(attempt).padStart(6, '0') + '.json'), JSON.stringify({
        format: 'midterm-dsh-player-fetch-attempt@1', id: action.id, attempt, maxResponses: action.maxResponses,
        installation: action.installation, instanceRoot: action.instanceRoot, parentSessionId: action.sessionId,
        requestId: action.requestId, turn: permit ? document.claimed.turn : action.turn,
        startSeq: permit ? document.claimed.startSeq : action.startSeq,
        ...(permit ? { inputPhase: parent ? 'committed' : 'claimed-preparation', inputSeq: parent?.inputSeq ?? null,
          parentAction: parent, messageId: document.claimed.messageId }
          : captured.preparationAction ? { inputPhase: 'claimed-preparation', inputSeq: null,
          expectedInputSeq: action.inputSeq, messageId: captured.preparationAction.messageId } : { inputSeq: action.inputSeq }),
        kind: captured.kind, sourceSessionId: captured.sessionId, claimedAt: now(),
        stage: 'before-native-fetch-start', networkSuccess: null, responseId: null,
      }, null, 2) + '\n', { flag: 'wx' });
    } catch (error) { claimFailure = error; stopped = true; pending = new WeakMap(); throw error; }
    return Object.freeze({ attempt, maxResponses: action.maxResponses });
  }
  let disposed = false;
  function dispose(cause) {
    if (disposed) { if (closeFailure) throw closeFailure; return; }
    disposed = true; stopped = true; pending = new WeakMap();
    try {
      io.writeFileSync(join(paths.runRoot, 'AUTHORITY-CLOSED.json'), JSON.stringify({
        format: 'midterm-dsh-player-action-authority-closed@1', id: action.id, authorityStopped: true,
        attemptReservations, maxResponses: action.maxResponses, startedAt, closedAt: now(),
        networkSuccess: null, backgroundClosed: null,
        ...(permit && { inputPhase: parent ? 'committed' : 'claimed-preparation', parentAction: parent,
          inputSeq: parent?.inputSeq ?? null, messageId: document.claimed.messageId }),
        ...(cause instanceof Error && { cause: { name: cause.name, code: cause.code ?? null } }),
        ...(claimFailure && { claimFailure: { name: claimFailure.name, code: claimFailure.code ?? null } }),
      }, null, 2) + '\n', { flag: 'wx' });
    } catch (error) {
      closeFailure = cause instanceof Error ? new AggregateError([cause, error], 'DSH原失败及authority闭合收据写入失败', { cause }) : error;
      throw closeFailure;
    }
  }
  return Object.freeze({ beforeFetch, onInvocation, dispose, deregister: dispose,
    status: () => Object.freeze({ id: action.id, stopped, disposed, attemptReservations, maxResponses: action.maxResponses,
      ...(permit && { inputPhase: parent ? 'committed' : 'claimed-preparation', parentAction: parent }) }) });
}

/** Called by the existing trusted launch; no implicit permission files. */
export function createAuthorization(admission, { io = nativeIO, ...dependencies } = {}) {
  if (admission?.mode === 'inspect') return createMidtermDshPlayerActionAuthority({ admission });
  requireValue(typeof admission?.actionFile === 'string' && isAbsolute(admission.actionFile), 'MIDTERM_DSH_ACTION_ADMISSION');
  const intent = JSON.parse(io.readFileSync(admission.actionFile, 'utf8'));
  return createMidtermDshPlayerActionAuthority({ ...dependencies, admission, intent, io });
}
