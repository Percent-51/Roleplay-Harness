// Shared DOM mount/lifecycle wrapper for G4-B26's interactive panel preview workbench.
// Read-only consumer of ./workshop-debug-tools.mjs: never modifies G4's workbench,
// never auto-starts execution on open, keeps the live sandboxed iframe intact across
// re-renders via patchInteractivePanelPreviewDom, and closes immediately on work switch,
// revision/cardRevision change, permission change (authRevision), or page exit.

import {
  createInteractivePanelPreviewWorkbench,
  renderInteractivePanelPreviewWorkbenchHtml,
  patchInteractivePanelPreviewDom
} from './workshop-debug-tools.mjs';

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveStOriginalCardPreviewContext(card, meta, { authRevision } = {}) {
  const isSt = Boolean(
    card
    && !card.draftOnly
    && !card.projectId
    && (card.runtimeId === 'sillytavern' || card.systemId === 'sillytavern' || card.systemId === 'st')
  );
  const workId = isSt ? cleanStr(card.workId) : '';
  if (!workId) {
    return {
      scope: null,
      revision: undefined,
      cardRevision: undefined,
      authRevision
    };
  }
  const rawRev = meta?.revision;
  const revision = Number.isSafeInteger(rawRev) ? rawRev : undefined;
  const cardRevision = (
    cleanStr(meta?.card?.cardRevision)
    || cleanStr(meta?.stHead?.revision)
    || cleanStr(card.cardRevision)
    || undefined
  );
  return {
    scope: { runtimeId: 'sillytavern', workId },
    revision,
    cardRevision,
    authRevision
  };
}

export function createInteractivePanelPreviewHost({
  api,
  mobile = false,
  createPreview
} = {}) {
  let currentCtx = { scope: null, revision: undefined, cardRevision: undefined, authRevision: undefined };
  let lastSyncKey = '';
  let lastSyncRevision = undefined;
  let lastSyncCardRevision = undefined;
  let lastAuthRevision = undefined;
  let inspectedScopeKey = '';
  let rootEl = null;

  const workbench = createInteractivePanelPreviewWorkbench({
    api,
    getScope: () => currentCtx.scope,
    onStateChange: (nextState) => {
      if (rootEl) patchInteractivePanelPreviewDom(rootEl, nextState, { mobile });
    },
    ...(createPreview ? { createPreview } : {})
  });

  function ensureRoot(doc) {
    if (rootEl) return rootEl;
    if (!doc || typeof doc.createElement !== 'function') return null;
    rootEl = doc.createElement('div');
    rootEl.setAttribute('data-ws-panel-preview-host', 'true');
    rootEl.innerHTML = renderInteractivePanelPreviewWorkbenchHtml(workbench.getState(), { mobile });

    rootEl.addEventListener('click', (ev) => {
      const target = ev.target;
      const actionBtn = target?.closest?.('[data-ws-panel-preview-action]');
      if (actionBtn && rootEl.contains(actionBtn)) {
        const act = actionBtn.getAttribute('data-ws-panel-preview-action');
        if (act === 'inspect') void workbench.inspect();
        else if (act === 'start') void workbench.start(rootEl.querySelector('[data-ws-panel-preview-stage]'));
        else if (act === 'apply') void workbench.applyDraft();
        else if (act === 'reset') void workbench.reset();
        else if (act === 'close') workbench.close();
        return;
      }
      const rowBtn = target?.closest?.('[data-ws-panel-preview-toggle-row]');
      if (rowBtn && rootEl.contains(rowBtn)) {
        const key = rowBtn.getAttribute('data-ws-panel-preview-toggle-row');
        const rowIndex = Number(rowBtn.getAttribute('data-row-index'));
        workbench.toggleCollectionRowRemoved(key, rowIndex);
      }
    });

    rootEl.addEventListener('change', (ev) => {
      const sel = ev.target?.closest?.('[data-ws-panel-preview-template]');
      if (sel && rootEl.contains(sel)) {
        workbench.selectTemplate(sel.value);
      }
    });

    rootEl.addEventListener('input', (ev) => {
      const inp = ev.target?.closest?.('[data-ws-panel-preview-input]');
      if (inp && rootEl.contains(inp)) {
        const key = inp.getAttribute('data-ws-panel-preview-input');
        workbench.setDraftInput(key, inp.value);
      }
    });

    return rootEl;
  }

  function sync(ctx = {}) {
    currentCtx = {
      scope: ctx.scope || null,
      revision: ctx.revision,
      cardRevision: ctx.cardRevision,
      authRevision: ctx.authRevision
    };
    const nextKey = currentCtx.scope?.runtimeId && currentCtx.scope?.workId
      ? `${currentCtx.scope.runtimeId}::${currentCtx.scope.workId}`
      : '';
    const sameIdentityRepaint = (
      nextKey !== ''
      && nextKey === lastSyncKey
      && currentCtx.revision === lastSyncRevision
      && currentCtx.cardRevision === lastSyncCardRevision
    );
    if (!sameIdentityRepaint) {
      lastSyncKey = nextKey;
      lastSyncRevision = currentCtx.revision;
      lastSyncCardRevision = currentCtx.cardRevision;
      workbench.syncContext({
        scope: currentCtx.scope,
        revision: currentCtx.revision,
        cardRevision: currentCtx.cardRevision
      });
    }
    if (
      lastAuthRevision !== undefined
      && ctx.authRevision !== undefined
      && ctx.authRevision !== lastAuthRevision
    ) {
      workbench.close({ preserveInputs: true });
      inspectedScopeKey = '';
    }
    lastAuthRevision = ctx.authRevision;

    if (nextKey) {
      if (inspectedScopeKey !== nextKey && workbench.getState().status === 'idle') {
        inspectedScopeKey = nextKey;
        void workbench.inspect();
      }
    } else {
      inspectedScopeKey = '';
    }
  }

  function mount(slotEl, ctx = {}) {
    if (!slotEl) return null;
    const hostEl = ensureRoot(slotEl.ownerDocument || (typeof document !== 'undefined' ? document : null));
    if (!hostEl) return null;
    if (hostEl.parentNode !== slotEl) {
      slotEl.replaceChildren(hostEl);
    }
    sync(ctx);
    return hostEl;
  }

  function deactivate() {
    currentCtx = { scope: null, revision: undefined, cardRevision: undefined, authRevision: undefined };
    lastSyncKey = '';
    lastSyncRevision = undefined;
    lastSyncCardRevision = undefined;
    inspectedScopeKey = '';
    lastAuthRevision = undefined;
    workbench.syncContext({ scope: null });
  }

  return {
    get el() { return rootEl; },
    mount,
    sync,
    deactivate,
    workbench
  };
}
