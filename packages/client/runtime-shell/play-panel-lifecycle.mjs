/**
 * Zero-DOM lifecycle controller for Play view author panels and helper scripts.
 * Shared across Desktop v17 and Mobile v27 to guarantee race-free mounting,
 * unified async teardown (close / unmount), and 5D-scoped helperScripts singletons.
 */

export function buildScopeKey5D(scope) {
  if (!scope || typeof scope !== 'object') return '';
  return [
    scope.workspaceId || 'default',
    scope.runtimeId || '',
    scope.workId || '',
    scope.sessionId || '',
    scope.branchId || 'main',
  ].join('::');
}

export async function disposePanelHandle(handle) {
  if (!handle) return;
  const resolved = typeof handle?.then === 'function' ? await handle.catch(() => null) : handle;
  if (!resolved) return;
  try {
    if (typeof resolved.close === 'function') await resolved.close();
    else if (typeof resolved.unmount === 'function') await resolved.unmount();
  } catch {
    // Panel teardown must never throw into subsequent render passes.
  }
}

export function createPlayPanelLifecycleController() {
  let mountSeq = 0;
  const activeHandles = [];
  let helperEntry = null; // { scopeKey, handle }

  async function unmountPanels({ closeHelpers = false } = {}) {
    mountSeq += 1;
    const handles = activeHandles.splice(0, activeHandles.length);
    await Promise.allSettled(handles.map(disposePanelHandle));
    if (closeHelpers && helperEntry) {
      const prev = helperEntry;
      helperEntry = null;
      await disposePanelHandle(prev.handle);
    }
  }

  function beginMountBatch() {
    mountSeq += 1;
    const token = mountSeq;
    return {
      token,
      isCurrent: () => token === mountSeq,
      async register(handleOrPromise) {
        const resolved = await Promise.resolve(handleOrPromise);
        if (!resolved) return null;
        if (token !== mountSeq) {
          await disposePanelHandle(resolved);
          return null;
        }
        activeHandles.push(resolved);
        return resolved;
      },
    };
  }

  async function syncHelperScripts({ scope, createHandle, publishSnapshot }) {
    const nextKey = buildScopeKey5D(scope);
    if (!nextKey || typeof createHandle !== 'function') {
      if (helperEntry) {
        const prev = helperEntry;
        helperEntry = null;
        await disposePanelHandle(prev.handle);
      }
      return null;
    }
    if (helperEntry && helperEntry.scopeKey === nextKey) {
      if (typeof helperEntry.handle?.publish === 'function' && publishSnapshot !== undefined) {
        await Promise.resolve(helperEntry.handle.publish(publishSnapshot)).catch(() => {});
      }
      return helperEntry.handle;
    }
    if (helperEntry) {
      const prev = helperEntry;
      helperEntry = null;
      await disposePanelHandle(prev.handle);
    }
    const created = await Promise.resolve(createHandle());
    if (created) {
      helperEntry = { scopeKey: nextKey, handle: created };
      if (typeof created.publish === 'function' && publishSnapshot !== undefined) {
        await Promise.resolve(created.publish(publishSnapshot)).catch(() => {});
      }
    }
    return created;
  }

  return Object.freeze({
    beginMountBatch,
    unmountPanels,
    syncHelperScripts,
    getMountSeq: () => mountSeq,
    getActiveCount: () => activeHandles.length,
  });
}
