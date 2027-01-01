// Shared bundled-plugin (translation / scene-audio) installation, review-consent, and revocation controller
// for Desktop v17 & Mobile v27. Strictly aligns with WORKFLOW.md (2026-12-25 G3 handoff) and
// tests/desktop-release/fixtures/product-bundled-plugins.mjs.

export const BUNDLED_PLUGIN_IDS = Object.freeze({
  'plg-translate': 'translation',
  'plg-scene-bgm': 'scene-audio',
  translation: 'translation',
  'scene-audio': 'scene-audio'
});

const PERMISSION_LABELS = Object.freeze({
  'messages.read': '读取当前消息正文',
  'translations.write': '写入本楼翻译投影',
  'audio.library.read': '读取本地导入曲库',
  'audio.play': '在游玩页播放所选本地曲目'
});

const CAPABILITY_LABELS = Object.freeze({
  'translation.project': '分段翻译投影',
  'audio.select': '场景配乐选曲'
});

export function supportsBundledPlugins(api) {
  const caps = api?.getBoot?.()?.capabilities;
  return Boolean(
    caps?.localPlugins === true
    && caps?.bundledPlugins === true
    && typeof api?.localPlugins?.listBundled === 'function'
    && typeof api?.localPlugins?.listPublic === 'function'
    && typeof api?.localPlugins?.installBundled === 'function'
    && typeof api?.localPlugins?.enable === 'function'
    && typeof api?.localPlugins?.disable === 'function'
  );
}

export function supportsLocalPluginExecution(api) {
  const caps = api?.getBoot?.()?.capabilities;
  return Boolean(
    caps?.localPluginExecution === true
    && typeof api?.localPlugins?.readExecution === 'function'
    && typeof api?.localPlugins?.setExecution === 'function'
  );
}

export function isUncertainExecutionError(error) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || error || '');
  const status = Number(error?.status ?? error?.httpStatus ?? 0);
  if (['PLUGIN_EXECUTION_CHANGED', 'PLUGIN_EXECUTION_STORAGE', 'PLUGIN_EXECUTION_PAUSED', 'HOST_02_INPUT', 'RPH_02_INPUT'].includes(code)) {
    return false;
  }
  if (['RPH_02_NO_RECEIPT', 'REQUEST_ABORTED', 'NETWORK_ERROR', 'FETCH_FAILED'].includes(code)) return true;
  if (error?.name === 'AbortError' || error?.name === 'TypeError' || error?.aborted === true) return true;
  if ([408, 502, 503, 504].includes(status)) return true;
  return /failed to fetch|networkerror|network error|load failed|timeout|timed out|aborted|socket|econnreset|disconnected|断连|未收到|无法连接|响应无法解析|已中止/i.test(msg);
}

export async function readLocalPluginExecutionState(api) {
  if (!supportsLocalPluginExecution(api)) {
    return {
      supported: false,
      status: 'unsupported',
      enabled: false,
      revision: null,
      uncertain: false,
      conflict: false,
      errorCode: '',
      errorMessage: '当前环境未开放本地插件总开关（安全启动或未启用本地插件），不可从页面自行切换。'
    };
  }
  try {
    const res = await api.localPlugins.readExecution();
    const val = res && typeof res === 'object' && Object.hasOwn(res, 'value') ? res.value : res;
    if (!val || typeof val.enabled !== 'boolean' || !Number.isSafeInteger(val.revision) || val.revision < 0) {
      return {
        supported: true,
        status: 'error',
        enabled: null,
        revision: null,
        uncertain: true,
        conflict: false,
        errorCode: 'PLUGIN_EXECUTION_INVALID',
        errorMessage: '未能读到有效的插件运行状态回执，请点击「重新核对」。'
      };
    }
    return {
      supported: true,
      status: 'ready',
      enabled: val.enabled,
      revision: val.revision,
      uncertain: false,
      conflict: false,
      errorCode: '',
      errorMessage: ''
    };
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'PLUGIN_EXECUTION_STORAGE') {
      return {
        supported: true,
        status: 'storage-error',
        enabled: false,
        revision: null,
        uncertain: false,
        conflict: false,
        errorCode: code,
        errorMessage: error?.message || '无法读取插件运行状态记录，本地插件保持暂停，原文件已保留。'
      };
    }
    return {
      supported: true,
      status: 'error',
      enabled: null,
      revision: null,
      uncertain: isUncertainExecutionError(error),
      conflict: false,
      errorCode: code,
      errorMessage: error?.message || '读取本地插件运行状态失败，请稍候点击「重新核对」。'
    };
  }
}

function extractPluginArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw.plugins)) return raw.plugins;
  if (Array.isArray(raw.value)) return raw.value;
  if (raw.value && typeof raw.value === 'object' && Array.isArray(raw.value.plugins)) return raw.value.plugins;
  return null;
}

export async function setLocalPluginExecutionState(api, { enabled, expectedRevision }) {
  if (!supportsLocalPluginExecution(api)) {
    return {
      ok: false,
      unsupported: true,
      errorCode: 'PLUGIN_EXECUTION_UNSUPPORTED',
      errorMessage: '当前环境未开放本地插件总开关，不可从页面自行启用或切换。'
    };
  }
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return {
      ok: false,
      staleReadRequired: true,
      errorCode: 'PLUGIN_EXECUTION_UNREAD',
      errorMessage: '尚未确认当前插件运行版本，请先点击「重新核对」再操作。'
    };
  }
  try {
    const res = await api.localPlugins.setExecution({ enabled, expectedRevision });
    const val = res && typeof res === 'object' && Object.hasOwn(res, 'value') ? res.value : res;
    if (!val || typeof val.enabled !== 'boolean' || !Number.isSafeInteger(val.revision) || val.revision < 0) {
      return {
        ok: false,
        uncertain: true,
        errorCode: 'PLUGIN_EXECUTION_UNCERTAIN',
        errorMessage: '未收到完整确认回执，写入结果待核实。请先点击「重新核对」，切勿重复切换。'
      };
    }
    if (val.enabled !== enabled) {
      return {
        ok: false,
        uncertain: true,
        errorCode: 'PLUGIN_EXECUTION_MISMATCH',
        errorMessage: '本地插件总开关回执状态与请求不一致，请先点击「重新核对」确认真实状态，切勿重复切换。'
      };
    }
    return {
      ok: true,
      enabled: val.enabled,
      revision: val.revision
    };
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'PLUGIN_EXECUTION_CHANGED') {
      return {
        ok: false,
        conflict: true,
        errorCode: code,
        errorMessage: error?.message || '本地插件运行状态已在其他窗口被修改，已停止本次提交；请核对最新状态后再决定。'
      };
    }
    if (code === 'PLUGIN_EXECUTION_STORAGE') {
      return {
        ok: false,
        storageError: true,
        enabled: false,
        errorCode: code,
        errorMessage: error?.message || '无法保存本地插件运行状态，本地插件保持暂停，原文件已保留。'
      };
    }
    if (isUncertainExecutionError(error)) {
      return {
        ok: false,
        uncertain: true,
        errorCode: code || 'PLUGIN_EXECUTION_UNCERTAIN',
        errorMessage: '连接中断，未能确认切换是否落盘。请点击「重新核对」读取真实状态，系统不会自动重发。'
      };
    }
    return {
      ok: false,
      errorCode: code,
      errorMessage: error?.message || '切换本地插件运行状态失败'
    };
  }
}

function sameReview(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.id !== b.id || a.version !== b.version) return false;
  const pa = Array.isArray(a.permissions) ? a.permissions : [];
  const pb = Array.isArray(b.permissions) ? b.permissions : [];
  const ca = Array.isArray(a.capabilities) ? a.capabilities : [];
  const cb = Array.isArray(b.capabilities) ? b.capabilities : [];
  return pa.length === pb.length && pa.every((v, i) => v === pb[i])
    && ca.length === cb.length && ca.every((v, i) => v === cb[i]);
}

