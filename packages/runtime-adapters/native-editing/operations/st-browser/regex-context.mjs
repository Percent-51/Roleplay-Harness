const fail = (code, message) => Object.assign(new Error(message), { code });

/** Fixed native-document seams. No global fetch override and no grant mutation. */
export function createStOperationRegexContext({ commitCardAndReadBack, commitPresetAndReadBack }) {
  let active = null;
  const reserve = type => {
    if (!active) return null;
    active.assertCurrent();
    if (active.target.type !== type || active.attempted) throw fail('ST_OPERATION_REGEX_REUSE', '本笔 Regex 写入类型或次数不符');
    active.attempted = true;
    return active;
  };
  return Object.freeze({
    isActive: () => active !== null,
    async run(input, callback) {
      if (active) throw fail('ST_OPERATION_BUSY', '已有原 Regex 操作');
      if (typeof input.assertCurrent !== 'function' || typeof callback !== 'function') throw new TypeError('trusted original Regex owner required');
      const marker = { ...input, attempted: false, receipt: null }; active = marker;
      try { return await callback(); }
      finally { if (active === marker) active = null; }
    },
    readReceipt: () => active?.receipt,
    async commitCard(characterId, key, native) {
      if (!active) return false;
      const owner = reserve(1);
      if (key !== 'regex_scripts' || native?.avatar !== owner.target.avatar || typeof commitCardAndReadBack !== 'function') throw fail('ST_OPERATION_REGEX_TARGET', '原单卡 Regex 写入目标不符或 owner 未接');
      owner.receipt = await commitCardAndReadBack({ scope: owner.scope, target: owner.target, native: structuredClone(native) });
      return true;
    },
    async commitPreset(apiId, name, presetNative, skipUpdate) {
      if (!active) return false;
      const owner = reserve(2);
      if (apiId !== owner.target.apiId || name !== owner.target.name || skipUpdate !== true || typeof commitPresetAndReadBack !== 'function') throw fail('ST_OPERATION_REGEX_TARGET', '原当前预设 Regex 写入目标不符或 owner 未接');
      const settingsNative = owner.transaction.capture().native;
      owner.receipt = await commitPresetAndReadBack({ scope: owner.scope, target: owner.target, settingsNative, presetNative: structuredClone(presetNative) });
      return true;
    },
  });
}
