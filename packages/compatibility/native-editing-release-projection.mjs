/** Fixed-release intake only. Shared native field keys and local callers are untouched. */
const admittedRuntimes = new Set(['sillytavern', 'agent-tavern']);
export function projectNativeEditingReleaseSource(path, source) {
  if (!path.replaceAll('\\', '/').endsWith('/runtime-adapters/native-editing/fields.mjs')) return source;
  return source
    .replace(/^  if \(scope\.runtimeId === '([^']+)'\) \{\r?\n[\s\S]*?^  \}\r?\n/gm,
      (branch, runtime) => admittedRuntimes.has(runtime) ? branch : '')
    .replace(/^    if \(scope\.runtimeId === '([^']+)'\) return \[[^\r\n]*\r?\n/gm,
      (branch, runtime) => admittedRuntimes.has(runtime) ? branch : '')
    .replace(/^  if \(scope\.runtimeId === '([^']+)'\) return \[[\s\S]*?\];\r?\n/gm,
      (branch, runtime) => admittedRuntimes.has(runtime) ? branch : '')
    .replace(/!\[([^\]\r\n]*)\]\.includes\(value\.runtimeId\)/g,
      (expression, entries) => '![' + [...entries.matchAll(/'([^']+)'/g)]
        .filter(([, runtime]) => admittedRuntimes.has(runtime)).map(([literal]) => literal).join(', ') + '].includes(value.runtimeId)');
}
