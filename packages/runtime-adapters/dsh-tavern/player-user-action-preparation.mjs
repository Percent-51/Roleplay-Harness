import { isDeepStrictEqual } from 'node:util';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createNativePlayerActionPreparation, isNativePlayerAttachmentInput, nativePlayerInputText } from './native-player-action-preparation.candidate.mjs';

const fail = code => Object.assign(new Error(code), { code });
const requireValue = (value, code) => { if (!value) throw fail(code); };
const text = value => typeof value === 'string' && !!value.trim();
const requestKeys = ['expiresAt', 'format', 'id', 'installation', 'instanceRoot', 'maxResponses', 'purpose', 'requestId', 'runRoot', 'sessionId', 'text', 'workId'];
const inside = (root, target) => {
  const local = relative(resolve(root), resolve(target));
  return local && local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local);
};
function frozenCopy(value) {
  const copy = structuredClone(value);
  const freeze = item => { if (item && typeof item === 'object') { Object.values(item).forEach(freeze); Object.freeze(item); } return item; };
  return freeze(copy);
}

/** 同 native lifetime 的原请求关联。admission.runRoot 是已建好的私有动作区；
 * USER action.runRoot 是其中每请求独占目录。原 queue、Session、存档与附件入口不变。 */
export function createDshPlayerUserActionPreparation({ admission, userPlayer, createAuthority,
  nativePreparation = createNativePlayerActionPreparation,
  engineeringPreparation,
  io, now = Date.now, ...engineeringOptions } = {}) {
  if (userPlayer === undefined || admission?.mode === 'inspect') {
    if (typeof engineeringPreparation !== 'function')
      throw new TypeError('Explicit engineeringPreparation required for non-USER or inspection use');
    return engineeringPreparation({ admission, io, now, ...engineeringOptions });
  }
  io ??= { mkdir };
  if (!userPlayer || ['readAction', 'assertCurrent'].some(key => typeof userPlayer[key] !== 'function')
    || typeof createAuthority !== 'function' || typeof nativePreparation !== 'function'
    || typeof io.mkdir !== 'function' || typeof now !== 'function')
    throw new TypeError('Trusted PLAYER USER constructor and original authority/preparation required');
  requireValue(admission?.mode === 'use' && ['installation', 'instanceRoot', 'runRoot'].every(key => isAbsolute(admission[key]))
    && inside(admission.instanceRoot, admission.runRoot), 'DSHT_PLAYER_USER_ADMISSION');
  const capturedAdmission = frozenCopy(admission), requests = new Map(), ids = new Set(), roots = new Set();
  let stopped = false, closeFailure;
  const active = () => requireValue(!stopped, 'DSHT_PLAYER_USER_STOPPED');
  function keyOf(scope) {
    const parent = scope?.parentAction;
    requireValue(['foreground', 'settlement', 'stage-director'].includes(scope?.kind) && parent
      && text(parent.parentSessionId) && text(parent.requestId), 'DSHT_PLAYER_USER_PARENT');
    return JSON.stringify([parent.parentSessionId, parent.requestId]);
  }
  function checkRequest(action) {
    requireValue(now() < action.expiresAt, 'MIDTERM_DSH_ACTION_EXPIRED');
    requireValue(userPlayer.assertCurrent(action) === true, 'DSHT_PLAYER_USER_REVOKED');
  }
  function create(scope, options, key) {
    requireValue(scope.kind === 'foreground' && options?.purpose === undefined
      && scope.sessionId === scope.parentAction.parentSessionId && scope.requestId === scope.parentAction.requestId,
    'DSHT_PLAYER_USER_FOREGROUND');
    const action = frozenCopy(userPlayer.readAction(scope));
    const attachment = action?.format === 'dsh-player-user-action@2';
    requireValue(action && typeof action === 'object' && !Array.isArray(action)
      && isDeepStrictEqual(Object.keys(action).sort(), attachment ? [...requestKeys, 'input'].sort() : requestKeys)
      && (attachment ? isNativePlayerAttachmentInput(action.input) && action.text === nativePlayerInputText(action.input)
        : action.format === 'dsh-player-user-action@1' && text(action.text)) && action.purpose === 'user-player'
      && /^user-dsh-player-[a-z0-9-]+$/u.test(action.id)
      && ['workId', 'sessionId', 'requestId'].every(key => text(action[key]))
      && ['installation', 'instanceRoot'].every(key => action[key] === capturedAdmission[key])
      && isAbsolute(action.runRoot) && inside(capturedAdmission.runRoot, action.runRoot)
      && Number.isSafeInteger(action.expiresAt) && Number.isSafeInteger(action.maxResponses) && action.maxResponses > 0,
    'DSHT_PLAYER_USER_ACTION');
    const parent = scope.parentAction;
    requireValue(action.sessionId === parent.parentSessionId && action.requestId === parent.requestId
      && action.workId === parent.binding?.workId && action.sessionId === parent.binding?.sessionId
      && action.text === parent.text && (attachment ? isDeepStrictEqual(action.input, parent.input) : !Object.hasOwn(parent, 'input')), 'DSHT_PLAYER_USER_PARENT');
    checkRequest(action);
    requireValue(!ids.has(action.id) && !roots.has(resolve(action.runRoot)), 'DSHT_PLAYER_USER_DUPLICATE');
    ids.add(action.id); roots.add(resolve(action.runRoot));
    const { purpose, ...expectedAction } = action;
    expectedAction.format = attachment ? 'midterm-dsh-player-action@2' : 'midterm-dsh-player-action@1';
    const actionAdmission = { ...capturedAdmission, runRoot: action.runRoot };
    const preparation = nativePreparation({ admission: actionAdmission, expectedAction,
      async prepareAction({ signal }) {
        signal.throwIfAborted(); checkRequest(action);
        await io.mkdir(action.runRoot); // 原每请求 wx 记录之前只建独占目录，不写 INTENT/READY/grant。
        signal.throwIfAborted(); checkRequest(action);
      },
      createAuthority({ admission: actualAdmission, intent }) {
        checkRequest(action);
        return createAuthority({ admission: actualAdmission,
          intent: { ...intent, format: action.format, purpose }, userPlayer });
      } });
    const row = { action, preparation };
    requests.set(key, row); // 在第一个 await 前登记；并发只消费原 preparation 的单一 pending。
    return row;
  }
  function existing(scope) {
    const row = requests.get(keyOf(scope));
    requireValue(row, 'DSHT_PLAYER_USER_UNPREPARED_PARENT');
    return row;
  }
  return Object.freeze({
    async beforeFetch(scope, options) {
      active();
      const key = keyOf(scope);
      const row = requests.get(key) ?? create(scope, options, key);
      checkRequest(row.action);
      return row.preparation.beforeFetch(scope, options);
    },
    onInvocation(dto) {
      active();
      const row = existing(dto?.scope);
      checkRequest(row.action);
      return row.preparation.onInvocation(dto);
    },
    deregister() {
      if (stopped) { if (closeFailure) throw closeFailure; return; }
      stopped = true;
      const errors = [];
      for (const { preparation } of requests.values()) {
        try { preparation.deregister(); } catch (error) { errors.push(error); }
      }
      if (errors.length) {
        closeFailure = errors.length === 1 ? errors[0] : new AggregateError(errors, 'DSH玩家原请求 authority 关闭失败');
        throw closeFailure;
      }
    },
    status: () => ({ stopped, requests: [...requests.values()].map(({ action, preparation }) =>
      ({ id: action.id, sessionId: action.sessionId, requestId: action.requestId, ...preparation.status() })) }),
  });
}
