import { loadPackage } from '../../harness-v1/loader.mjs';
import { PKG_ERR, PackageAdapterError, asAdapterError } from './errors.mjs';

/** Explicit loading only: exact host trust and one captured-snapshot identity. */
export async function loadRestored(restored, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options) || Buffer.isBuffer(options)) {
    throw new PackageAdapterError(PKG_ERR.INPUT, 'loadRestored options must be an object');
  }
  if (typeof restored?.targetDir !== 'string' || restored.targetDir.length === 0) {
    throw new PackageAdapterError(PKG_ERR.INPUT, 'restored.targetDir must be a non-empty string');
  }
  if (options.trust === undefined || options.trust === null) {
    throw new PackageAdapterError(PKG_ERR.INPUT, 'loadRestored requires explicit host-side options.trust registry');
  }
  const expectedIdentity = options.expectedDigest ?? restored.expectedDigest ?? restored.digest ?? null;
  if (expectedIdentity !== null && !/^sha256:[0-9a-f]{64}$/.test(expectedIdentity)) {
    throw new PackageAdapterError(PKG_ERR.INPUT, 'expectedDigest must be "sha256:<64 hex>"');
  }
  let loaded;
  try {
    loaded = await loadPackage(restored.targetDir, {
      trust: options.trust, ...(options.loaderOptions ?? {}),
      ...(expectedIdentity === null ? {} : { expectedDigest: expectedIdentity }),
    });
  } catch (error) {
    if (error?.code === 'package_identity_mismatch') {
      const detail = error.details ?? error.detail ?? {};
      throw new PackageAdapterError(PKG_ERR.DIGEST_MISMATCH,
        'captured loader snapshot differs from expected identity (rejected before any code import)', {
          expected: detail.expected ?? expectedIdentity, actual: detail.actual ?? null, stage: 'pre-import-snapshot',
        });
    }
    throw asAdapterError(error, PKG_ERR.LOADER_REJECTED, 'existing loader rejected restored package');
  }
  return { loaded, digest: loaded.digest, entry: loaded.entry, manifest: loaded.manifest, verifiedCode: loaded.verifiedCode };
}
