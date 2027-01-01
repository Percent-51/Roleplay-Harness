import assert from 'node:assert/strict';

/** 对现役完整 entry 作有限根修；不以早期维护稿覆盖安装图。 */
export function projectDesktopForegroundServiceReady(source) {
  assert.equal(typeof source, 'string');
  const edits = [
    [
      'startup, foregroundTask, stopPromise, clientTree,',
      'startup, foregroundTask, foregroundInjection, foregroundStarted = false, stopPromise, clientTree,',
    ],
    [
      '            if (injection) await injection.dispose();',
      '            if (foregroundInjection) await foregroundInjection.dispose();\n            if (injection) await injection.dispose();',
    ],
    [
      "      foregroundTask = (async () => {\n        state = 'mounting-front';",
      "      let onForegroundAbort;\n      foregroundTask = new Promise((resolve, reject) => {\n        const signal = storageStartupAbort.signal;\n        onForegroundAbort = () => reject(signal.reason);\n        signal.addEventListener('abort', onForegroundAbort, { once: true });\n        foregroundInjection = ctx.inject(['loader', 'clientModules', 'webServer', 'connection'], scope => {\n          if (retired || foregroundStarted) return;\n          foregroundStarted = true;\n          const mounting = (async () => {\n        state = 'mounting-front';",
    ],
    [
      "          if (!ctx.get(name)) throw fail('DESKTOP_PRODUCT_FOREGROUND_SERVICE', '产品前台缺少原服务：' + name);",
      "          if (!scope.get(name)) throw fail('DESKTOP_PRODUCT_FOREGROUND_SERVICE', '产品前台缺少原服务：' + name);",
    ],
    [
      "        loader = ctx.get('loader');\n        clientTree = await awaitForeground(dependencies.createClientTree(ctx, roots, storageStartupAbort.signal));",
      "        loader = scope.get('loader');\n        clientTree = await awaitForeground(dependencies.createClientTree(scope, roots, storageStartupAbort.signal));",
    ],
    [
      "        resolveForeground({ state: 'foreground-ready' });\n      })();\n      foregroundTask.catch(failure => {",
      "        resolveForeground({ state: 'foreground-ready' });\n          })();\n          mounting.then(resolve, reject);\n        });\n      });\n      foregroundTask.finally(() => storageStartupAbort.signal.removeEventListener('abort', onForegroundAbort)).catch(() => {});\n      foregroundTask.catch(failure => {",
    ],
  ];
  let after = source;
  const changes = [];
  for (const [before, replacement] of edits) {
    const start = after.indexOf(before);
    assert(start >= 0 && after.indexOf(before, start + before.length) === -1, '准确 foreground 前像不符');
    after = after.slice(0, start) + replacement + after.slice(start + before.length);
    changes.push({ before, after: replacement });
  }
  return { source: after, changes };
}
