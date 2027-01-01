// Pure shared receipt validators for plugin toggle & context insight settings (S17).
// Never treats null, empty {}, missing flags, or mismatched values as a successful save.

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validate a receipt returned by `api.contextInsight.saveSettings`.
 * Checks every expected key strictly (`enabled`, `warnPct`).
 */
export function verifyContextInsightReceipt(receipt, expected = {}) {
  if (!isPlainObject(receipt)) {
    return { ok: false, error: '未收到有效的用量洞察设置回执，已保留原状态。' };
  }
  if (typeof expected.enabled === 'boolean') {
    if (typeof receipt.enabled !== 'boolean' || receipt.enabled !== expected.enabled) {
      return { ok: false, error: '用量洞察启停状态回执与请求不一致，已恢复原状态。' };
    }
  }
  if (typeof expected.warnPct === 'number') {
    if (typeof receipt.warnPct !== 'number' || !Number.isFinite(receipt.warnPct) || receipt.warnPct !== expected.warnPct) {
      return { ok: false, error: '高占用预警阈值回执与请求不一致，已恢复原值。' };
    }
  }
  return { ok: true, settings: receipt };
}

/**
 * Validate a receipt returned by a plugin enable/disable RPC.
 */
export function verifyPluginEnabledReceipt(pluginId, expectedEnabled, receipt) {
  if (typeof expectedEnabled !== 'boolean') {
    return { ok: false, error: '无效的插件开关目标状态。' };
  }
  if (!isPlainObject(receipt)) {
    return { ok: false, error: '未收到有效的插件状态回执，已恢复原状态。' };
  }
  if (pluginId === 'plg-image-gen' || pluginId === 'plg-ambient-tts') {
    const flags = receipt.pluginFlags;
    if (!isPlainObject(flags) || typeof flags[pluginId] !== 'boolean' || flags[pluginId] !== expectedEnabled) {
      return { ok: false, error: '媒体插件启停回执与请求不一致，已恢复原状态。' };
    }
    return { ok: true, receipt };
  }
  if (typeof receipt.enabled !== 'boolean' || receipt.enabled !== expectedEnabled) {
    return { ok: false, error: '插件启停回执与请求不一致，已恢复原状态。' };
  }
  return { ok: true, receipt };
}

/**
 * Call `translation.setFlag` or `sceneAudio.setFlag` with strict target-value confirmation.
 * Never retries/replays `setFlag`. If the receipt is missing/null/throws, performs ONE `read()`
 * to verify whether the write actually landed before deciding confirmed / mismatch / unknown.
 */
export async function setVerifiedPluginFlag(service, key, expectedFlag) {
  if (expectedFlag !== 'on' && expectedFlag !== 'off') {
    return { ok: false, flag: undefined, state: 'invalid', error: '无效的开关目标值。' };
  }
  if (!service || typeof service.setFlag !== 'function') {
    return { ok: false, flag: undefined, state: 'unsupported', error: '当前环境不支持修改该功能开关，未确认切换。' };
  }

  let writeError = null;
  let receipt = null;
  try {
    receipt = await service.setFlag(expectedFlag);
  } catch (err) {
    writeError = err;
  }

  if (!writeError && isPlainObject(receipt)) {
    const val = receipt[key];
    if (val === expectedFlag) {
      return { ok: true, flag: expectedFlag, state: 'confirmed' };
    }
    if (val === 'on' || val === 'off') {
      return {
        ok: false,
        flag: val,
        state: 'mismatch',
        error: expectedFlag === 'off'
          ? '功能开关回执仍为开启，未能确认已停止。'
          : '功能开关回执仍为关闭，未能确认已开启。'
      };
    }
  }

  // Receipt was null, incomplete, or write threw (e.g. disconnected after commit):
  // NEVER replay setFlag — perform a single read() to verify the real host state.
  if (typeof service.read === 'function') {
    try {
      const fresh = await service.read();
      if (isPlainObject(fresh)) {
        const freshVal = fresh[key];
        if (freshVal === expectedFlag) {
          return { ok: true, flag: expectedFlag, state: 'confirmed-after-read' };
        }
        if (freshVal === 'on' || freshVal === 'off') {
          return {
            ok: false,
            flag: freshVal,
            state: 'mismatch',
            error: expectedFlag === 'off'
              ? '核实后功能开关仍为开启，未能确认已停止。'
              : '核实后功能开关仍为关闭，未能确认已开启。'
          };
        }
      }
    } catch {
      // fall through to unknown
    }
  }

  return {
    ok: false,
    flag: undefined,
    state: 'unknown',
    error: writeError
      ? '切换回执丢失且暂时无法核实开关状态，请勿重复操作，稍后刷新核对。'
      : '未收到有效开关回执且无法核实当前状态，未能确认切换成功。'
  };
}

