import { createModelSettingsRemote } from './model-settings-remote.mjs';

/** Use the host's live Remote fiber, without making old shell callers or session-less hosts fail. */
export function bindModelSettingsPort(ctx, { openSection, defaultApplication } = {}) {
  const listeners = new Set();
  let current = null;
  let baseRemote = null;
  let sessionRemote = null;
  let catalogGeneration = 0;
  let schema = null;
  let schemaSource = null;
  const notify = () => { for (const listener of listeners) listener(); };
  const rebuild = () => {
    current = baseRemote ? createModelSettingsRemote(baseRemote, () => sessionRemote, {
      getSchema: () => schema, getSchemaSource: () => schemaSource, openSection, defaultApplication,
    }) : null;
    notify();
  };
  ctx.inject(['remote', 'remote.settings', 'remote.credentials', 'remote.llm'], scope => {
    scope.effect(() => {
      const live = scope.remote;
      if (baseRemote !== live) { baseRemote = live; rebuild(); }
      return () => { if (baseRemote === live) { baseRemote = null; rebuild(); } };
    }, 'opendesign: DSH model settings Remote');
  });
  ctx.inject(['remote', 'remote.session'], scope => {
    scope.effect(() => {
      const live = scope.remote?.session;
      if (typeof live?.modelCatalog !== 'function') return;
      if (sessionRemote !== live) { sessionRemote = live; catalogGeneration++; notify(); }
      return () => { if (sessionRemote === live) { sessionRemote = null; catalogGeneration++; notify(); } };
    }, 'opendesign: DSH session modelCatalog Remote');
  });
  ctx.inject(['settingsSchema'], scope => {
    scope.effect(() => {
      const live = scope.settingsSchema;
      const source = {};
      schema = live;
      schemaSource = source;
      // Same Remote identity: schema arrival must not retire an in-memory credential draft.
      return () => { if (schemaSource === source) { schema = null; schemaSource = null; } };
    }, 'opendesign: original model setup schema');
  });
  return { getSnapshot: () => current,
    getCatalogSnapshot: () => Boolean(current?.hasCatalog?.() && current?.readCatalog),
    getCatalogGenerationSnapshot: () => catalogGeneration,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
}
