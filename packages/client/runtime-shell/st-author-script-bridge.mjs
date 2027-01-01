import { compileAuthorCallback, runAuthorCallback } from '../../compatibility/st-compat/author-callbacks.mjs';
import { safeDisplayCss } from '../../compatibility/play-display-regex.mjs';
import { buildSandboxDocument } from './custom-ui/sandboxed-surface.mjs';
import { compileAuthorCommandCallback, compileAuthorSlashRewrite, applyAuthorSlashRewrite } from '../../compatibility/st-compat/author-commands.mjs';
import { staticDisplayControlAction, resolveStaticDisplayPlan } from '../../compatibility/static-display-actions.mjs';
import { safePanelCss, panelSizeRuntime } from './st-card-panel-resources.mjs';

const tags = new Set('section article main aside header footer nav div span p strong b em i u s small mark h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption blockquote pre code br hr a img details summary button input label textarea select optgroup option fieldset legend output progress meter'.split(' '));
const remove = 'script,iframe,object,embed,svg,math,template,noscript,meta,link,base';
const error = detail => Object.assign(new Error(`该脚本未支持：${detail}`), { code: 'ST_AUTHOR_SCRIPT_UNSUPPORTED' });
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');

/** Browser CSS parser keeps layout rules while removing resource-bearing declarations/imports. */
export function sanitizeAuthorCallbackCss(doc, css) {
  try { return safeDisplayCss(css); } catch { /* Parse individual rules rather than discarding the whole original layout. */ }
  const sheet = new doc.defaultView.CSSStyleSheet(); sheet.replaceSync(css);
  const clean = container => {
    for (let i = container.cssRules.length - 1; i >= 0; i--) {
      const rule = container.cssRules[i];
      if (/^@(?:import|font-face|namespace|charset)\b/i.test(rule.cssText)) { container.deleteRule(i); continue; }
      if (rule.style) for (const name of [...rule.style]) {
        try { safeDisplayCss(rule.style.getPropertyValue(name)); } catch { rule.style.removeProperty(name); }
      }
      if (rule.cssRules) clean(rule);
      try { safeDisplayCss(rule.cssText); } catch { container.deleteRule(i); }
    }
  };
  clean(sheet); return safeDisplayCss([...sheet.cssRules].map(rule => rule.cssText).join('\n'));
}