/**
 * Validate a receipt returned by `api.personalMemory.saveSettings`.
 */
export function verifyPlayerMemorySettingsReceipt(expectedEnabled, receipt) {
  if (typeof expectedEnabled !== 'boolean') {
    return { ok: false, error: '无效的玩家记忆开关目标状态。' };
  }
  if (!isPlainObject(receipt) || typeof receipt.applyPlayerMemoryToPlay !== 'boolean') {
    return { ok: false, error: '未收到有效的玩家记忆开关回执，已恢复原状态。' };
  }
  if (receipt.applyPlayerMemoryToPlay !== expectedEnabled) {
    return { ok: false, error: '玩家记忆开关回执与请求不一致，已恢复原状态。' };
  }
  return { ok: true, applyPlayerMemoryToPlay: receipt.applyPlayerMemoryToPlay };
}

/**
 * Validate a receipt returned by `api.engineConfig.saveRenderDepth`.
 * Strictly distinguishes null (follow default), 0 (all floors active), and positive integers.
 */
export function verifyRenderDepthReceipt(expectedRuntimeId, expectedDepth, receipt) {
  if (!isPlainObject(receipt) || !Object.hasOwn(receipt, 'renderDepth')) {
    return { ok: false, error: '未收到有效的渲染深度保存回执，未确认更改。' };
  }
  if (receipt.runtimeId !== undefined && receipt.runtimeId !== expectedRuntimeId) {
    return { ok: false, error: '渲染深度回执的引擎标识与请求不一致，未确认更改。' };
  }
  if (receipt.renderDepth !== expectedDepth) {
    return { ok: false, error: '渲染深度回执与请求值不一致，未确认更改。' };
  }
  return { ok: true, renderDepth: receipt.renderDepth, revision: receipt.revision };
}

/**
 * Validate a receipt returned by `api.engineConfig.saveStCompat`.
 */
export function verifyStCompatReceipt(key, expectedValue, receipt) {
  if (typeof expectedValue !== 'boolean') {
    return { ok: false, error: '无效的兼容开关目标状态。' };
  }
  if (!isPlainObject(receipt) || !isPlainObject(receipt.stCompat) || typeof receipt.stCompat[key] !== 'boolean') {
    return { ok: false, error: '未收到有效的兼容开关保存回执，已保留原状态。' };
  }
  if (receipt.stCompat[key] !== expectedValue) {
    return { ok: false, error: '兼容开关回执与请求不一致，已保留原状态。' };
  }
  return { ok: true, stCompat: receipt.stCompat, revision: receipt.revision };
}

/**
 * Validate a receipt returned by `api.engineConfig.saveRegexPolicy`.
 */
export function verifyRegexPolicyReceipt(expectedAllowCardRegex, receipt) {
  if (typeof expectedAllowCardRegex !== 'boolean') {
    return { ok: false, error: '无效的单卡正则授权目标状态。' };
  }
  if (!isPlainObject(receipt) || typeof receipt.allowCardRegex !== 'boolean') {
    return { ok: false, error: '未收到有效的单卡正则授权回执，已保留原状态。' };
  }
  if (receipt.allowCardRegex !== expectedAllowCardRegex) {
    return { ok: false, error: '单卡正则授权回执与请求不一致，已保留原状态。' };
  }
  return { ok: true, allowCardRegex: receipt.allowCardRegex, revision: receipt.revision };
}
