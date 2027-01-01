import { createStateSubscription, createControlledActionBridge, createSurfaceRegistry } from './custom-ui/index.mjs';
import { compileDisplayTemplate, createDisplayBindingScript, escapeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { renderDeclarativeShellPanels, renderOriginalStatePanels } from '../../compatibility/st-compat/declarative-shell-panels.mjs';
import { mountStAuthorCallbacks } from './st-author-script-bridge.mjs';
import { dispatchAuthorSendTrigger } from '../../compatibility/st-compat/author-commands.mjs';
import { dispatchStCommand } from '../../compatibility/st-compat/slash-commands.mjs';
import { mountStVariableEditor } from './st-variable-editor.mjs';
import { mountStAuthorStateBridge } from './st-author-state-bridge.mjs';
import { createStPanelResourceLoader, mountNativeCardPanel, sizeExistingCardPanel } from './st-card-panel-resources.mjs';
import { mountStAuthorPanel, splitStAuthorPanelDisplay } from './st-author-panel-runtime.mjs';
import { buildStaticDisplayDocument } from './custom-ui/sandboxed-surface.mjs';

function summaryPaths(value, path = [], result = []) {
  for (const [key, item] of Object.entries(value)) {
    if (item && typeof item === 'object' && !Array.isArray(item)) summaryPaths(item, [...path, key], result);
    else if (!Array.isArray(item) && item !== '') result.push([...path, key]);
  }
  return result;
}
function variableSurfaces(values) {
  const paths = summaryPaths(values).sort((a, b) => {
    const rank = path => /^(?:name|hp|maxHp|food|currentTimeStr|currentDay|location|money)$/i.test(path.at(-1)) ? 0 : 1;
    return rank(a) - rank(b);
  }).slice(0, 8);
  const template = compileDisplayTemplate({ initialState: values,
    html: `<dl>${paths.map(path => `<div><dt>${escapeDisplayHtml(path.join('.'))}</dt><dd>{{${path.join('.')}}}</dd></div>`).join('')}</dl>`,
    css: 'dl{margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:16px}dt{font-size:14px;overflow-wrap:anywhere;opacity:.7}dd{margin:4px 0 0;font-size:18px;font-variant-numeric:tabular-nums} @media(max-width:480px){dl{grid-template-columns:1fr}}' });
  return [
    { id: 'st-current-variables', kind: 'hud', title: '当前状态', html: template.html, css: template.css, script: createDisplayBindingScript(template.bindings), actions: [] },
    { id: 'st-variable-inspect', kind: 'panel_stage', title: '完整变量', html: '<pre id="variables" style="white-space:pre-wrap;overflow-wrap:anywhere;padding:16px"></pre>', actions: [],
      script: 'RPH_UI.subscribe(snapshot=>{document.querySelector("#variables").textContent=JSON.stringify(snapshot.values,null,2);});' },
  ];
}

/** Source-ready shell entry: own chrome/composer, existing opaque custom-ui for card content. */
export async function mountStShellPlay({ document: doc, window: win = doc?.defaultView, target, session, onDiagnostic = () => {}, bridge, composer = true, ownsSession = true, onMessageMount } = {}) {
  if (!doc || !target?.append || !session) throw new Error('须提供真实 DOM 插槽与 ST 卡会话');
  const root = doc.createElement('section'); root.dataset.stShellPlay = '';
  const title = doc.createElement('h2'); title.textContent = session.compiled.card.data.name;
  const messages = doc.createElement('div'); messages.dataset.region = 'st-shell-messages';
  const controls = doc.createElement('div'); controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', '作品面板');
  const hudButton = doc.createElement('button'); hudButton.type = 'button'; hudButton.textContent = '当前状态'; hudButton.setAttribute('aria-expanded', 'true');
  const panelButton = doc.createElement('button'); panelButton.type = 'button'; panelButton.textContent = '完整变量';
  controls.append(hudButton, panelButton);
  const hud = doc.createElement('aside'), stage = doc.createElement('aside'), custom = doc.createElement('div');
  hud.dataset.stShellHud = ''; stage.dataset.stShellStage = ''; custom.dataset.stShellCustom = '';
  const form = doc.createElement('form'); form.setAttribute('aria-label', '发送玩家消息');
  const label = doc.createElement('label'); label.textContent = '你的行动';
  const input = doc.createElement('textarea'); input.rows = 3; input.setAttribute('aria-label', '你的行动'); label.append(input);
  const send = doc.createElement('button'); send.type = 'submit'; send.textContent = '发送';
  const notice = doc.createElement('p'); notice.setAttribute('role', 'status');
  const compatibility = doc.createElement('p'); compatibility.dataset.stShellCompatibility = '';
  const pending = session.compiled.pendingRuntime;
  const commandBinding = typeof session.command === 'function' ? { slashCommands: true, dispatchCommand: command => dispatchStCommand(session, command) }
    : typeof session.send === 'function' ? { dispatchCommand: command => dispatchAuthorSendTrigger(session, command) } : {};
  if (session.compiled.authorScripts?.present && !session.compiled.cardUi?.iframe) compatibility.textContent = session.compiled.authorScripts.enabled
    ? '开场按钮使用受限脚本桥；未支持的脚本保留显示并禁用。' : '卡内脚本未启用；按钮保留显示并禁用。';
  else if (!session.compiled.cardUi?.iframe && (pending?.openingScript || pending?.uiScript || pending?.helperScripts)) compatibility.textContent = '正文与变量已接入；卡内脚本须在作品声明与逐卡授权后进入兼容 bridge。';
  form.append(label, send); root.append(title, compatibility, controls, hud, custom, messages, form, notice, stage); target.append(root);
  if (!composer) { form.remove(); notice.remove(); }
  const state = createStateSubscription({ scope: session.scope, readSnapshot: session.readPublicSnapshot,
    subscribeState: session.subscribeState, publicFields: 'host-projected', onDiagnostic });
  const actions = createControlledActionBridge({ scope: session.scope, actions: [], readRevision: () => state.getSnapshot().revision,
    assertAccess: () => false, dispatch: () => { throw new Error('该切片未声明作者写入动作'); }, onDiagnostic });
  let registry, closed = false, sending, panel, panelEditor, unsubscribe, unsubscribeDisplay;
  const handles = [], authorCallbacks = [], rendered = new Map();
  const resources = createStPanelResourceLoader({ document: doc, scope: session.scope, compiled: session.compiled, bridge });
  const panelAudits = [];
  const mountPanel = async ({ target, html, title, enabled = false, trusted = true, height, authorPanel, messageId }) => {
    const loaded = await resources.load(html, { trusted });
    if (closed) throw Object.assign(new Error('原面板已关闭'), { code: 'ST_PANEL_RETIRED' });
    let handle;
    try {
      if (loaded.error) throw loaded.error;
      handle = authorPanel ? await mountStAuthorPanel({ document: doc, target,
        authorPanel: { ...authorPanel, html: loaded.html }, session, messageId,
        libraries: session.compiled.authorPanelLibraries ?? '',
        loadDocument: (url, paths) => resources.loadDocument(url, paths), onDiagnostic })
        : mountStAuthorCallbacks({ document: doc, target, html: loaded.html, title, enabled, height,
          completePanel: true, onDiagnostic, ...commandBinding });
    } catch (error) {
      onDiagnostic(error);
      handle = mountNativeCardPanel({ document: doc, target, title, error, audit: loaded.audit });
    }
    panelAudits.push({ title, audit: [...loaded.audit, ...(handle.audit ?? [])], nativeOnly: !handle.iframe });
    return handle;
  };
  try {
    await state.connect();
    registry = createSurfaceRegistry({ document: doc, window: win, state, actionBridge: actions, onDiagnostic, ...bridge });
    for (const declaration of variableSurfaces(state.getSnapshot().values)) registry.register(declaration);
    handles.push(registry.mount('st-current-variables', hud));
    for (const declaration of session.compiled.surfaces ?? []) {
      registry.register(declaration);
      handles.push(registry.mount(declaration.id, declaration.kind === 'hud' ? hud : declaration.kind === 'panel_stage' ? stage : custom));
    }
    if (session.authorState) {
      const loaded=await resources.load(`<style>${session.authorState.css ?? ''}</style>${session.authorState.html}`,{trusted:true});
      if (closed) throw Object.assign(new Error('原面板已关闭'),{code:'ST_PANEL_RETIRED'});
      if (loaded.error) {
        onDiagnostic(loaded.error);
        const handle=mountNativeCardPanel({document:doc,target:custom,title:session.authorState.title,error:loaded.error,audit:loaded.audit});
        handles.push(handle);authorCallbacks.push(handle);
        panelAudits.push({title:session.authorState.title,audit:loaded.audit,nativeOnly:true});
      } else {
      const authorSession=Object.create(session);
      Object.defineProperty(authorSession,'authorState',{value:{...session.authorState,html:loaded.html,css:''}});
      const original=mountStAuthorStateBridge({document:doc,target:custom,session:authorSession,onDiagnostic});
      let native;
      const releaseSize=sizeExistingCardPanel({document:doc,iframe:original.iframe,onFailure:error=>{
        if (native || closed) return;
        onDiagnostic(error);void original.unmount();
        native=mountNativeCardPanel({document:doc,target:custom,title:session.authorState.title,error});
        panelAudits.push({title:session.authorState.title,audit:[{type:'panel.not-rendered',code:error.code,message:error.message}],nativeOnly:true});
      }});
      const handle={...original,async unmount(){releaseSize();await original.unmount();await native?.unmount();}};
      handles.push(handle);authorCallbacks.push(handle);
      compatibility.textContent='原作者界面已启用；按钮状态按作品映射保存。';
      panelAudits.push({title:session.authorState.title,audit:loaded.audit,nativeOnly:false});
      }
    }
    let renderTail = Promise.resolve();
    let templateIds = [], templateRevision = null, originalPanels = [];
    const render = () => {
      const task = renderTail.then(async () => {
      const snapshot = await session.readSnapshot();
      if (closed) return;
      if (session.compiled.legacy && templateRevision !== snapshot.revision) {
        const display = renderDeclarativeShellPanels(session.compiled, snapshot.state);
        for (const id of templateIds) await registry.unregister(id);
        templateIds = [];
        for (const declaration of display.surfaces) {
          registry.register(declaration); handles.push(registry.mount(declaration.id, custom)); templateIds.push(declaration.id);
        }
        for (const handle of originalPanels) {
          await handle.unmount();
          for (const list of [authorCallbacks, handles]) { const index = list.indexOf(handle); if (index !== -1) list.splice(index, 1); }
        }
        originalPanels = [];
        if (!session.compiled.cardUi?.iframe) for (const declaration of renderOriginalStatePanels(session.compiled, snapshot.state, session.readDisplayMacros?.())) {
          if (declaration.error) {
            const notice = doc.createElement('p'); notice.setAttribute('role', 'status'); notice.textContent = `${declaration.title}：仅原生：${declaration.error.message}`; custom.append(notice);
            onDiagnostic(Object.assign(new Error(declaration.error.message), declaration.error));
            originalPanels.push({ async unmount() { notice.remove(); } }); continue;
          }
          const handle = await mountPanel({ target: custom, html: declaration.html, title: declaration.title,
            enabled: session.compiled.authorScripts?.enabled === true, height: declaration.height });
          handles.push(handle); authorCallbacks.push(handle); originalPanels.push(handle);
          compatibility.textContent = '原状态模板已绑定；未接入的初始化或按钮标为仅原生。';
        }
        templateRevision = snapshot.revision;
      }
      for (const message of snapshot.messages) {
        const view = await session.displayMessage(message);
        if (closed) return;
        const signature = JSON.stringify(view), previous = rendered.get(message.id);
        if (previous?.signature === signature) continue;
        const row = previous?.row ?? doc.createElement('article'); row.dataset.messageId = message.id; row.dataset.role = message.role;
        const speaker = message.role === 'user' ? '你' : session.compiled.card.data.name;
        const id = `st-message-${message.id}`;
        if (previous) {
          await previous.handle.unmount();
          if (!previous.author) await registry.unregister(id);
          for (const list of [handles, authorCallbacks]) { const index = list.indexOf(previous.handle); if (index !== -1) list.splice(index, 1); }
        } else messages.append(row);
        let messageHandle;
        const originalPanel = !session.compiled.cardUi?.iframe && (!!view.authorPanel || !!view.authorScripts || /<style\b|<(?:button|input|select|textarea|canvas)\b/i.test(view.html));
        if (originalPanel) {
          compatibility.textContent = view.authorPanel ? '原作者面板已接入；脚本运行依赖桌面隔离环境与逐卡授权。' : view.authorScripts?.enabled
            ? '开场按钮使用受限脚本桥；未支持的脚本保留显示并禁用。' : '卡内脚本未启用；按钮保留显示并禁用。';
          const handle = await mountPanel({ target: row, html: view.authorPanel?.html ?? view.html,
            authorPanel: view.authorPanel, messageId: message.id,
            enabled: view.authorScripts?.enabled === true, title: speaker,
            trusted: message.id === 'opening' || Boolean(view.authorPanel) || Boolean(view.authorScripts) });
          handles.push(handle); authorCallbacks.push(handle);
          messageHandle = handle;
          if (view.authorPanel) {
            let remainder;
            const extra = [];
            try {
              remainder = splitStAuthorPanelDisplay(view);
            } catch (error) {
              onDiagnostic(error);
              const notice = doc.createElement('p'); notice.setAttribute('role', 'alert'); notice.textContent = `${speaker}：${error.code}：${error.message}`; row.prepend(notice);
              extra.push(() => notice.remove());
              remainder = view.html;
            }
            if (remainder.trim()) {
              const prose = doc.createElement('iframe'); prose.title = `${speaker} · 正文`;
              prose.setAttribute('sandbox', 'allow-scripts'); prose.style.cssText = 'display:block;width:100%;border:0;height:320px';
              const token = win.crypto.randomUUID();
              const resize = event => {
                if (event.source === prose.contentWindow && event.data?.type === 'message-display.resize' && event.data.token === token && Number.isSafeInteger(event.data.height))
                  prose.style.height = `${Math.max(80, event.data.height)}px`;
              };
              prose.srcdoc = buildStaticDisplayDocument({ document: doc, html: remainder, token, nonce: token });
              win.addEventListener('message', resize); row.prepend(prose);
              extra.push(() => { win.removeEventListener('message', resize); prose.remove(); });
            }
            if (extra.length) {
              messageHandle = { ...handle, async unmount() { extra.forEach(remove => remove()); await handle.unmount(); } };
              handles[handles.indexOf(handle)] = messageHandle; authorCallbacks[authorCallbacks.indexOf(handle)] = messageHandle;
            }
          }
        } else {
          registry.register({ id, kind: 'inline_card', title: speaker, html: view.html, actions: [],
            ...(session.compiled.cardUi?.iframe && message.id === 'opening' ? { cardIframe: true } : {}) });
          messageHandle = registry.mount(id, row); handles.push(messageHandle);
        }
        rendered.set(message.id, { row, handle: messageHandle, signature, author: originalPanel, actionTarget: previous?.actionTarget });
        if (previous?.actionTarget) row.append(previous.actionTarget);
        else if (onMessageMount) {
          const actionTarget = doc.createElement('div'); actionTarget.dataset.messageActionSlot = message.id;
          row.append(actionTarget); rendered.get(message.id).actionTarget = actionTarget; onMessageMount(message.id, actionTarget);
        }
      }
      root.dataset.revision = String(snapshot.revision);
      });
      renderTail = task; return task;
    };
    await render();
    unsubscribe = state.subscribe(() => { void render().catch(onDiagnostic); });
    unsubscribeDisplay = session.subscribeDisplay?.(() => { void render().catch(onDiagnostic); });
    hudButton.addEventListener('click', () => { hud.hidden = !hud.hidden; hudButton.setAttribute('aria-expanded', String(!hud.hidden)); });
    panelButton.addEventListener('click', async () => {
      if (panel) { await panel.unmount(); panel = null; panelButton.textContent = '完整变量'; return; }
      panel = registry.mount('st-variable-inspect', stage, { onClose: () => { void panelEditor?.unmount(); panelEditor = null; panel = null; panelButton.textContent = '完整变量'; } });
      if (typeof session.editState === 'function' && session.supportsStateEdit !== false) {
        const inspector = panel, editor = mountStVariableEditor({ document: doc, target: inspector.element, session, onDiagnostic });
        panelEditor = editor;
        panel = { ...inspector, async unmount() { await editor.unmount(); await inspector.unmount(); } };
      }
      panelButton.textContent = '关闭完整变量';
    });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (closed || sending || !input.value.trim()) return;
      const text = input.value; send.disabled = true; notice.textContent = '正在生成…';
      sending = (async () => {
        try {
          await session.send(text); await render(); if (closed) return;
          if (input.value === text) input.value = ''; notice.textContent = '已提交';
        } catch (error) { onDiagnostic(error); if (!closed) notice.textContent = `${error.code ?? 'ST_SEND_FAILED'}：${error.message}`; }
        finally { sending = null; if (!closed) send.disabled = false; }
      })();
    });
    return Object.freeze({ element: root, input, form, registry, state, authorCallbacks, panelAudits,
      async close() {
        if (closed) return; closed = true; unsubscribe?.(); unsubscribeDisplay?.();
        if (ownsSession) await session.close();
        await panel?.unmount();
        await Promise.all(authorCallbacks.map(handle => handle.unmount()));
        await resources.close();
        await registry.dispose(); await actions.retire(); state.dispose(); await sending; root.remove();
      } });
  } catch (error) { closed = true; unsubscribe?.(); unsubscribeDisplay?.(); await resources.close(); await Promise.all(authorCallbacks.map(handle => handle.unmount())); await registry?.dispose(); await actions.retire(); state.dispose(); root.remove(); throw error; }
}
