/** Exact UTF-8 prefix diagnostics; provider token usage is a separate observation. */
export function promptCacheConfig(declaration, hostDeclaration) {
  const value = hostDeclaration === undefined ? declaration : hostDeclaration;
  if (value?.enabled !== true) return null;
  const threshold = value.threshold ?? 0.6;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    throw Object.assign(new Error('promptCache.threshold需要0–1之间的数值'), { code: 'PROMPT_CACHE_CONFIG_INVALID' });
  return { threshold };
}

export function stableStringify(value) {
  const order = row => Array.isArray(row) ? row.map(order) : row && typeof row === 'object'
    ? Object.fromEntries(Object.keys(row).sort().map(key => [key, order(row[key])])) : row;
  return JSON.stringify(order(value));
}

export function serializePrompt(messages) {
  return messages.map(row => JSON.stringify(row) + '\n').join('');
}

export function commonPrefixBytes(left, right) {
  let end = 0;
  while (end < Math.min(left.length, right.length) && left[end] === right[end]) end++;
  const last = left.charCodeAt(end - 1);
  if ((end < left.length || end < right.length) && last >= 0xd800 && last <= 0xdbff) end--;
  return Buffer.byteLength(left.slice(0, end), 'utf8');
}

export function createPrefixDiagnostics({ config, onDiagnostic, logger = console } = {}) {
  const previous = new Map();
  const inspect = (lane, messages, tools) => {
    if (!config) return undefined;
    const current = (tools === undefined ? '' : JSON.stringify(tools) + '\n') + serializePrompt(messages);
    const prior = previous.get(lane), requestBytes = Buffer.byteLength(current, 'utf8');
    const prefixBytes = prior ? commonPrefixBytes(prior.text, current) : 0;
    const prefixRatio = prior ? (requestBytes ? prefixBytes / requestBytes : 1) : null;
    const row = { lane, sample: (prior?.sample ?? 0) + 1, commonPrefixBytes: prefixBytes, requestBytes,
      prefixRatio, threshold: config.threshold, warning: prefixRatio !== null && prefixRatio < config.threshold };
    previous.set(lane, { text: current, sample: row.sample });
    logger[row.warning ? 'warn' : 'log']('[prompt-cache] ' + JSON.stringify(row));
    onDiagnostic?.(row);
    return row;
  };
  inspect.clear = () => previous.clear();
  return inspect;
}
