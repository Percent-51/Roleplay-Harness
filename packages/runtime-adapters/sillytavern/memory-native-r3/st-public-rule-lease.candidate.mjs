import { isDeepStrictEqual } from 'node:util';
import { persistedStNativeRegexState } from './native-regex-state.candidate.mjs';
import { createStRuleSnapshotProjector } from './st-public-narrative.candidate.mjs';

const publicError = (code, message) => Object.assign(new Error(message), { code, publicMessage: message, statusCode: 409 });
const unavailable = () => publicError('ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE',
  '当前 ST 文档无法核实公开叙事范围。关闭记忆后可继续原生游玩。');
const stale = () => publicError('ST_MEMORY_PUBLIC_RULE_STALE', '原 ST 文档或 Regex 规则已变化，请重新读取当前内容。');
const id = value => typeof value === 'string' && !!value.trim();
const scopeKeys = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const sameScope = (left, right) => scopeKeys.every(key => left?.[key] === right?.[key]);
const docKeys = ['workId', 'sessionId', 'documentId'];
const sameDocument = (left, right) => docKeys.every(key => left?.[key] === right?.[key]);

function synchronous(value) {
  if (typeof value?.then === 'function') {
    void Promise.resolve(value).catch(() => {});
    throw unavailable();
  }
  return value;
}

/** Only the actual in-process rules owner may supply readOwnerRules.
 * A disk read or original browser RPC can veto, but cannot mint an assertion. */
export async function createStNativePublicRuleAuthority({ distributionRoot, getDocument, assertDocument, readOwnerRules,
  readPersistedRules, assertDocumentRuleState }) {
  if ([getDocument, assertDocument, readOwnerRules, readPersistedRules, assertDocumentRuleState].some(fn => typeof fn !== 'function')) {
    throw unavailable();
  }
  const projectRules = await createStRuleSnapshotProjector(distributionRoot);
  return function capturePublicNarrative(input) {
    if (input?.runtimeId !== 'sillytavern' || !scopeKeys.every(key => id(input[key]))) throw unavailable();
    const scope = Object.freeze(Object.fromEntries(scopeKeys.map(key => [key, input[key]])));
    const document = synchronous(getDocument());
    if (!id(document?.documentId) || document.workId !== scope.workId || document.sessionId !== scope.sessionId) throw unavailable();
    const identity = Object.freeze(Object.fromEntries(docKeys.map(key => [key, document[key]])));
    function assertLease() {
      synchronous(assertDocument(document));
      if (!sameDocument(synchronous(getDocument()), identity)) throw stale();
    }
    function observe() {
      assertLease();
      const witness = synchronous(readOwnerRules(scope, document));
      assertLease();
      if (!witness || witness.documentId !== identity.documentId || !sameScope(witness.scope, scope) || !id(witness.revision) ||
          typeof witness.state?.disabled !== 'boolean' || !Array.isArray(witness.state.rules)) throw unavailable();
      return { revision: witness.revision, state: witness.state };
    }
    const initial = structuredClone(observe());
    const assertCurrent = () => {
      const current = observe();
      if (current.revision !== initial.revision || !isDeepStrictEqual(current.state, initial.state)) throw stale();
    };
    function assertRules(state) {
      assertCurrent();
      if (!isDeepStrictEqual(persistedStNativeRegexState(state), initial.state)) throw unavailable();
    }
    const projectSavedChat = async chat => {
      if (!Array.isArray(chat)) throw unavailable();
      assertCurrent();
      const persisted = structuredClone(await readPersistedRules(scope));
      assertRules(persisted);
      await assertDocumentRuleState(scope, persisted);
      assertRules(persisted);
      const projected = await projectRules(persisted, chat);
      assertCurrent();
      await assertDocumentRuleState(scope, persisted);
      assertRules(persisted);
      return projected;
    };
    return Object.freeze({ projectSavedChat, assertCurrent });
  };
}
