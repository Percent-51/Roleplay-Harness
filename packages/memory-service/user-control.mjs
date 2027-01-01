import { memoryError, scopeKey } from './index.mjs';

const AUDIENCE = 'public-narrative';
const same = (left, right) => left.enabled === right.enabled && left.audience === right.audience && left.revision === right.revision;
const consent = value => {
  if (value === null) return { enabled: false, audience: null, revision: 0 };
  if (!value || Object.keys(value).sort().join(',') !== 'audience,enabled,revision'
    || typeof value.enabled !== 'boolean' || !Number.isSafeInteger(value.revision) || value.revision < 1
    || value.audience !== (value.enabled ? AUDIENCE : null)) {
    throw memoryError('MEMORY_CONTROL_RECORD', '记忆授权记录无效，不能推定启用或关闭');
  }
  return { ...value };
};

/** Scope and persistence belong to the authenticated native host, not a page-provided DTO. */
export function createMemoryUserControl({ scope, readConsent, writeConsent, loadCurrentSources }) {
  scopeKey(scope);
  if (typeof readConsent !== 'function' || typeof writeConsent !== 'function') {
    throw memoryError('MEMORY_CONTROL_BINDING', '缺少原宿主持久授权读取与原子写入接口');
  }
  const identity = Object.freeze({ ...scope });
  const read = async () => consent(await readConsent(identity));
  const assertRevision = async revision => {
    const current = await read();
    if (!Number.isSafeInteger(revision) || revision < 0 || current.revision !== revision) {
      throw memoryError('MEMORY_CONTROL_CHANGED', '记忆使用授权已改变，请重新准备当前请求');
    }
    return current;
  };
  return Object.freeze({
    async status() { return { scope: { ...identity }, ...await read() }; },
    async setEnabled({ enabled, audience = null, expectedConsentRevision }) {
      if (typeof enabled !== 'boolean' || audience !== (enabled ? AUDIENCE : null)) {
        throw memoryError('MEMORY_PERMISSION', '启用须明确公开叙事，关闭须撤去受众授权');
      }
      const before = await read();
      if (expectedConsentRevision !== undefined) {
        if (!Number.isSafeInteger(expectedConsentRevision) || expectedConsentRevision < 0) {
          throw memoryError('MEMORY_CONTROL_RECORD', '预期授权修订必须为非负整数');
        }
        if (before.revision !== expectedConsentRevision) {
          throw memoryError('MEMORY_CONTROL_CHANGED', '玩家选择时的授权已改变，请读取当前状态');
        }
      }
      if (before.enabled === enabled && before.audience === audience) return { scope: { ...identity }, ...before };
      if (before.revision === Number.MAX_SAFE_INTEGER) throw memoryError('MEMORY_CONTROL_RECORD', '授权修订已耗尽');
      const next = { enabled, audience, revision: before.revision + 1 };
      const written = consent(await writeConsent(identity, { expectedRevision: expectedConsentRevision ?? before.revision, next }));
      if (!same(written, next) || !same(await read(), next)) {
        throw memoryError('MEMORY_CONTROL_CHANGED', '持久授权写入与当前状态不一致');
      }
      return { scope: { ...identity }, ...next };
    },
    async prepare({ messages, build }) {
      if (!Array.isArray(messages)) throw memoryError('MEMORY_PACKET', '原生messages必须为数组');
      const before = await read();
      let output = messages;
      if (before.enabled) {
        if (typeof build !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '启用时缺少原生请求准备接头');
        output = await build(identity);
        if (!Array.isArray(output)) throw memoryError('MEMORY_PACKET', '原生请求接头必须返回完整messages数组');
      }
      const current = await assertRevision(before.revision);
      if (!same(before, current)) throw memoryError('MEMORY_CONTROL_CHANGED', '异步准备期间记忆授权已改变');
      return { messages: output, consentRevision: current.revision };
    },
    // Must be called by the native sender, after all async preparation and before dispatch.
    assertDispatch: assertRevision,
    // The native run carries its preparation stamp; current opt-in cannot grant an older off-run.
    async assertAdmission(consentRevision) {
      const current = await assertRevision(consentRevision);
      if (!current.enabled) throw memoryError('MEMORY_PERMISSION', '该轮没有启用记忆，不能授予记忆完成资格');
      return current;
    },
    async sources(readCurrentSources = loadCurrentSources) {
      const before = await read();
      if (!before.enabled) return { scope: { ...identity }, consentRevision: before.revision, items: [] };
      if (typeof readCurrentSources !== 'function') throw memoryError('MEMORY_CONTROL_BINDING', '缺少原生当前来源核对接口');
      const items = await readCurrentSources(identity);
      if (!Array.isArray(items)) throw memoryError('MEMORY_SOURCE', '来源接头须返回完整来源数组');
      for (const item of items) {
        if (item.active !== true || item.audience !== AUDIENCE || scopeKey({ runtimeId: item.ref?.runtimeId,
          workId: item.ref?.workId, sessionId: item.ref?.sessionId, branchId: item.ref?.branchId }) !== scopeKey(identity)) {
          throw memoryError('MEMORY_PERMISSION', '来源接头返回了失效、异范围或未授权来源');
        }
      }
      const current = await assertRevision(before.revision);
      if (!same(before, current)) throw memoryError('MEMORY_CONTROL_CHANGED', '来源读取期间记忆授权已改变');
      return { scope: { ...identity }, consentRevision: current.revision, items: structuredClone(items) };
    },
  });
}
