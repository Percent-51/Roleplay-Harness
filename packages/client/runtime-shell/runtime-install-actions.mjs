/** One instance for all of the page's installation entry points. The host owns the catalog. */
export function createLocalRuntimeInstallActions(service, render) {
  if (!service) return undefined;
  let state = { operation: null, catalog: null, error: null };
  const publish = next => { state = next; render(state); };
  async function request(runtimeId, operation) {
    if (runtimeId !== service.runtimeId || state.operation) return false;
    const installing = operation === 'install';
    if (installing && state.catalog?.installed !== false) return false;
    publish({ operation, catalog: null, error: null });
    let result;
    try {
      const catalog = await service[operation === 'read' ? 'getCatalog' : 'install']();
      if (catalog?.runtimeId !== runtimeId || typeof catalog.installed !== 'boolean' || (installing && !catalog.installed)) {
        const message = '无法确认组件状态，请查询当前安装状态。';
        throw Object.assign(new Error(message), { code: 'INVALID_CATALOG_REPLY', publicMessage: message });
      }
      result = { operation: null, catalog, error: null };
    } catch (error) {
      result = { operation: null, catalog: null, error };
    }
    publish(result);
    return result.catalog !== null;
  }
  return {
    getSnapshot: () => state,
    read: runtimeId => request(runtimeId, 'read'),
    install: runtimeId => request(runtimeId, 'install'),
  };
}
