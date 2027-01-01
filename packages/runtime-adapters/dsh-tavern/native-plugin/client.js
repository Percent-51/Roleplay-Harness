window.__ModuleLoader__.load({
  id: '@world-runtime/dsh-tavern-native-bridge',
  factory: require => {
    const tavern = require('dsh-tavern-plugin');
    return {
      inject: ['sessions', 'uiWorkspace', 'betterSidebar', 'connection'],
      apply(ctx) {
        const ticket = new URLSearchParams(location.hash.slice(1)).get('harness-view');
        if (!ticket) return;
        const documentId = crypto.randomUUID();
        let disposed = false;
        let editingIdentity = null;
        ctx.effect(() => () => { disposed = true; });
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const pending = new Set();
        const logicalRequests = new Set();
        const observerKey = Symbol.for('roleplay-harness.native-rpc-observer');
        const previousObserver = window[observerKey];
        const logicalObserver = event => {
          if (event.phase === 'begin') logicalRequests.add(event.id);
          else if (event.phase === 'end') logicalRequests.delete(event.id);
          previousObserver?.(event);
        };
        window[observerKey] = logicalObserver;
        ctx.effect(() => () => { if (window[observerKey] === logicalObserver) window[observerKey] = previousObserver; });
        let saveObserver = null;
        const dirtySettings = new Map();
        const settingsFailures = new Map();
        let editSequence = 0;
        const saveMethods = new Map([['保存字段', 'updateCard'], ['保存世界书', 'updateWorldBook'], ['保存此条目', 'updatePresetEntry'], ['保存此正则', 'updatePresetRegex'], ['保存压缩设置', 'updateTavernSettings']]);
        const visible = node => Boolean(node.getClientRects().length);
        const settingsInput = event => {
          const node = event.target;
          if (!node.matches?.('input,textarea,select,[contenteditable="true"]') || node.closest('[class*="dsh-tavern"], [data-composer-seat]') || !node.closest('[class*="_options"]')) return;
          dirtySettings.set(node, ++editSequence);
        };
        document.addEventListener('input', settingsInput, true);
        document.addEventListener('change', settingsInput, true);
        ctx.effect(() => () => { document.removeEventListener('input', settingsInput, true); document.removeEventListener('change', settingsInput, true); });
        // Observe only completion metadata. Never inspect Remote arguments or credential values.
        const carrier = ctx.get('connection').rpc;
        const originalCall = carrier.call;
        const observedCall = function (namespace, endpoint) {
          const promise = originalCall.apply(this, arguments);
          if (namespace === '/api' && /^(settings\/(update|replace|mutate)|credentials\/(set|unset))$/.test(endpoint)) {
            const snapshot = new Map(dirtySettings);
            const observed = Promise.resolve(promise).then(value => {
              if (value?.ok !== true) {
                settingsFailures.set(endpoint, value?.error?.message || '原生设置写入失败');
                return { ok: false, value };
              }
              settingsFailures.delete(endpoint);
              for (const [node, version] of snapshot) {
                // A provider card remains dirty until its complete apply (including credential write) closes it.
                const editor = node.closest('[class*="_editor"],[class*="_addBlock"]');
                if (!editor && dirtySettings.get(node) === version) dirtySettings.delete(node);
              }
              return { ok: true, value };
            }, error => { settingsFailures.set(endpoint, error.message); return { ok: false, value: { error: error.message } }; });
            pending.add(observed); observed.finally(() => pending.delete(observed));
          }
          return promise;
        };
        carrier.call = observedCall;
        ctx.effect(() => () => { if (carrier.call === observedCall) carrier.call = originalCall; });
        const originalFetch = window.fetch;
        const observedFetch = function (input, options) {
          const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
          const method = String(options?.method || input?.method || 'GET').toUpperCase();
          const promise = originalFetch.apply(this, arguments);
          if (url.origin === location.origin && method === 'POST' && url.pathname.startsWith('/api/dsh-tavern/')) {
            const observed = promise.then(async response => {
              const value = await response.clone().json();
              return { path: url.pathname, ok: response.ok && value.ok === true, value };
            }, error => ({ path: url.pathname, ok: false, value: { error: error.message } })).catch(error => ({ path: url.pathname, ok: false, value: { error: error.message } }));
            pending.add(observed); observed.finally(() => pending.delete(observed));
            if (saveObserver) saveObserver(url.pathname, observed);
          }
          return promise;
        };
        window.fetch = observedFetch;
        ctx.effect(() => () => { if (window.fetch === observedFetch) window.fetch = originalFetch; });
        const failSave = item => Object.assign(new Error(typeof item.value?.error === 'string' ? item.value.error : item.value?.error?.message || '原生保存未成功'), { code: item.value?.errorCode || item.value?.error?.code || 'DSHT_NATIVE_SAVE' });
        async function drain() {
          const until = Date.now() + 20000;
          while (logicalRequests.size) {
            if (Date.now() >= until) throw Object.assign(new Error('原生动作仍在进行，请稍后重试关闭'), { code: 'DSHT_NATIVE_SAVE_PENDING' });
            await sleep(50);
          }
          while (pending.size) {
            const results = await Promise.all([...pending]);
            const failed = results.find(item => !item.ok);
            if (failed) throw failSave(failed);
          }
        }
        async function settleNativeSave() {
          const end = Date.now() + 15000;
          // Native rpc retries transient HTTP failures while its React busy state remains set.
          // A gap between individual fetches is not the logical save boundary.
          while (logicalRequests.size || [...document.querySelectorAll('button')].some(node => visible(node) && /^(保存中[.…]*|保存世界书中[.…]*)$/.test(node.textContent.trim()))) {
            if (Date.now() >= end) throw Object.assign(new Error('原生保存仍在进行，请稍后重试关闭'), { code: 'DSHT_NATIVE_SAVE_PENDING' });
            await sleep(50);
          }
        }
        async function saveEditors() {
          await settleNativeSave();
          await drain();
          for (const button of [...document.querySelectorAll('button')].filter(node => visible(node) && saveMethods.has(node.textContent.trim()))) {
            if (!button.isConnected) continue;
            const label = button.textContent.trim();
            // Native preset controls are disabled exactly when their row has no draft.
            if (button.disabled && /^保存此/.test(label)) continue;
            if (button.disabled) throw Object.assign(new Error('原生编辑器仍在保存，请稍后重试关闭'), { code: 'DSHT_NATIVE_SAVE_PENDING' });
            const attempts = [];
            saveObserver = (path, promise) => { if (path === `/api/dsh-tavern/${saveMethods.get(label)}`) attempts.push(promise); };
            try {
              button.click();
              await sleep(75);
              await settleNativeSave();
              if (!attempts.length) throw Object.assign(new Error(`未收到原生${label}请求`), { code: 'DSHT_NATIVE_SAVE' });
              const results = await Promise.all(attempts);
              if (!results.at(-1).ok) throw failSave(results.at(-1));
              await drain();
            } finally { saveObserver = null; }
          }
          for (const node of dirtySettings.keys()) if (!node.isConnected) dirtySettings.delete(node);
          if (dirtySettings.size || settingsFailures.size) throw Object.assign(new Error(settingsFailures.values().next().value || '原生设置仍有未应用的输入，请先在设置页应用后再关闭'), { code: 'DSHT_UNAPPLIED_SETTINGS' });
        }
        async function rpc(method, args) {
          const response = await fetch(`/api/dsh-tavern/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) });
          const value = await response.json();
          if (!response.ok || value.ok !== true) throw Object.assign(new Error(typeof value.error === 'string' ? value.error : value.error?.message || `Native HTTP ${response.status}`), { code: value.code || 'DSHT_NATIVE' });
          return value;
        }
        async function control(method, input = {}) {
          const response = await fetch('/api/roleplay-harness-native', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, ...input, ticket, documentId }) });
          const value = await response.json();
          if (!response.ok || value.ok !== true) throw Object.assign(new Error(value.error?.message || `Bridge HTTP ${response.status}`), { code: value.error?.code || 'DSHT_BRIDGE' });
          return value.value;
        }
        const sessions = ctx.get('sessions'), workspace = ctx.get('uiWorkspace');
        const compat = tavern.createSessionCompat(sessions, workspace);
        async function prepareOpening(command) {
          const hook = tavern.managedOpening;
          const until = Date.now() + 15000;
          while (!hook?.ready() && Date.now() < until) await sleep(50);
          if (!hook?.ready()) throw Object.assign(new Error('原生开局准备入口尚未挂载'), { code: 'DSHT_OPENING_NOT_READY' });
          let settled = false;
          const closeRequests = new Set();
          const opening = hook.open({ cardPath: command.workId, reservedSessionId: command.nativeSessionId });
          void opening.then(() => { settled = true; }, () => { settled = true; });
          while (!settled && !disposed) {
            await sleep(100);
            const { command: current } = await control('poll');
            if (current?.kind === 'close' && !closeRequests.has(current.id)) {
              closeRequests.add(current.id);
              if (!window.confirm('本次开局尚未完成。放弃本页未提交的选项并关闭？已保存的原生会话仍保留。')) {
                await control('acknowledge', { commandId: current.id, error: { code: 'DSHT_OPENING_PENDING', message: '开局选项尚未提交；请完成开局或在原生界面明确放弃后再关闭' } });
                continue;
              }
              try { hook.cancel(command.workId); }
              catch (error) { if (error.code !== 'DSHT_OPENING_BUSY') throw error; }
            }
          }
          const result = await opening;
          if (result.status === 'cancelled') throw Object.assign(new Error('玩家已放弃本次原生开局；预留会话保留，可保存关闭后返回作品库'), { code: 'DSHT_OPENING_CANCELLED' });
          if (result.status !== 'opened' || result.cardPath !== command.workId || result.sessionId !== command.nativeSessionId) throw Object.assign(new Error('原生开局返回身份不匹配'), { code: 'DSHT_VIEW_IDENTITY' });
        }
        async function execute(command) {
          const identity = { workId: command.workId, nativeSessionId: command.nativeSessionId };
          if (command.kind === 'locate') {
            if (command.intent === 'manager') return identity;
            if (command.intent === 'cancelled') throw Object.assign(new Error('本次原生开局已放弃，请保存关闭后返回作品库'), { code: 'DSHT_OPENING_CANCELLED' });
            let records = await rpc('listSessions');
            let record = records.sessions?.find(row => row.sessionId === command.nativeSessionId);
            const preparation = command.intent !== 'edit' && await rpc('getManagedOpening', { sessionId: command.nativeSessionId });
            if ((command.intent === 'new' && !record) || preparation?.pending) {
              await prepareOpening(command);
              records = await rpc('listSessions');
              record = records.sessions?.find(row => row.sessionId === command.nativeSessionId);
            }
            if (!record || record.cardPath !== command.workId) throw Object.assign(new Error('原生会话与目标作品不匹配'), { code: 'DSHT_VIEW_IDENTITY' });
            if (command.intent === 'edit' && record.mode !== 'card') throw Object.assign(new Error('目标不是原生卡片工作台会话'), { code: 'DSHT_VIEW_IDENTITY' });
            await sessions.refresh();
            await compat.open(command.nativeSessionId);
            const end = Date.now() + 15000;
            while (tavern.tavernMainSessionId(sessions) !== command.nativeSessionId && Date.now() < end) await sleep(50);
            if (tavern.tavernMainSessionId(sessions) !== command.nativeSessionId) throw Object.assign(new Error('原生主视图未定位目标会话'), { code: 'DSHT_NAVIGATION' });
            window.dispatchEvent(new CustomEvent('dsh-tavern-session-changed', { detail: { sessionId: command.nativeSessionId } }));
            await rpc('getSession', { sessionId: command.nativeSessionId });
            if (command.intent === 'edit') {
              const end = Date.now() + 15000;
              for (;;) {
                try {
                  ctx.get('betterSidebar').openTab({ type: 'dsh-tavern:cards', meta: { cardPath: command.workId } }, { sessionId: command.nativeSessionId });
                  break;
                } catch (error) {
                  if (!/sidebarRight: no session surface is mounted/.test(error.message) || Date.now() >= end) throw error;
                  await sleep(100);
                }
              }
              const filename = command.workId.split('/').pop();
              while (![...document.querySelectorAll('.dsh-tavern-card-detail .dsh-tavern-question-sub')].some(node => node.textContent.trim() === filename) && Date.now() < end) await sleep(100);
              if (![...document.querySelectorAll('.dsh-tavern-card-detail .dsh-tavern-question-sub')].some(node => node.textContent.trim() === filename)) throw Object.assign(new Error('指定人物卡字段编辑器尚未显示'), { code: 'DSHT_EDITOR' });
              const hook = tavern.managedWorkbench;
              const target = { cardPath: command.workId, sessionId: command.nativeSessionId };
              while (!hook?.ready(target) && Date.now() < end) await sleep(50);
              if (!hook?.ready(target)) throw Object.assign(new Error('原生卡片Agent工作台尚未挂载'), { code: 'DSHT_EDITOR' });
              const opened = await hook.open(target);
              if (opened.status !== 'opened' || opened.cardPath !== target.cardPath || opened.sessionId !== target.sessionId) throw Object.assign(new Error('原生编辑任务身份不匹配'), { code: 'DSHT_VIEW_IDENTITY' });
              editingIdentity = target;
            }
            return identity;
          }
          if (command.kind === 'close') {
            if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
            const hasDraft = () => [...document.querySelectorAll('[data-composer-seat] textarea, [data-composer-seat] [contenteditable="true"]')]
              .find(node => node.getClientRects().length && String(node.value ?? node.textContent ?? '').trim());
            if (editingIdentity && hasDraft()) {
              try { await tavern.managedWorkbench.clear(editingIdentity); }
              catch (error) {
                if (error.code !== 'DSHT_WORKBENCH_DRAFT_DIRTY') throw error;
                throw Object.assign(new Error('原生编辑输入已修改，请先发送或清空后保存关闭'), { code: 'DSHT_UNSENT_INPUT' });
              }
              await sleep(50);
            }
            const draft = [...document.querySelectorAll('[data-composer-seat] textarea, [data-composer-seat] [contenteditable="true"]')]
              .find(node => node.getClientRects().length && String(node.value ?? node.textContent ?? '').trim());
            if (draft) throw Object.assign(new Error('原生输入框仍有未发送内容，请先发送或清空后保存关闭'), { code: 'DSHT_UNSENT_INPUT' });
            await saveEditors();
            const until = Date.now() + 20000;
            const nativeIds = command.intent === 'manager' ? (await rpc('listSessions')).sessions.map(row => row.sessionId) : [command.nativeSessionId];
            for (const nativeSessionId of nativeIds) for (;;) {
              const { activity } = await rpc('getSessionActivity', { sessionId: nativeSessionId });
              const operationIds = [activity?.operationId, activity?.director?.operationId].filter(Boolean);
              if (!activity?.busy && activity?.phase !== 'pending' && !activity?.director?.busy) break;
              if (!operationIds.length || Date.now() >= until) throw Object.assign(new Error('原生后台任务尚未停止，保留界面后可重试'), { code: 'DSHT_BACKGROUND_BUSY' });
              for (const operationId of new Set(operationIds)) await rpc('stopBackground', { sessionId: nativeSessionId, operationId });
              await sleep(100);
            }
            await drain();
            await control('flush', { nativeSessionId: command.nativeSessionId, commandId: command.id });
            await control('authorizeDetach', { commandId: command.id });
            await workspace.clearMain();
            if (editingIdentity) { tavern.managedWorkbench.forget(editingIdentity); editingIdentity = null; }
            if (command.nativeSessionId && tavern.tavernMainSessionId(sessions) === command.nativeSessionId) throw Object.assign(new Error('原生会话未脱离主视图'), { code: 'DSHT_DETACH' });
            return identity;
          }
          throw new Error('Unknown native bridge command');
        }
        void (async () => {
          await control('attach');
          const seen = new Set();
          while (!disposed) {
            const { command } = await control('poll');
            if (command && !seen.has(command.id)) {
              seen.add(command.id);
              let result, error;
              try { result = await execute(command); }
              catch (failure) { error = { code: failure.code || 'DSHT_BROWSER', message: failure.message }; }
              try {
                await control('acknowledge', { commandId: command.id, result, error });
                if (command.kind === 'close' && !error) disposed = true;
              } catch (failure) {
                if (failure.code !== 'DSHT_STALE_DOCUMENT') throw failure;
                // A timed-out command may finish late. Keep serving a retry only if this document still owns the view.
                await control('poll');
              }
            }
            await sleep(150);
          }
        })().catch(error => {
          if (!disposed) console.error('dsh-tavern managed navigation:', error.code, error.message);
        });
      },
    };
  },
});