/** Sanitize before any content enters a live document; inline source becomes data, never an event attribute. */
export function prepareAuthorCallbackSurface({ document: doc, html, enabled = false, allowCommands = false, slashCommands = false, completePanel = false, onDiagnostic = () => {} }) {
  const template = doc.createElement('template'); template.innerHTML = html;
  const callbacks = [], audit = [];
  if (completePanel) {
    for (const node of template.content.querySelectorAll('script,iframe,object,embed,svg,math,template,noscript,link,base')) {
      if (node.localName === 'script' && !node.hasAttribute('src')) { audit.push({ type: 'source-script.not-executed' }); continue; }
      throw Object.assign(error(`面板依赖未接入的 ${node.localName}`), { code: 'ST_PANEL_UNSUPPORTED' });
    }
  }
  for (const node of template.content.querySelectorAll(remove)) node.remove();
  for (const node of template.content.querySelectorAll('title')) node.remove();
  for (const node of [...template.content.querySelectorAll('*')]) {
    if (node.localName === 'style') {
      if (completePanel) node.textContent = safePanelCss(node.textContent);
      else try { node.textContent = sanitizeAuthorCallbackCss(doc, node.textContent); } catch (cause) { node.remove(); onDiagnostic(cause); }
      continue;
    }
    if (['html', 'head', 'body', 'form'].includes(node.localName)) { node.replaceWith(...node.childNodes); continue; }
    if (!tags.has(node.localName)) {
      if (completePanel) throw Object.assign(error(`面板标签 ${node.localName} 未支持`), { code: 'ST_PANEL_UNSUPPORTED' });
      node.replaceWith(...node.childNodes); continue;
    }
    const source = node.getAttribute('onclick');
    // Disable unsupported callback controls explicitly, including non-button authors' clickable elements.
    const hasCallback = source !== null || [...node.attributes].some(attr => /^on/i.test(attr.name));
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase(), value = attr.value;
      const keep = /^(?:id|class|title|role|tabindex|aria-[\w-]+|data-[\w-]+|name|label|for|value|checked|selected|disabled|readonly|required|multiple|placeholder|open|rows|cols|colspan|rowspan|alt|width|height|maxlength|min|max|step)$/.test(name);
      if (keep) continue;
      if (name === 'style') {
        if (completePanel) { safePanelCss(value); continue; }
        try { safeDisplayCss(value); continue; } catch { /* Drop untrusted CSS. */ }
      }
      if (name === 'href' && node.localName === 'a' && /^#[\w-]*$/.test(value)) continue;
      if (name === 'src' && node.localName === 'img' && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=]+$/i.test(value)) continue;
      if (completePanel && name === 'src' && node.localName === 'img' && /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)[,;]/i.test(value)) continue;
      if (completePanel && /^(?:src|srcset|poster)$/.test(name)) throw Object.assign(error(`面板资源 ${name} 未加载`), { code: 'ST_PANEL_RESOURCE' });
      if (name === 'type' && node.localName === 'input' && /^(?:text|number|radio|checkbox|range|hidden)$/.test(value)) continue;
      if (completePanel && name === 'type' && node.localName === 'input') throw Object.assign(error(`面板输入类型 ${value} 未支持`), { code: 'ST_PANEL_UNSUPPORTED' });
      node.removeAttribute(attr.name);
    }
    if (node.localName === 'button') node.type = 'button';
    const declaredControl = node.hasAttribute('data-slash') || node.hasAttribute('data-prompt') ||
      [...node.attributes].some(attr => /^data-choice(?:-|$)/.test(attr.name));
    if (!hasCallback && node.localName !== 'button' && !declaredControl) continue;
    const id = `author-click-${callbacks.length}`; node.dataset.stAuthorCallback = id;
    let plan = null, failure = null;
    if (enabled) {
      try {
        if (source === null) {
          // A declared data-slash / data-choice control carries its own closed
          // plan; no author code runs. Unmarked buttons still need a callback.
          plan = staticBridgePlan(staticDisplayControlAction({
            attributes: Object.fromEntries([...node.attributes].map(attr => [attr.name, attr.value])),
          }), node, { slashCommands, allowCommands });
          if (!plan) throw error('按钮依赖未接入的初始化或事件绑定');
        } else try { plan = compileAuthorCallback(source); }
        catch (cause) {
          if (!allowCommands) throw cause;
          try { plan = compileAuthorCommandCallback(source, { slashCommands }); }
          catch (next) {
            // AU06 rewrites data-slash per click before sending; the rewrite is
            // closed syntax and still needs the declared command as its base.
            const rewrite = compileAuthorSlashRewrite(source);
            const attributes = Object.fromEntries([...node.attributes].map(attr => [attr.name, attr.value]));
            if (rewrite && node.hasAttribute('data-slash')) {
              plan = { kind: slashCommands ? 'st-command' : 'send-trigger', attribute: 'data-slash', rewrite };
            } else {
              // AU01/AU05/AU07 wrap the send in try/catch or typeof guards the
              // command compiler does not model. The same source still reduces
              // to a closed data plan; a whole command stays whole so the host
              // parser reports its own syntax error instead of a silent draft.
              plan = staticBridgePlan(staticDisplayControlAction({ attributes, source }), node,
                { slashCommands, allowCommands });
              if (!plan) throw next;
            }
          }
        }
      }
      catch (cause) { failure = cause; onDiagnostic(cause); }
    }
    const notice = doc.createElement('span'); notice.id = `${id}-status`; notice.setAttribute('role', 'status'); notice.dataset.stAuthorStatus = id;
    notice.textContent = enabled ? plan ? '' : '仅原生：该脚本未支持，需回原环境' : '卡内脚本未启用';
    node.setAttribute('aria-describedby', notice.id); node.after(notice);
    if (!plan) { node.setAttribute('disabled', ''); node.setAttribute('aria-disabled', 'true'); }
    else if (!node.matches('button,input,textarea,select,a[href],summary')) { node.setAttribute('role', 'button'); node.setAttribute('tabindex', '0'); }
    callbacks.push({ id, plan, enabled: !!plan, error: failure ? { code: failure.code, message: failure.message } : null });
  }
  return { html: template.innerHTML, callbacks, audit };
}