export function resolveBundledPluginState({
  supported = false,
  pluginId = '',
  bundledList = [],
  installedList = [],
  featureFlagOn = false,
  executionPaused = false
} = {}) {
  const id = BUNDLED_PLUGIN_IDS[pluginId] || String(pluginId || '').trim();
  if (!supported || !id) {
    return {
      id,
      stage: 'unavailable',
      canInstall: false,
      canEnable: false,
      canDisable: false,
      review: null,
      summary: '当前环境未开放随包本地插件能力，不能模拟启用。'
    };
  }
  const bundled = (Array.isArray(bundledList) ? bundledList : []).find((row) => row?.id === id) || null;
  const installed = (Array.isArray(installedList) ? installedList : []).find((row) => row?.id === id) || null;

  if (!installed) {
    if (!bundled) {
      return {
        id,
        stage: 'missing-bundle',
        canInstall: false,
        canEnable: false,
        canDisable: false,
        review: null,
        summary: '未在随包清单中找到该插件，请刷新插件库存核对。'
      };
    }
    return {
      id,
      stage: 'not-installed',
      canInstall: true,
      canEnable: false,
      canDisable: false,
      bundled,
      review: null,
      summary: featureFlagOn
        ? '功能开关已开，但随包插件尚未安装与授权。请先安装并核对权限清单后再启用。'
        : '随包插件尚未安装（安装后默认保持停用，须逐项核对权限并确认启用）。'
    };
  }

  const status = String(installed.status || '').toLowerCase();
  if (status === 'failed' || status === 'error' || installed.code) {
    return {
      id,
      stage: 'failed',
      canInstall: false,
      canEnable: false,
      canDisable: true,
      installed,
      review: installed.review || null,
      summary: `本地插件运行异常${installed.code ? `（${installed.code}）` : ''}，可先停用并排查。`
    };
  }

  if (status === 'disabled') {
    const hasValidReview = Boolean(
      installed.review?.id === id
      && typeof installed.review?.version === 'string'
      && Array.isArray(installed.review?.permissions)
      && Array.isArray(installed.review?.capabilities)
    );
    return {
      id,
      stage: 'installed-disabled',
      canInstall: false,
      canEnable: hasValidReview && !executionPaused,
      canDisable: false,
      installed,
      review: hasValidReview ? structuredClone(installed.review) : null,
      summary: executionPaused
        ? '插件已安装（当前停用）。因「本地插件运行总开关」已暂停，暂不可启用；请先开启总开关后再核对启用。'
        : (hasValidReview
          ? '插件已安装（当前停用）。请核对下方完整版本、权限与能力清单，确认后方可启用。'
          : '插件已安装但未取回完整审核清单，请先刷新库存核对。')
    };
  }

  if (status === 'enabled') {
    return {
      id,
      stage: featureFlagOn ? 'ready' : 'enabled-flag-off',
      canInstall: false,
      canEnable: false,
      canDisable: true,
      installed,
      review: installed.review ? structuredClone(installed.review) : null,
      summary: executionPaused
        ? '本插件逐项权限已保留，但「本地插件运行总开关」当前处于暂停状态，暂不执行；仍可随时撤回本项授权。'
        : (featureFlagOn
          ? '本地插件已授权启用，且功能开关已打开。'
          : '本地插件已授权启用；打开功能开关即可生效。')
    };
  }

  return {
    id,
    stage: 'unknown',
    canInstall: false,
    canEnable: false,
    canDisable: false,
    installed,
    review: null,
    summary: '未能确认插件当前状态，请先刷新库存核对。'
  };
}

export async function installBundledPluginForReview(api, pluginId) {
  if (!supportsBundledPlugins(api)) {
    throw new Error('当前环境未开放随包本地插件能力');
  }
  const id = BUNDLED_PLUGIN_IDS[pluginId] || String(pluginId || '').trim();
  const installed = await api.localPlugins.installBundled({ id });
  if (!installed || installed.status !== 'disabled' || !installed.review) {
    throw new Error('安装随包插件回执不完整，请刷新插件库存核对');
  }
  let inventory;
  try {
    inventory = await api.localPlugins.listPublic();
  } catch (verifyErr) {
    return {
      id,
      installed,
      review: structuredClone(installed.review),
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: verifyErr?.message || '安装已返回回执，但刷新插件库存核验失败，请稍后刷新确认'
    };
  }
  const verifiedList = extractPluginArray(inventory);
  if (!verifiedList) {
    return {
      id,
      installed,
      review: structuredClone(installed.review),
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: '安装已返回回执，但刷新插件库存返回格式不完整，请稍后刷新确认'
    };
  }
  const verified = verifiedList.find((row) => row?.id === id);
  if (!verified || verified.status !== 'disabled' || !sameReview(verified.review, installed.review)) {
    throw new Error('插件库存与安装审核清单不一致，已阻止自动启用，请刷新后核对');
  }
  return { id, installed: verified, review: structuredClone(verified.review), inventory: verifiedList };
}

export async function enableBundledPluginAfterConsent(api, { id, review }) {
  if (!supportsBundledPlugins(api)) {
    throw new Error('当前环境未开放随包本地插件能力');
  }
  const normalizedId = BUNDLED_PLUGIN_IDS[id] || String(id || '').trim();
  if (!normalizedId || !review || review.id !== normalizedId) {
    throw new Error('缺少匹配的插件审核清单，请重新读取后再授权启用');
  }
  const enabled = await api.localPlugins.enable({ id: normalizedId, review: structuredClone(review) });
  if (enabled?.status !== 'enabled') {
    throw new Error('本地服务未确认插件已启用，请刷新插件库存核对');
  }
  let inventory;
  try {
    inventory = await api.localPlugins.listPublic();
  } catch (verifyErr) {
    return {
      id: normalizedId,
      plugin: enabled,
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: verifyErr?.message || '启用回执已收到，但刷新库存核验失败，请勿重复提交，稍后刷新核对'
    };
  }
  const verifiedList = extractPluginArray(inventory);
  if (!verifiedList) {
    return {
      id: normalizedId,
      plugin: enabled,
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: '启用回执已收到，但刷新库存返回格式不完整，请勿重复提交，稍后刷新核对'
    };
  }
  const verified = verifiedList.find((row) => row?.id === normalizedId);
  if (verified?.status !== 'enabled') {
    throw new Error('本地服务未确认插件已启用，请刷新插件库存核对');
  }
  return { id: normalizedId, plugin: verified, inventory: verifiedList };
}

