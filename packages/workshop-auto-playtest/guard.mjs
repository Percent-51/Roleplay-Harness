function denied(message) {
  return Object.assign(new Error(message), { code: 'TRIAL_URL_DENIED', recoverableTool: true });
}

function parseLocalUrl(value, allowDefaultPort = false) {
  const authority = allowDefaultPort
    ? /^http:\/\/127\.0\.0\.1(?::[1-9]\d*)?(?:[/?#]|$)/u
    : /^http:\/\/127\.0\.0\.1:[1-9]\d*(?:[/?#]|$)/u;
  if (typeof value !== 'string' || /[\s\\]/u.test(value)
    || !authority.test(value)) {
    throw denied('试玩只允许本轮授权的 http://127.0.0.1:<port>/ 地址');
  }
  let url;
  try { url = new URL(value); } catch { throw denied('试玩地址格式无效'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw denied('试玩地址不能包含其他主机、协议或凭据');
  }
  return url;
}

export function createTrialUrlGuard({ allowedOrigin }) {
  const originUrl = parseLocalUrl(allowedOrigin);
  if (originUrl.pathname !== '/' || originUrl.search || originUrl.hash) {
    throw denied('allowedOrigin 必须是本轮授权的本机 origin，不包含路径、查询或片段');
  }
  const origin = originUrl.origin;
  return Object.freeze({
    allowedOrigin: origin,
    assert(url) {
      const parsed = parseLocalUrl(url, origin === 'http://127.0.0.1');
      if (parsed.origin !== origin) throw denied(`试玩地址超出本轮授权端口：仅允许 ${origin}`);
      return parsed.href;
    },
  });
}

export function validateTrialUrl(url, allowedOrigin) {
  return createTrialUrlGuard({ allowedOrigin }).assert(url);
}

// 采集成功与验收通过分开。缺失异常通道不能推出零未捕获异常。
export function assessTrialAudit(audit, consoleMessages, pageErrors) {
  const issues = [...audit.issues];
  const consoleErrors = consoleMessages.filter(row => row.level === 'error' || row.level === 3);
  const add = (type, message) => issues.push({ type, message, selector: 'html', framePath: [] });
  for (const row of consoleErrors) add('console-error', row.message);
  if (!Array.isArray(pageErrors)) add('page-errors-unobserved', '驱动未独立采集未捕获异常');
  else for (const entry of pageErrors) add('page-error', entry.message ?? String(entry));
  return { ...audit, issues, consoleMessages, consoleErrors, pageErrors: pageErrors ?? null,
    passed: audit.ok === true && issues.length === 0 };
}