/** Map a static-display plan to the bridge's wire kinds; no new compiler. */
/**
 * Map a static-display plan to the bridge's wire kinds. Commands without a
 * per-click rewrite are resolved now against the real node, so the frame needs
 * no evaluator and the whole string reaches the host parser unchanged.
 */
function staticBridgePlan(plan, node, { slashCommands = false, allowCommands = false } = {}) {
  if (!plan) return null;
  if (plan.kind === 'draft') {
    if (typeof plan.text === 'string') return { kind: 'draft-fixed', text: plan.text };
    // A plain `label.trim()` is read at click time; anything composed is
    // resolved now so the frame carries the exact text the author built.
    if (plan.expr?.call === 'trim' && plan.expr.base?.element) return { kind: 'element-text', textSource: 'textContent' };
    const text = resolveStaticDisplayPlan(plan, { element: node })?.text;
    return typeof text === 'string' ? { kind: 'draft-fixed', text } : null;
  }
  if (plan.kind !== 'command' || !allowCommands) return null;
  const kind = slashCommands ? 'st-command' : 'send-trigger';
  if (plan.attribute) return { kind, attribute: plan.attribute, ...(plan.rewrite ? { rewrite: plan.rewrite } : {}) };
  const command = typeof plan.command === 'string' ? plan.command : resolveStaticDisplayPlan(plan, { element: node })?.command;
  return typeof command === 'string' ? { kind, command } : null;
}

function callbackRuntime(callbacks, execute, token, rewrite) {
  const result = data => parent.postMessage({ type: 'st.author-callback-result', token, ...data }, '*');
  let sequence = 0; const pending = new Map();
  window.addEventListener('message', ({ source, data }) => {
    if (source !== parent || data?.token !== token || !['st.author-command-result', 'st.author-draft-result'].includes(data.type)) return;
    const row = pending.get(data.requestId); if (!row) return; pending.delete(data.requestId);
    row.node.disabled = false;
    if (data.type === 'st.author-draft-result') {
      row.notice.textContent = data.result.status === 'applied' ? '已填入草稿，发送前可编辑' : `${data.result.error.code}：${data.result.error.message}`;
      return;
    }
    const receipt = data.result.receipt;
    row.notice.textContent = data.result.status === 'applied'
      ? receipt.notification ? receipt.notification.text : receipt.generated === false ? '已追加玩家消息（未生成）' : '已生成下一楼'
      : `${data.result.error.code}：${data.result.error.message}`;
  });
  const attach = () => {
    for (const callback of callbacks) {
      const node = document.querySelector(`[data-st-author-callback="${callback.id}"]`);
      const notice = document.querySelector(`[data-st-author-status="${callback.id}"]`);
      if (!node || !callback.enabled) continue;
      if (node.getAttribute('role') === 'button' && !node.matches('button,input')) node.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); node.click(); }
      });
      node.addEventListener('click', event => {
        event.preventDefault();
        try {
          if (callback.plan.kind === 'element-text' || callback.plan.kind === 'draft-fixed') {
            if ([...pending.values()].some(row => row.node === node)) return;
            const requestId = `${callback.id}:${++sequence}`,
              text = callback.plan.kind === 'draft-fixed' ? callback.plan.text : (node.textContent || '').trim();
            node.disabled = true; notice.textContent = '正在填入草稿…'; pending.set(requestId, { node, notice });
            parent.postMessage({ type: 'st.author-draft', token, requestId, callbackId: callback.id, text }, '*'); return;
          }
          if (['send-trigger', 'st-command'].includes(callback.plan.kind)) {
            if ([...pending.values()].some(row => row.node === node)) return;
            const requestId = `${callback.id}:${++sequence}`;
            const command = callback.plan.attribute
              ? rewrite(callback.plan.rewrite, node.getAttribute(callback.plan.attribute)) : callback.plan.command;
            node.disabled = true; notice.textContent = '正在执行命令…'; pending.set(requestId, { node, notice });
            parent.postMessage({ type: 'st.author-command', token, requestId, callbackId: callback.id, command }, '*'); return;
          }
          const changes = execute(callback.plan, { document, element: node, event });
          notice.textContent = '按钮已执行'; result({ status: 'applied', callbackId: callback.id, changes });
        } catch (cause) {
          node.setAttribute('disabled', ''); node.setAttribute('aria-disabled', 'true'); notice.textContent = '仅原生：该脚本未支持';
          result({ status: 'unsupported', callbackId: callback.id, changes: [], error: { code: cause.code, message: cause.message } });
        }
      });
    }
    // Non-button clickable elements with failed/default-off callbacks must not follow links or labels.
    document.addEventListener('click', event => {
      if (event.target.closest?.('[data-st-author-callback][aria-disabled="true"]')) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach, { once: true }); else attach();
}