export async function disableBundledPluginAndVerify(api, pluginId) {
  if (!supportsBundledPlugins(api)) {
    throw new Error('当前环境未开放随包本地插件能力');
  }
  const id = BUNDLED_PLUGIN_IDS[pluginId] || String(pluginId || '').trim();
  let res;
  try {
    res = await api.localPlugins.disable({ id });
  } catch (err) {
    if (!isUncertainExecutionError(err)) throw err;
    let inventory;
    try {
      inventory = await api.localPlugins.listPublic();
    } catch {
      const uncertainErr = new Error('停用请求连接中断且暂时无法核对库存，撤权结果待核实；请稍后刷新核对，切勿盲目重复点击');
      uncertainErr.uncertain = true;
      throw uncertainErr;
    }
    const verifiedList = extractPluginArray(inventory);
    const verified = verifiedList ? verifiedList.find((row) => row?.id === id) : null;
    if (verified?.status === 'disabled') {
      return { id, plugin: verified, inventory: verifiedList };
    }
    throw new Error('停用请求连接中断，核对库存显示插件仍未停用，请确认后重试');
  }
  if (res?.status !== 'disabled') {
    throw new Error('本地服务未确认停用该插件，请刷新库存核实');
  }
  let inventory;
  try {
    inventory = await api.localPlugins.listPublic();
  } catch (verifyErr) {
    return {
      id,
      plugin: res,
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: verifyErr?.message || '停用回执已收到，但刷新库存核验失败，请稍后刷新核实'
    };
  }
  const verifiedList = extractPluginArray(inventory);
  if (!verifiedList) {
    return {
      id,
      plugin: res,
      inventory: null,
      partialSuccess: true,
      verifyFailed: true,
      verifyError: '停用回执已收到，但刷新库存返回格式不完整，请稍后刷新核实'
    };
  }
  const verified = verifiedList.find((row) => row?.id === id);
  if (verified?.status !== 'disabled') {
    throw new Error('本地服务未确认停用该插件，请刷新库存核实');
  }
  return { id, plugin: verified, inventory: verifiedList };
}

export async function loadBundledPluginStates(api, { featureFlags = {}, executionPaused = false } = {}) {
  const supported = supportsBundledPlugins(api);
  if (!supported) return {};
  const [bundledRes, installedRes] = await Promise.allSettled([
    api.localPlugins.listBundled(),
    api.localPlugins.listPublic()
  ]);
  const installedList = installedRes.status === 'fulfilled' ? extractPluginArray(installedRes.value) : null;
  if (installedList === null) {
    const errReason = installedRes.status === 'rejected'
      ? (installedRes.reason?.message || '读取已安装插件列表失败')
      : '已安装插件列表返回格式不完整';
    const out = {};
    for (const uiId of ['plg-translate', 'plg-scene-bgm']) {
      out[uiId] = {
        id: BUNDLED_PLUGIN_IDS[uiId] || uiId,
        stage: 'read-error',
        canInstall: false,
        canEnable: false,
        canDisable: false,
        installed: null,
        review: null,
        error: errReason,
        summary: `未能读取本地插件状态（${errReason}），尚未核实安装与授权情况；请稍后刷新核对，不代表已卸载或未授权。`
      };
    }
    return out;
  }
  const bundledList = bundledRes.status === 'fulfilled' ? extractPluginArray(bundledRes.value) : null;
  const bundledErrReason = bundledList === null
    ? (bundledRes.status === 'rejected'
      ? (bundledRes.reason?.message || '读取随包清单失败')
      : '随包清单返回格式不完整')
    : '';
  const out = {};
  for (const uiId of ['plg-translate', 'plg-scene-bgm']) {
    const id = BUNDLED_PLUGIN_IDS[uiId] || uiId;
    const isInstalled = installedList.some((row) => row?.id === id);
    if (!isInstalled && bundledList === null) {
      out[uiId] = {
        id,
        stage: 'read-error',
        canInstall: false,
        canEnable: false,
        canDisable: false,
        installed: null,
        review: null,
        error: bundledErrReason,
        summary: `未能读取随包清单（${bundledErrReason}），尚未核实可安装状态；请稍后刷新核对。`
      };
      continue;
    }
    out[uiId] = resolveBundledPluginState({
      supported: true,
      pluginId: uiId,
      bundledList: bundledList || [],
      installedList,
      featureFlagOn: Boolean(featureFlags[uiId]),
      executionPaused
    });
  }
  return out;
}

