// 包↔载体适配层错误码（本域自有；codec 错误沿用其 E_*）。
export const PKG_ERR = Object.freeze({
  INPUT: 'PKG_INPUT',
  SNAPSHOT: 'PKG_SNAPSHOT_FAILED',
  MANIFEST_INVALID: 'PKG_MANIFEST_INVALID',
  MANIFEST_DRIFT: 'PKG_MANIFEST_DRIFT',
  MISSING_REQUIRED: 'PKG_MISSING_REQUIRED',
  CODE_FORMAT: 'PKG_CODE_FORMAT',
  SYMLINK_UNSUPPORTED: 'PKG_SYMLINK_UNSUPPORTED',
  INCLUDE_INVALID: 'PKG_INCLUDE_INVALID',
  EXCLUDE_CLOSURE: 'PKG_EXCLUDE_CLOSURE',
  VERSION_UNSUPPORTED: 'PKG_VERSION_UNSUPPORTED',
  TEMPLATE_MISMATCH: 'PKG_TEMPLATE_MISMATCH',
  COVER_REQUIRED: 'PKG_COVER_REQUIRED',
  COVER_INVALID: 'PKG_COVER_INVALID',
  CARRIER_INVALID: 'PKG_CARRIER_INVALID',
  CARRIER_RESERVED_INVALID: 'PKG_CARRIER_RESERVED_INVALID',
  TARGET_EXISTS: 'PKG_TARGET_EXISTS',
  RESTORE_FAILED: 'PKG_RESTORE_FAILED',
  DIGEST_MISMATCH: 'PKG_DIGEST_MISMATCH',
  BYTE_MISMATCH: 'PKG_BYTE_MISMATCH',
  TRUST_INCOMPLETE: 'PKG_TRUST_INCOMPLETE',
  UNREVIEWED_CODE: 'PKG_UNREVIEWED_CODE',
  PREFLIGHT: 'PKG_PREFLIGHT_FAILED',
  LOADER_REJECTED: 'PKG_LOADER_REJECTED',
  UNSUPPORTED: 'PKG_UNSUPPORTED',
});

export class PackageAdapterError extends Error {
  constructor(code, message, detail = null) {
    super(`${code}: ${message}`);
    this.name = 'PackageAdapterError';
    this.code = code;
    this.detail = detail;
  }
}

export function asAdapterError(error, fallbackCode, prefix) {
  if (error instanceof PackageAdapterError) return error;
  const code = error && error.code ? error.code : null;
  return new PackageAdapterError(fallbackCode, `${prefix}: ${error && error.message ? error.message : error}`, {
    causeCode: code,
    cause: error && error.detail ? error.detail : null,
  });
}
