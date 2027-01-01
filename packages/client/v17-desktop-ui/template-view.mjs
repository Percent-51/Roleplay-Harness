import { chooseLocalTemplates, localTemplates, sameTemplateSource } from '../runtime-shell/template-choice.mjs';

// A settings sheet may outlive the archive it was drawn for. Keep the actual
// source off the DOM; neither a work ID nor the new active card is sufficient.
const displayed = new WeakMap();

export function needsLocalTemplate(play, diagnostics) {
  return Boolean(play?.sessionId && play.stShellState?.compiled?.sessionTemplate && !localTemplates(play) &&
    diagnostics?.some(row => row.code === 'ST_TEMPLATE_LOCAL_ONLY' && row.key.startsWith(`${play.sessionId}::`)));
}

function diagnosticMatchesSession(row, sessionId) {
  if (!row || typeof row !== 'object') return false;
  if (!sessionId) return true;
  if (typeof row.key === 'string' && row.key.includes('::')) {
    return row.key.startsWith(`${sessionId}::`);
  }
  return !row.sessionId || row.sessionId === sessionId;
}

export function hasActionablePlayDiagnostics(play, diagnostics) {
  if (needsLocalTemplate(play, diagnostics)) return true;
  if (!Array.isArray(diagnostics) || !diagnostics.length) return false;
  const sessionId = play?.sessionId || '';
  return diagnostics.some((row) => {
    if (!diagnosticMatchesSession(row, sessionId)) return false;
    const sev = String(row.severity || row.level || '').toLowerCase();
    if (sev === 'info') return false;
    return Boolean(row.code || row.message || row.summary || sev === 'error' || sev === 'warn' || sev === 'warning');
  });
}

export function computeOpeningScopeCode(code, scopeEvidence) {
  if (code !== 'ST_AUTHOR_PANEL_SCOPE') return null;
  if (!scopeEvidence || typeof scopeEvidence !== 'object' || Array.isArray(scopeEvidence)) return null;
  const { click, visible, current, expectedRevisionMatches } = scopeEvidence;
  if (
    typeof click !== 'boolean'
    || typeof visible !== 'boolean'
    || typeof current !== 'boolean'
    || typeof expectedRevisionMatches !== 'boolean'
  ) {
    return null;
  }
  let mask = 0;
  if (click === false) mask += 1;
  if (visible === false) mask += 2;
  if (current === false) mask += 4;
  if (expectedRevisionMatches === false) mask += 8;
  return {
    scopeCode: `OP-${String(mask).padStart(2, '0')}`,
    mask,
    flags: { click, visible, current, expectedRevisionMatches }
  };
}

function formatOpeningScopeDetail(opInfo) {
  const { scopeCode, flags } = opInfo;
  if (!flags) return null;
  const parts = [];
  if (flags.click === false) parts.push('点击未获当前面板即时确认');
  if (flags.visible === false) parts.push('面板当时不可见或未就绪');
  if (flags.current === false) parts.push('当前开场面板已切换或失效');
  if (flags.expectedRevisionMatches === false) parts.push('开场修订状态已变化');
  if (parts.length === 0) {
    return {
      label: `开场面板状态校验未通过（${scopeCode}）。`,
      actionHint: '请再点一次开场面板按钮重试。'
    };
  }
  if (parts.length === 1) {
    if (flags.click === false) {
      return {
        label: `开场点击未获当前面板即时确认（${scopeCode}），请再点一次或重试。`,
        actionHint: '请再点一次当前开场面板按钮重试，不必急着重开存档。'
      };
    }
    if (flags.visible === false) {
      return {
        label: `开场面板当时处于不可见或未就绪状态（${scopeCode}）。`,
        actionHint: '请确认开场面板已展开并可见后再点击。'
      };
    }
    if (flags.current === false) {
      return {
        label: `当前开场面板已切换或失效（${scopeCode}），请重新打开当前存档。`,
        actionHint: '请重新打开当前存档后再试。'
      };
    }
    return {
      label: `开场修订状态已变化（${scopeCode}），请重新打开当前存档。`,
      actionHint: '请重新打开当前存档后再试。'
    };
  }
  const needsReopen = flags.current === false || flags.expectedRevisionMatches === false;
  return {
    label: `开场面板校验未通过：${parts.join('、')}（${scopeCode}）。`,
    actionHint: needsReopen ? '请重新打开当前存档后再试。' : '请确认开场面板可见后再点击重试。'
  };
}