export function renderBundledPluginConsentHTML(pluginState, { uiPluginId = '', esc = (s) => String(s ?? ''), mobile = false, highlighted = false } = {}) {
  if (!pluginState || !pluginState.id) return '';
  const resolvedUiId = uiPluginId || (pluginState.id === 'translation' ? 'plg-translate' : (pluginState.id === 'scene-audio' ? 'plg-scene-bgm' : ''));
  const rev = pluginState.review;
  const busy = Boolean(pluginState.busy);
  const btnPrimary = mobile ? 'm-btn-primary' : 'btn-primary btn-xs';
  const btnSecondary = mobile ? 'm-btn-secondary' : 'btn-secondary btn-xs';
  const highlightStyle = highlighted
    ? 'border:1.5px solid var(--accent);box-shadow:0 0 0 2px color-mix(in srgb, var(--accent) 18%, transparent);'
    : 'border:1px solid var(--border-subtle);';
  const permItems = Array.isArray(rev?.permissions)
    ? rev.permissions.map((p) => `${PERMISSION_LABELS[p] || p}（${p}）`)
    : [];
  const capItems = Array.isArray(rev?.capabilities)
    ? rev.capabilities.map((c) => `${CAPABILITY_LABELS[c] || c}（${c}）`)
    : [];
  return `
    <div data-bundled-plugin-consent="${esc(pluginState.id)}" data-bundled-stage="${esc(pluginState.stage)}" data-consent-highlighted="${highlighted ? 'true' : 'false'}" style="padding:10px 12px;border-radius:10px;${highlightStyle}background:var(--bg-surface);display:flex;flex-direction:column;gap:7px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:12.5px;">随包本地插件授权状态（${esc(pluginState.id)}）</strong>
        <span style="font-size:11.5px;color:var(--text-muted);">${esc(pluginState.stage === 'ready' ? '已授权启用' : pluginState.stage === 'enabled-flag-off' ? '已授权（功能开关关闭）' : pluginState.stage === 'installed-disabled' ? '已安装 · 待你确认启用' : pluginState.stage === 'not-installed' ? '未安装' : pluginState.stage)}</span>
      </div>
      <span style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${esc(pluginState.summary)}</span>
      ${pluginState.error ? `<div role="alert" style="font-size:12px;color:var(--danger, #b45309);">${esc(pluginState.error)}</div>` : ''}
      ${rev ? `
        <div data-bundled-review-box style="padding:8px 10px;border-radius:8px;background:var(--bg-elevated);border:1px solid var(--border-subtle);font-size:12px;line-height:1.5;display:flex;flex-direction:column;gap:4px;">
          <div><strong>插件标识：</strong>${esc(rev.id)} · <strong>版本：</strong>${esc(rev.version)}</div>
          <div><strong>申请权限：</strong>${esc(permItems.join('；') || '无')}</div>
          <div><strong>提供能力：</strong>${esc(capItems.join('；') || '无')}</div>
        </div>
      ` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${pluginState.canInstall ? `<button type="button" class="${btnPrimary}" data-action="bundled-plugin-install" data-ui-plugin-id="${esc(resolvedUiId)}" data-bundled-id="${esc(pluginState.id)}" ${busy ? 'disabled' : ''}>安装随包插件（默认停用）</button>` : ''}
        ${pluginState.canEnable ? `<button type="button" class="${btnPrimary}" data-action="bundled-plugin-enable" data-ui-plugin-id="${esc(resolvedUiId)}" data-bundled-id="${esc(pluginState.id)}" ${busy ? 'disabled' : ''}>我已核对权限清单，确认启用</button>` : ''}
        ${pluginState.canDisable ? `<button type="button" class="${btnSecondary}" data-action="bundled-plugin-disable" data-ui-plugin-id="${esc(resolvedUiId)}" data-bundled-id="${esc(pluginState.id)}" ${busy ? 'disabled' : ''}>停用并撤回本地插件授权</button>` : ''}
      </div>
    </div>
  `;
}
