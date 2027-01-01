const fail = (code, message) => Object.assign(new Error(message), { code });

/** Owned by one fixed native document. Stock debounce remains owned by script.js. */
export function createStOperationSettingsContext({ readPayload, readState, hasPendingStockSave }) {
  if ([readPayload, readState, hasPendingStockSave].some(fn => typeof fn !== 'function')) throw new TypeError('original settings payload/readiness/pending readers required');
  let active = null;
  const check = () => {
    active.assertCurrent(); active.assertExclusive();
    const state = readState();
    if (state.ready !== true || state.temporaryLength === true) throw fail('ST_OPERATION_SETTINGS_UNREADY', '原设置尚未就绪或长度正在临时覆盖');
  };
  return Object.freeze({
    begin({ assertCurrent, assertExclusive }) {
      if (active) throw fail('ST_OPERATION_BUSY', '本原生文档已有设置操作');
      if ([assertCurrent, assertExclusive].some(fn => typeof fn !== 'function')) throw new TypeError('trusted document identity and exclusive operation required');
      if (hasPendingStockSave()) throw fail('ST_OPERATION_SETTINGS_PENDING', '原设置已有延迟保存，请待原保存结束');
      active = { assertCurrent, assertExclusive, scheduledSaveCount: 0, directSaveCount: 0 };
      try { check(); } catch (error) { active = null; throw error; }
      const identity = active;
      return Object.freeze({
        capture() {
          if (active !== identity) throw fail('ST_OPERATION_RETIRED', '原设置操作已退休');
          check();
          return { native: structuredClone(readPayload()), scheduledSaveCount: active.scheduledSaveCount, directSaveCount: active.directSaveCount };
        },
        close() { if (active === identity) active = null; },
      });
    },
    collect(kind) {
      if (!active) return false;
      check();
      if (kind === 'scheduled') active.scheduledSaveCount++;
      else if (kind === 'direct') active.directSaveCount++;
      else throw new TypeError('explicit original save trigger kind required');
      return true;
    },
    inspect() { return Object.freeze({ active: active !== null }); },
  });
}
