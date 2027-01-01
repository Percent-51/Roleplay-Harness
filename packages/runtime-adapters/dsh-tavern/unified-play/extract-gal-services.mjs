import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';

export const galServiceRoots = ['createLiveTavernViewModule', 'createTavernCoordinationEventModule',
  'createTavernCoordinationConnection', 'coordinationView', 'bubbleStore'];

/** A separate native read-service slice. The fixed original refresh/cache,
 * coordination and settings declarations stay together, without app boot. */
export function extractNativeGalServices({ sourceRoot }) {
  return extractNativeGalRuntime({ sourceRoot, roots: galServiceRoots, bindings: ['rpc'] });
}
