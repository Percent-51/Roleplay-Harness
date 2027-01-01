import { buildOriginalCardUiDocument, templateBindings } from './original-card-ui.mjs';
import { buildStAuthorPanelDocument } from './st-author-panel-runtime.mjs';
import { createMobileIframeAuthorLease } from './mobile-iframe-author-bridge.mjs';
import { clearPanelCaches, openingAssetLease } from './st-panel-memory.mjs';
import { uiError } from './custom-ui/protocol.mjs';
import { trackPreviewRows } from './workshop-preview-rows.mjs';

const owners = new WeakMap();
const authorizationError = () => uiError('CARD_PREVIEW_AUTHORIZATION', '当前作品的面板权限已变化，请重新确认。');
const stale = () => uiError('WORKSHOP_COPY_STALE', '原作或模板版本已变化，请保留输入并重新读取。');
const readOnly = { code: 'CARD_PREVIEW_READ_ONLY', message: '试填不发送消息、调用模型或写入游戏。' };
const blocked = { code: 'CARD_PREVIEW_EXTERNAL_BLOCKED', message: '隔离试填不加载外部资源，依赖它们的内容可能无法显示。' };

// This owner exists for just one trial. It has no connection to the active game,
// original UI storage, resource proxy, chat actions or the editor's text area.
function createTrial(target, template, onDiagnostic, invalidate) {
  const doc = target.ownerDocument, win = doc.defaultView;
  const { declaration, openingPanel } = template;
  const bindings = templateBindings(), owner = {}, frames = new Set();
  let closed = false, footer, updateFor;
  const active = () => !closed && target.isConnected;
  function frame(role, build, snapshot) {
    const opening = role === 'opening';
    const token = win.crypto.randomUUID();
    const iframe = doc.createElement('iframe');
    iframe.title = declaration.title;
    iframe.hidden = opening;
    const html = build(token);
    let complete, fail;
    const ready = new Promise((resolve, reject) => { complete = resolve; fail = reject; });
    const asset = openingAssetLease(owner, win, role, active, undefined, fail, opening ? complete : undefined);
    const receive = data => {
      if (!active()) return;
      if (data.type === 'original-ui:storage' && data.op === 'opening-asset') return asset?.bind(data.port);
      if (data.type === 'st.author-panel' && data.kind === 'ready' && !opening) {
        if (Array.isArray(data.hiddenBindings)) bindings.captureHidden(data.hiddenBindings, snapshot);
        complete();
      } else if (data.type === 'original-ui:error' || data.type === 'st.author-panel' && data.kind === 'error') {
        const code = data.error?.code ?? data.code;
        onDiagnostic(code === 'ST_AUTHOR_PANEL_NETWORK_DENIED' ? blocked :
          uiError('CARD_PREVIEW_SCRIPT', '原面板脚本未完整运行，请核对脚本及其依赖。'));
      } else if (data.type === 'original-ui:resource' || data.type === 'st.author-panel' && data.kind === 'resource') {
        if (data.requestId) lease.deliver({ type: opening ? 'st.author-panel-resource' : 'original-ui:resource-result',
          requestId: data.requestId, error: blocked });
        onDiagnostic(blocked);
      } else if (['original-ui:command', 'original-ui:draft'].includes(data.type) || data.type === 'st.author-panel' && data.kind === 'api') {
        if (data.requestId) lease.deliver({ type: opening ? 'st.author-panel-result' : 'original-ui:result',
          requestId: data.requestId, error: readOnly });
        onDiagnostic(readOnly);
      }
    };
    const lease = createMobileIframeAuthorLease({ iframe, token, html, onMessage: receive, onDiagnostic: invalidate });
    const handle = { lease, close() {
      if (!frames.delete(handle)) return;
      asset?.close(); lease.release(); iframe.remove(); complete();
    } };
    frames.add(handle);
    target.append(iframe);
    const timer = win.setTimeout(() => fail(opening
      ? uiError('CARD_PREVIEW_PROGRAM', '本次开场未交付可用的底栏程序。')
      : uiError('CARD_PREVIEW_NOT_READY', '面板未能在隔离框中启动。')), 12000);
    return ready.finally(() => win.clearTimeout(timer)).then(() => handle);
  }
  function close() {
    closed = true;
    for (const row of frames) row.close();
    clearPanelCaches(owner);
  }
  return {
    async show(snapshot) {
      const patch = footer && active() && updateFor(snapshot);
      if (patch) {
        footer.lease.deliver({ type: 'original-ui:state', snapshot, ...patch });
        return 'updated';
      }
      // Only the dependent page needs a fresh boot. Keep this trial's actual
      // opening transaction until reset, close, invalidation or revocation.
      footer?.close();
      bindings.reset();
      if (openingPanel && !owner.openingProgram) {
        // Run the original initializer, not a guessed database seed. Wait for
        // an actual paired commit before starting the dependent author script.
        owner.openingProgram = { literal: openingPanel.html.slice(...openingPanel.openingProgramRange) };
        const start = await frame('opening', token => buildStAuthorPanelDocument({ document: doc, token,
          authorPanel: openingPanel, snapshot: { revision: 0, state: {}, messages: [] },
          mobile: true, highCompat: true, publishOpening: true }));
        start.close();
        if (!active()) return;
      }
      const identity = { stFooter: true };
      updateFor = trackPreviewRows(bindings, identity);
      footer = await frame('footer', token => buildOriginalCardUiDocument({ document: doc, token, declaration, snapshot,
        identity, localOnly: true, native: false, readOpening: Boolean(openingPanel), displayBindings: bindings }), snapshot);
      return 'mounted';
    },
    close,
  };
}

