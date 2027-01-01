import { isAbsolute, join } from 'node:path';

const fail = message => Object.assign(new Error(message), { code: 'MANAGED_INSTANCE_CONFIG' });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, expected, label) {
  if (!object(value) || Object.keys(value).sort().join(',') !== [...expected].sort().join(',')) {
    throw fail(`${label} requires exactly: ${expected.join(', ')}`);
  }
}
function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw fail(`${label} requires a nonempty string`);
}

/** Exact run-scoped inputs of the existing native memory binding; no database or browser options. */
export function validateDshMemory(memory) {
  if (memory?.enabled === false) { fields(memory, ['enabled'], 'dshTavern.memory'); return; }
  fields(memory, ['enabled', 'audience', 'bindings'], 'dshTavern.memory');
  if (memory.enabled !== true || memory.audience !== 'public-narrative' ||
      !Array.isArray(memory.bindings) || !memory.bindings.length) {
    throw fail('dshTavern.memory requires enabled:true, public-narrative and nonempty exact bindings');
  }
  const sessions = new Set();
  for (const binding of memory.bindings) {
    fields(binding, ['scope', 'chatId', 'playerName', 'narratorName'], 'dshTavern.memory.binding');
    fields(binding.scope, ['runtimeId', 'workId', 'sessionId', 'branchId'], 'dshTavern.memory.scope');
    if (binding.scope.runtimeId !== 'dsh-tavern') throw fail('dshTavern.memory scope requires dsh-tavern');
    for (const key of ['workId', 'sessionId', 'branchId']) text(binding.scope[key], `scope.${key}`);
    for (const key of ['chatId', 'playerName', 'narratorName']) text(binding[key], key);
    if (sessions.has(binding.scope.sessionId)) throw fail('dshTavern.memory contains duplicate session bindings');
    sessions.add(binding.scope.sessionId);
  }
}

/** Caller supplies an already-verified native contract version; never reads data or opens a runtime. */
export function dshMemoryNativePatch(options, dependencies = {}) {
  if (options?.memory === undefined) return '';
  validateDshMemory(options.memory);
  if (options.memory.enabled === false) return '';
  if (dependencies.nativeContractVersion !== 1) throw Object.assign(
    new Error('Enabled dsh memory requires the admitted same-binding native bridge contract'),
    { code: 'DSHT_MEMORY_HOST_UNINSTALLED' });
  return memoryNativePatch(options);
}

/** For the single cold pair: the same native bridge also owns Story presentation. */
export function dshPlayerMemoryStoryNativePatch(options, frozenGalRoot) {
  if (options?.memory?.enabled !== true || typeof frozenGalRoot !== 'string' || !isAbsolute(frozenGalRoot)) {
    throw fail('Controlled Story requires frozen assets and exact memory bindings');
  }
  validateDshMemory(options.memory);
  return memoryNativePatch(options, { sourceRoot: options.sourceRoot, frozenGalRoot });
}

function memoryNativePatch(options, story = {}) {
  for (const key of ['sourceRoot', 'instanceRoot']) {
    if (typeof options[key] !== 'string' || !isAbsolute(options[key])) throw fail(`dshTavern.${key} must be an absolute path`);
  }
  const config = {
    enabled: true, audience: options.memory.audience,
    sourceRoot: options.sourceRoot,
    dataRoot: join(options.instanceRoot, 'home', 'profile-data', 'tavern', 'data'),
    path: join(options.instanceRoot, 'control', 'memory.sqlite'),
    bindings: options.memory.bindings,
  };
  return '- id: roleplay-harness-native-bridge\n  config:\n' +
    `    workspaceRoot: ${JSON.stringify(join(options.instanceRoot, 'workspace'))}\n` +
    `    resourceWorkspaceRoot: ${JSON.stringify(join(options.instanceRoot, 'home', 'profile-data', 'tavern', 'data', 'resources'))}\n` +
    Object.entries(story).map(([key, value]) => `    ${key}: ${JSON.stringify(value)}\n`).join('') +
    '    memory:\n' +
    Object.entries(config).map(([key, value]) => `      ${key}: ${JSON.stringify(value)}\n`).join('');
}
