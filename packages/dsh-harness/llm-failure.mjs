// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from packages/llm/llm/src/error.ts. Only inspect protocol errors, never story content.
const permanent = new Set(['AUTH', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID', 'AUTHENTICATION_ERROR', 'INVALID_API_KEY', 'PERMISSION_DENIED', 'PERMISSION_ERROR',
  'QUOTA', 'ACCOUNT_QUOTA', 'INVALID_REQUEST', 'INVALID_REQUEST_ERROR', 'CONTEXT_WINDOW_EXCEEDED',
  'CONTEXT_LENGTH_EXCEEDED', 'CONTENT_REFUSED', 'ABORTED']);

function exhausted(detail) {
  return /\binsufficient[\s_-]+(?:quota|balance|credits?)\b/i.test(detail)
    || /\b(?:quota|usage[\s_-]+limit)[\s_-]+(?:exceeded|exhausted|reached)\b/i.test(detail)
    || /\bexceed(?:ed|s)?[\s_-]+(?:(?:your|the)[\s_-]+)?(?:current[\s_-]+)?quota\b/i.test(detail)
    || /\b(?:balance|credits?)[\s_-]+(?:exhausted|depleted)\b/i.test(detail)
    || /\bout[\s_-]+of[\s_-]+(?:credits?|budget)\b/i.test(detail);
}

export function isPermanentLlmFailure(error) {
  return [error, error?.error, error?.cause].some(row => {
    if (!row) return false;
    const message = typeof row === 'string' ? row : row.message;
    return [row.code, row.type, message].some(code => typeof code === 'string' && (permanent.has(code.toUpperCase()) || exhausted(code)))
      || typeof message === 'string' && /invalid.?request|failed to buffer the request body:\s*length limit exceeded|payload too large|request body too large/i.test(message);
  });
}
