import { readFile } from 'node:fs/promises';
import { supplyRphNativeEditingProviderSource } from '../rph-provider/build-source.mjs';
import { supplyStNativeEditingProviderSource } from '../st-provider/build-source.mjs';
import { supplyStUnifiedNativeEditingWrapper } from '../st-child-bootstrap/supply-unified-wrapper.mjs';

export const NATIVE_EDITING_FACTORY_SUPPLY = 'native-editing-factory-source@1';
const root = 'product/packages/runtime-adapters/';
const modules = Object.freeze(['native-editing/index.mjs', 'native-editing/fields.mjs', 'native-editing/service.mjs',
  'native-editing/failure-outcome.mjs',
  'native-editing/rph-owner.mjs', 'native-editing/scoped-owner.mjs',
  'native-editing/host/index.mjs', 'native-editing/host/service.mjs', 'native-editing/host/http.mjs',
  'native-editing/host/install.mjs', 'native-editing/host/authorization.mjs', 'native-editing/st-provider/native-client.mjs',
  'native-editing/st-child-bootstrap/bootstrap.mjs', 'native-editing/st-child-bootstrap/service-factory.mjs']);

/** Return-only build supply. Pass the current accumulated factory source, never a stale full-file replacement. */
export async function supplyNativeEditingFactories({ rphSource, stSource, stUnifiedSource, read = readFile } = {}) {
  if (typeof rphSource !== 'string' || typeof stSource !== 'string' || typeof read !== 'function') {
    throw new TypeError('complete current RPH/ST factory source and source reader required');
  }
  const factorySources = [
    { path: root + 'rph/play-entry.candidate.mjs', source: supplyRphNativeEditingProviderSource({ source: rphSource,
      ownerImport: '../native-editing/rph-owner.mjs' }), origin: NATIVE_EDITING_FACTORY_SUPPLY },
    { path: root + 'sillytavern/index.mjs', source: supplyStNativeEditingProviderSource({ source: stSource,
      providerImport: '../native-editing/st-provider/native-client.mjs' }), origin: NATIVE_EDITING_FACTORY_SUPPLY },
  ];
  const moduleSources = [...factorySources, ...await Promise.all(modules.map(async name => {
    const source = await read(new URL('../../' + name, import.meta.url), 'utf8');
    if (typeof source !== 'string') throw new TypeError('native editing fixed source must be complete UTF8 text');
    return { path: root + name, source, origin: NATIVE_EDITING_FACTORY_SUPPLY };
  }))];
  if (stUnifiedSource !== undefined) moduleSources.push({path:root+'sillytavern/unified-host-candidate.mjs',
    source:supplyStUnifiedNativeEditingWrapper({source:stUnifiedSource}),origin:NATIVE_EDITING_FACTORY_SUPPLY});
  return { contract: NATIVE_EDITING_FACTORY_SUPPLY, moduleSources,
    hostEntry: root + 'native-editing/host/index.mjs',
    factories: { rph: { path: factorySources[0].path, export: 'createRphAdapter', owner: 'adapter.nativeEditing', mode: 'owners.rph' },
      sillytavern: { path: factorySources[1].path, export: 'createSillyTavernAdapter', owner: 'adapter.nativeEditing', mode: 'editors.sillytavern' } },
    hostService: 'createNativeEditingHostService', installer: 'installNativeEditingHost',
    endpoint: '/api/native-editing', actions: ['read', 'save'], defaultOmissionUnchanged: true,
    stServiceFactory:{path:root+'native-editing/st-child-bootstrap/service-factory.mjs',export:'createStNativeEditingServiceFactory',
      input:'trusted {instanceId,generation,userHandle,cardWorkIds,settings} binding',option:'serviceFactory'},
    requiredConsumer: 'same main shell nativeEditingHost; RPH same-store permission/CAS; ST authenticated same-child R4 authority and trusted bootstrap',
    externalPackages: [], resources: [], executionRegistrations: [], runtimeHooks: 0, writeMode: 'return-only' };
}