export function summarizePlayDiagnostics(play, diagnostics) {
  if (!Array.isArray(diagnostics) || !diagnostics.length) return [];
  const sessionId = play?.sessionId || '';
  const seen = new Set();
  const out = [];
  for (const row of diagnostics) {
    if (!diagnosticMatchesSession(row, sessionId)) continue;
    const sev = String(row.severity || row.level || '').toLowerCase();
    if (sev === 'info') continue;
    const code = String(row.code || '').trim();
    const resource = row.resource && typeof row.resource === 'object' ? row.resource : null;
    const stage = String(resource?.stage || '').trim();
    const isSyntheticDns = code === 'ST_PANEL_RESOURCE_ORIGIN' && stage === 'dns-synthetic-range';
    const isNetworkCode = code === 'ST_PANEL_RESOURCE_ORIGIN' || code === 'ST_PANEL_RESOURCE_FETCH' || code === 'ST_PANEL_RESOURCE_TIMEOUT';
    const isAssetCode = code === 'ST_PANEL_RESOURCE_HTTP' || code === 'ST_PANEL_RESOURCE_UNDECLARED' || code === 'ST_PANEL_RESOURCE_TYPE' || code === 'ST_PANEL_RESOURCE_LIMIT' || code === 'ST_PANEL_RESOURCE_DECODE';
    const isScopeCode = code === 'CUSTOM_UI_CAPABILITY_STALE' || code === 'ST_AUTHOR_PANEL_SCOPE';
    const isAuthCode = code === 'ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED' || code === 'CUSTOM_UI_CAPABILITY_DENIED';
    const isStrictPolicyCode = code === 'ST_PANEL_DYNAMIC_CODE' || (row.category === 'host-blocked' && !isScopeCode);
    const isRemoteCode = code === 'ST_PANEL_REMOTE_BLOCKED' || code === 'ST_PANEL_REMOTE_DOCUMENT' || code === 'ST_AUTHOR_PANEL_NETWORK_DENIED';
    const openingScopeInfo = computeOpeningScopeCode(code, row.scopeEvidence)
      || (code === 'ST_AUTHOR_PANEL_SCOPE' && typeof row.scopeCode === 'string' && /^OP-\d{2}$/.test(row.scopeCode)
        ? computeOpeningScopeCode(code, row.scopeFlags)
        : null);
    const openingScopeDetail = openingScopeInfo ? formatOpeningScopeDetail(openingScopeInfo) : null;
    const rawMsg = String(row.summary || row.message || '').trim();
    let label = openingScopeDetail ? openingScopeDetail.label : rawMsg;
    if (!label) {
      if (code === 'ST_TEMPLATE_LOCAL_ONLY') label = '底栏缺少外部资源，可尝试「仅运行本地内容」。';
      else if (isSyntheticDns) label = '卡内素材解析到了本机代理保留地址，已按安全策略拦截。';
      else if (code === 'ST_PANEL_RESOURCE_ORIGIN') {
        if (stage === 'dns-policy') label = '卡内素材未解析到允许的公网地址，已阻止加载。';
        else if (stage === 'redirect') label = '卡内素材的跳转地址不符合安全要求，已阻止加载。';
        else if (stage === 'dependency') label = '样式中引用的素材地址不符合安全要求，已阻止加载。';
        else label = '卡内素材的来源不符合安全要求，已阻止加载。';
      } else if (code === 'ST_PANEL_RESOURCE_FETCH') {
        label = stage === 'dns-lookup' ? '卡内素材无法解析网站地址，加载失败。' : '卡内素材未能完整读取。';
      } else if (code === 'ST_PANEL_RESOURCE_TIMEOUT') {
        label = '读取卡内素材超时。';
      } else if (code === 'ST_PANEL_RESOURCE_HTTP') {
        const status = Number.isInteger(resource?.upstreamStatus) ? resource.upstreamStatus : 0;
        label = status ? `卡内素材未加载：网站返回 HTTP ${status}。` : '卡内素材加载失败，网站未返回可用内容。';
      } else if (code === 'ST_PANEL_RESOURCE_UNDECLARED') {
        label = '作品未声明这项外部素材，已阻止加载。';
      } else if (code === 'ST_PANEL_RESOURCE_TYPE') {
        label = '卡内素材的文件类型或压缩格式不受支持。';
      } else if (code === 'ST_PANEL_RESOURCE_LIMIT') {
        label = '卡内素材为空或超出加载限制，部分内容可能无法显示。';
      } else if (code === 'ST_PANEL_RESOURCE_DECODE') {
        label = '卡内素材无法解码，请检查文件是否完整。';
      } else if (isScopeCode) {
        label = '这张卡或存档已经变化，请重新打开当前存档。';
      } else if (code === 'ST_PANEL_DYNAMIC_CODE') {
        label = '严格沙盒模式已阻止面板运行动态脚本，确认信任此卡后可切回默认全兼容。';
      } else if (isRemoteCode) {
        label = '卡内界面尝试访问未放行的外部资源或脚本，已按安全策略拦截。';
      } else if (code === 'CUSTOM_UI_CAPABILITY_DENIED') {
        label = '当前权限不允许这项操作（可能涉及卡内交互、联网素材或外链脚本）。';
      } else if (isAuthCode) {
        label = '卡内交互界面需要逐卡授权后才可运行。';
      } else if (code) {
        label = `卡内界面提示异常（${code}）。`;
      }
    }
    const dedupKey = `${code}|${openingScopeInfo?.scopeCode || ''}|${stage}|${label}`;
    if (!label || seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const needsAuthorization = isAuthCode;
    const category = isAuthCode
      ? 'permission'
      : isScopeCode
        ? 'scope'
        : isStrictPolicyCode
          ? 'host-blocked'
          : isNetworkCode
            ? 'network'
            : isAssetCode
              ? 'asset'
              : isRemoteCode
                ? 'remote'
                : (code === 'ST_TEMPLATE_LOCAL_ONLY' || row.category === 'dependency-unavailable')
                  ? 'dependency-unavailable'
                  : row.category === 'read-failed'
                    ? 'read-failed'
                    : 'general';
    const actionHint = openingScopeDetail
      ? openingScopeDetail.actionHint
      : isSyntheticDns
      ? '这属于本机代理或网络环境导致的地址受阻，重新授予卡片权限无法解决；请检查代理/TUN 设置后重开存档，正文仍可继续阅读。'
      : isNetworkCode
        ? '这是网络或来源校验限制，重新授予卡片权限无法解决；请检查网络环境后重开存档，正文仍可继续阅读。'
        : isAssetCode
          ? '这是远端素材本身或格式限制，不影响继续阅读正文；可检查作品是否有更新链接。'
          : isScopeCode
            ? '当前作品或存档已更新，请重新打开存档后再试。'
            : isStrictPolicyCode
              ? '请前往「设置 → 卡片互动与安全」切换为「默认全兼容（推荐）」，或保留严格沙盒模式继续阅读正文。'
              : code === 'CUSTOM_UI_CAPABILITY_DENIED'
                ? (resource?.kind ? '请前往作品权限设置，核对对应的外部素材/联网或脚本授权后再重试。' : '请前往作品权限设置，核对与该提示对应的卡内交互、外部素材或外链脚本授权后再重试。')
                : needsAuthorization
                  ? '请前往作品卡片权限设置中确认授权「卡内交互面板」后再重试。'
                  : isRemoteCode
                    ? '如需加载该卡的外部样式或资源，请在作品权限中检查外部资源放行开关。'
                    : code === 'ST_TEMPLATE_LOCAL_ONLY'
                      ? '可点击「仅运行本地内容」跳过外部资源继续体验。'
                      : '';
    out.push({
      code,
      label,
      severity: sev || 'warn',
      category,
      ...(openingScopeInfo ? { scopeCode: openingScopeInfo.scopeCode } : {}),
      ...(needsAuthorization ? { needsAuthorization: true } : {}),
      ...(actionHint ? { actionHint } : {})
    });
  }
  return out;
}

export function bindTemplateSwitch(container, play) {
  const control = container?.querySelector('[data-action="toggle-local-templates"]');
  if (!control) return;
  if (play) displayed.set(control, play);
  else displayed.delete(control);
}

export function toggleTemplateSwitch(control, current, notify) {
  if (!control?.isConnected || !sameTemplateSource(displayed.get(control), current)) return false;
  const enabled = control.hasAttribute('data-local-template-retry') || !localTemplates(current);
  if (!chooseLocalTemplates(current, enabled, notify)) return false;
  control.setAttribute('aria-checked', String(enabled));
  return true;
}

// Register once with the normal panel lifecycle. Only replace the original
// templates when the display choice changes, not the story frames or helpers.
export function createTemplateView() {
  let active, mode, closed = false;
  let pending = Promise.resolve();
  async function release() {
    const previous = active;
    active = undefined;
    await previous?.close();
  }
  return {
    sync(localOnly, mount) {
      const next = pending.then(async () => {
        if (closed) return;
        if (active && mode === localOnly) return active;
        await release();
        if (closed) return;
        const handle = await mount();
        if (closed) { await handle?.close(); return; }
        mode = localOnly;
        active = handle;
        return handle;
      });
      // The caller owns this failure; it must not block teardown or the next choice.
      pending = next.then(() => {}, () => {});
      return next;
    },
    async close() {
      closed = true;
      await pending;
      await release();
    }
  };
}