/** Default draft target: the play composer already in this document, or the ST panel input. */
export function fillAuthorDraft(doc, text) {
  const box = doc.querySelector('form[aria-label="发送玩家消息"] textarea, #send_textarea, #island-textarea, #mrp-input');
  if (!box || box.disabled || box.readOnly) return false;
  const setter = Object.getOwnPropertyDescriptor(doc.defaultView.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(box, text); box.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true })); box.focus();
  return true;
}

export function mountStAuthorCallbacks({ document: doc, target, html, enabled = false, title, dispatchCommand, fillDraft = text => fillAuthorDraft(doc, text), slashCommands = false, completePanel = false, height, maxHeight = 24000, onDiagnostic = () => {} }) {
  const win = doc.defaultView, bytes = new Uint8Array(16); win.crypto.getRandomValues(bytes);
  const token = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  const prepared = prepareAuthorCallbackSurface({ document: doc, html, enabled, allowCommands: typeof dispatchCommand === 'function', slashCommands, completePanel, onDiagnostic });
  const wrapper = doc.createElement('section'); wrapper.className = 'cu-surface'; wrapper.dataset.kind = 'inline_card'; wrapper.dataset.stAuthorBridge = '';
  const iframe = doc.createElement('iframe'); iframe.title = title; iframe.setAttribute('sandbox', 'allow-scripts'); iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
  iframe.style.cssText = `display:block;width:100%;border:0;height:${height ?? 80}px`;
  let lastResult = null, retired = false; const commandRequests = new Set(), tasks = new Set();
  const receive = event => {
    if (retired || event.origin !== 'null' || event.source !== iframe.contentWindow || event.data?.token !== token) return;
    if (event.data.type === 'st.panel-size') {
      if (height === undefined && Number.isSafeInteger(event.data.height) && event.data.height > 0)
        iframe.style.height = `${Math.max(80, Math.min(maxHeight, event.data.height))}px`;
      return;
    }
    if (event.data.type === 'st.author-draft') {
      const data = event.data, callback = prepared.callbacks.find(row => row.id === data.callbackId && row.enabled && ['element-text', 'draft-fixed'].includes(row.plan.kind));
      if (!callback || typeof data.requestId !== 'string' || commandRequests.has(data.requestId) || typeof data.text !== 'string' ||
        !data.text.trim() || typeof fillDraft !== 'function') return;
      commandRequests.add(data.requestId);
      const task = Promise.resolve().then(() => fillDraft(data.text.trim())).then(applied => {
        if (applied !== true) throw Object.assign(new Error('当前宿主没有可填入的草稿框'), { code: 'ST_DRAFT_UNAVAILABLE' });
        return { status: 'applied', callbackId: data.callbackId, changes: [], receipt: { pipe: '', generated: false, appended: false } };
      }).catch(cause => {
        onDiagnostic(cause); return { status: 'failed', callbackId: data.callbackId, changes: [], error: { code: cause.code ?? 'ST_DRAFT_FAILED', message: cause.message } };
      }).then(result => {
        lastResult = structuredClone(result);
        if (!retired) iframe.contentWindow.postMessage({ type: 'st.author-draft-result', token, requestId: data.requestId, result }, '*');
      }).finally(() => tasks.delete(task));
      tasks.add(task); return;
    }
    if (event.data.type === 'st.author-command') {
      const data = event.data, callback = prepared.callbacks.find(row => row.id === data.callbackId && row.enabled && ['send-trigger', 'st-command'].includes(row.plan.kind));
      if (!callback || typeof data.requestId !== 'string' || commandRequests.has(data.requestId) ||
        !callback.plan.attribute && data.command !== callback.plan.command) return;
      commandRequests.add(data.requestId);
      const task = Promise.resolve().then(() => { if (retired) throw error('原界面已关闭'); return dispatchCommand(data.command); }).then(receipt => {
        if (receipt?.status !== 'applied') throw Object.assign(new Error('原宿主未确认下一楼'), { code: 'ST_COMMIT_UNCONFIRMED' });
        return { status: 'applied', callbackId: data.callbackId, changes: [], receipt };
      }).catch(cause => {
        onDiagnostic(cause); return { status: 'failed', callbackId: data.callbackId, changes: [], error: { code: cause.code ?? 'ST_AUTHOR_COMMAND_FAILED', message: cause.message } };
      }).then(result => {
        lastResult = structuredClone(result);
        if (!retired) iframe.contentWindow.postMessage({ type: 'st.author-command-result', token, requestId: data.requestId, result }, '*');
      }).finally(() => tasks.delete(task));
      tasks.add(task); return;
    }
    if (event.data.type === 'st.author-callback-result') {
      if (!prepared.callbacks.some(row => row.id === event.data.callbackId && row.enabled) || !['applied', 'unsupported'].includes(event.data.status)) return;
      lastResult = structuredClone({ status: event.data.status, callbackId: event.data.callbackId, changes: event.data.changes, ...(event.data.error ? { error: event.data.error } : {}) });
      if (lastResult.status === 'unsupported') onDiagnostic(Object.assign(new Error(lastResult.error.message), { code: lastResult.error.code }));
    }
  };
  const script = `(${callbackRuntime.toString()})(${json(prepared.callbacks)},${runAuthorCallback.toString()},${json(token)},${applyAuthorSlashRewrite.toString()});(${panelSizeRuntime.toString()})(${json(token)});`;
  iframe.srcdoc = buildSandboxDocument({ document: doc, declaration: { html: prepared.html,
    css: '[data-st-author-status]{display:block;font:14px/1.6 system-ui;padding:4px 0;overflow-wrap:anywhere} [aria-disabled=true]{cursor:not-allowed;opacity:.65} button:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
    script, actions: [] }, nonce: token, token, sessionId: `author-${token}` });
  win.addEventListener('message', receive); wrapper.append(iframe); target.append(wrapper);
  return Object.freeze({ element: wrapper, iframe, callbacks: prepared.callbacks.map(({ id, enabled }) => ({ id, enabled })),
    audit: prepared.audit,
    readResult: () => structuredClone(lastResult),
    async unmount() { if (retired) return; retired = true; win.removeEventListener('message', receive); iframe.removeAttribute('srcdoc'); wrapper.remove(); },
  });
}
