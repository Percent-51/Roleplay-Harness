// Copyright (c) 2026 DeepSeek. MIT; see LICENSE and NOTICE.md.
// packages/storage/storage/src/error.ts: TypeScript types removed.
export class StorageError extends Error {
  name = 'StorageError';

  constructor(code, message, options) {
    super(message, options);
    this.code = code;
  }
}
