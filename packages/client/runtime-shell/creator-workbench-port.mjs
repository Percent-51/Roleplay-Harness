import { createHttpCreatorWorkbenchService, createRemoteCreatorWorkbenchService } from './creator-workbench-remote.mjs';

/**
 * Bind optional out-of-game Creator Workbench capability without making any boot-time requests.
 * Requires an explicit host capability declaration (__RPH_CREATOR_WORKBENCH__.enabled === true):
 * - Same-origin HTTP endpoint (`endpoint: '/...'`): binds HTTP workbench service.
 * - Explicit Cordis Remote opt-in (`transport: 'cordis'` or `'remote'`): binds live `remote.creatorPanelHost`.
 * Never treats an undeclared client-mounted `remote.creatorPanelHost` Typert stub as an available
 * server backend (the legacy creator-panel plugin mounts the client stub unconditionally at boot).
 */
export function bindCreatorWorkbenchPort(ctx, boot = globalThis.__RPH_CREATOR_WORKBENCH__) {
  if (!boot || typeof boot !== 'object' || boot.enabled !== true) {
    return Object.freeze({
      getSnapshot: () => null,
      subscribe: () => () => {},
    });
  }

  const httpService = typeof boot.endpoint === 'string' ? createHttpCreatorWorkbenchService(boot) : null;
  if (httpService) {
    return Object.freeze({
      getSnapshot: () => httpService,
      subscribe: () => () => {},
    });
  }

  if (boot.transport !== 'cordis' && boot.transport !== 'remote') {
    return Object.freeze({
      getSnapshot: () => null,
      subscribe: () => () => {},
    });
  }

  const listeners = new Set();
  let remoteService = null;
  let current = null;

  const notify = () => { for (const listener of listeners) listener(); };
  const rebuild = () => {
    const next = remoteService;
    if (next === current) return;
    current = next;
    notify();
  };

  const remoteOptions = {
    runtimeIds: boot.runtimeIds,
    modelProposal: boot.capabilities?.modelProposal === true,
  };

  if (ctx && typeof ctx.inject === 'function') {
    ctx.inject(['remote', 'remote.creatorPanelHost'], scope => {
      scope.effect(() => {
        const live = scope.remote?.creatorPanelHost;
        const created = createRemoteCreatorWorkbenchService(live, remoteOptions);
        remoteService = created;
        rebuild();
        return () => {
          if (remoteService === created) {
            remoteService = null;
            rebuild();
          }
        };
      }, 'opendesign: optional creatorPanelHost workbench');
    });
  }

  return Object.freeze({
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}