/** Bind a user-initiated preview to one inspected work, revision and template. */
export function createWorkshopInteractivePreview({ api, target, selection, onDiagnostic = () => {} }) {
  const { scope, templateId, expectedRevision, cardRevision } = structuredClone(selection);
  const win = target.ownerDocument.defaultView;
  if (typeof api.stShell?.onPanelGrantRevoked !== 'function' || typeof api.originalCardWorkshop?.previewCard !== 'function')
    throw uiError('CARD_PREVIEW_UNAVAILABLE', '当前宿主不支持隔离试填。');
  owners.get(target)?.close();
  let trial, authorization, generation = 0, closed = false, mounting = false;
  const reported = new Set();
  function report(issue) {
    if (reported.has(issue.code)) return;
    reported.add(issue.code); onDiagnostic(issue);
  }
  const unsubscribe = api.stShell.onPanelGrantRevoked(card => {
    if (scope.runtimeId === card.runtimeId && scope.workId === card.workId) invalidate(authorizationError());
  });
  const detached = new win.MutationObserver(() => { if (!target.isConnected) close(); });
  detached.observe(target.ownerDocument, { childList: true, subtree: true });
  function invalidate(error) { close(); report(error); }
  function release() { trial?.close(); trial = undefined; }
  function close() {
    if (closed) return;
    closed = true; unsubscribe(); detached.disconnect(); release(); owners.delete(target);
    win.removeEventListener('pagehide', close);
  }
  async function update(variables) {
    if (closed || !target.isConnected) throw stale();
    const request = ++generation;
    const current = () => !closed && request === generation && target.isConnected;
    const reset = !Object.keys(variables).length;
    if (reset || mounting) release();
    const stateOnly = Boolean(trial);
    mounting = false;
    try {
      const result = await api.originalCardWorkshop.previewCard({ scope, kind: 'ui-interactive', templateId,
        expectedRevision, cardRevision, variables, ...(stateOnly && { stateOnly: true }) });
      if (!current()) return { status: 'superseded' };
      if (!result) throw uiError('CARD_PREVIEW_UNAVAILABLE', '当前宿主不支持隔离试填。');
      if (result.errors?.length) throw uiError(result.errors[0].code, result.errors[0].message);
      const template = result.templates?.[0];
      if (result.schema !== 'card-preview@1' || result.kind !== 'ui-interactive' || result.readOnly !== true ||
          result.revision !== expectedRevision || result.cardRevision !== cardRevision || template?.templateId !== templateId ||
          template.mode !== 'isolated-interactive' || (result.stateOnly === true) !== stateOnly ||
          !stateOnly && template.declaration?.id !== templateId) throw stale();
      if (!result.authorizationVersion || authorization !== undefined && authorization !== result.authorizationVersion)
        throw authorizationError();
      authorization = result.authorizationVersion;
      reported.clear();
      for (const issue of result.diagnostics) reported.add(issue.code);
      if (!trial) trial = createTrial(target, template, report, invalidate);
      mounting = true;
      const status = await trial.show({ revision: request, values: result.state });
      if (!current()) return { status: 'superseded' };
      mounting = false;
      return { status, keys: result.keys, initialState: result.initialState, state: result.state, diagnostics: result.diagnostics };
    } catch (error) {
      if (!current()) return { status: 'superseded' };
      mounting = false; release();
      if (['CARD_PREVIEW_AUTHORIZATION', 'WORKSHOP_COPY_STALE'].includes(error.code)) close();
      throw error;
    }
  }
  const control = Object.freeze({ update, reset: () => update({}), close });
  owners.set(target, control);
  win.addEventListener('pagehide', close, { once: true });
  return control;
}
