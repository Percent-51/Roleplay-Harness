/** Stable product/template entry over accepted, frozen carrier implementations. */
export {
  readSourcePackage, buildDistribution, exportPackage, inspectCarrier, restorePackage,
  deriveTrustGrants, prepareRestored, digestOfFiles, preflightCodeIdentity,
  COVER_PATH, RESERVED_PREFIX, loadTrustRegistry,
} from './adapter.mjs';
export { PackageAdapterError, PKG_ERR } from './errors.mjs';
export * as codec from './codec/index.mjs';
export { loadRestored } from './load-restored.mjs';
