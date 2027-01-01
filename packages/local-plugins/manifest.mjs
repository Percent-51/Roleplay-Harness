import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { PORTABLE_ZIP_LIMITS } from '../compatibility/safe-zip-reader.mjs';

export const DEFAULT_PLUGIN_DIRECTORY = 'plugins';
export function resolvePluginDirectory({ directory, dataRoot }) {
  if (directory !== undefined) return resolve(directory);
  if (typeof dataRoot !== 'string' || !dataRoot) throw Object.assign(new Error('使用默认插件目录需要显式 dataRoot，或指定 directory'), { code: 'PLUGIN_DIRECTORY_REQUIRED' });
  return resolve(dataRoot, DEFAULT_PLUGIN_DIRECTORY);
}
export const PLUGIN_CAPABILITY_PERMISSIONS = Object.freeze({
  'message.postprocess': ['messages.read', 'messages.write'],
  'variables.provide': ['variables.provide'],
  'generation.before': ['prompts.write'],
  'event.message': ['events.message'],
  'event.settlement': ['events.settlement'],
  'event.save': ['events.save'],
  'audio.select': ['messages.read', 'audio.library.read', 'audio.play'],
  'translation.project': ['messages.read', 'translations.write'],
  'image.prompt': ['messages.read'],
});
export const PLUGIN_CAPABILITIES = Object.freeze(Object.keys(PLUGIN_CAPABILITY_PERMISSIONS));
for (const required of Object.values(PLUGIN_CAPABILITY_PERMISSIONS)) Object.freeze(required);
export const PLUGIN_PERMISSIONS = Object.freeze([...Object.values(PLUGIN_CAPABILITY_PERMISSIONS).flat(), 'variables.read']);
const fields = ['id', 'name', 'version', 'capabilities', 'permissions', 'entry'];
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const invalid = message => Object.assign(new Error(message), { code: 'PLUGIN_MANIFEST_INVALID' });
const validName = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/.test(value)
  && !['constructor', 'prototype', '__proto__'].includes(value);

/** 唯一清单边界；市场与运行装载器共用，不能各自补全权限。 */
export function validatePluginManifest(value) {
  if (!value || typeof value !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(value)) || fields.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => ![...fields, 'namespaces'].includes(key))) throw invalid('plugin.json 必须包含 id/name/version/capabilities/permissions/entry，可选 namespaces');
  if (!validName(value.id)) throw invalid('插件 id 格式无效');
  if (typeof value.name !== 'string' || !value.name.trim()) throw invalid('插件 name 不能为空');
  if (typeof value.version !== 'string' || !semver.test(value.version)) throw invalid('插件 version 必须为 SemVer');
  for (const [key, allowed] of [['capabilities', PLUGIN_CAPABILITIES], ['permissions', PLUGIN_PERMISSIONS]]) {
    if (!Array.isArray(value[key]) || new Set(value[key]).size !== value[key].length || [...value[key]].some(item => !allowed.includes(item)))
      throw invalid(`插件 ${key} 包含未知或重复声明`);
  }
  for (const capability of value.capabilities) if (!PLUGIN_CAPABILITY_PERMISSIONS[capability].every(key => value.permissions.includes(key)))
    throw invalid(`${capability} 必须声明 ${PLUGIN_CAPABILITY_PERMISSIONS[capability].join(' 和 ')}`);
  const allowedPermissions = value.capabilities.flatMap(key => PLUGIN_CAPABILITY_PERMISSIONS[key]);
  if (value.capabilities.includes('variables.provide')) allowedPermissions.push('variables.read');
  if (value.permissions.some(key => !allowedPermissions.includes(key))) throw invalid('权限必须属于已声明能力');
  if (value.namespaces !== undefined && (!value.capabilities.includes('variables.provide') || !Array.isArray(value.namespaces)
    || !value.namespaces.length || new Set(value.namespaces).size !== value.namespaces.length
    || [...value.namespaces].some(key => !validName(key)))) throw invalid('namespaces 须为变量能力声明的不重复命名空间');
  if (typeof value.entry !== 'string' || isAbsolute(value.entry) || /[\\:%?#<>"|*\x00-\x1f]/.test(value.entry)
    || value.entry.split('/').some(part => !part || part === '.' || part === '..') || !value.entry.endsWith('.js'))
    throw invalid('插件 entry 必须是目录内相对 .js 文件路径');
  return Object.freeze({ ...value, capabilities: Object.freeze([...value.capabilities]), permissions: Object.freeze([...value.permissions]),
    ...(value.namespaces ? { namespaces: Object.freeze([...value.namespaces]) } : {}) });
}

export const pluginNamespaces = manifest => manifest.capabilities.includes('variables.provide') ? manifest.namespaces ?? [manifest.id] : [];

const effects = {
  'messages.read':'读取消息', 'messages.write':'改写显示文字', 'variables.read':'读取指定变量',
  'variables.provide':'提供变量', 'prompts.write':'写入生成提示', 'events.message':'接收消息事件',
  'events.settlement':'接收结算事件', 'events.save':'接收保存事件', 'audio.library.read':'读取声音库',
  'audio.play':'选择播放声音', 'translations.write':'提供译文',
};

export function pluginReview(manifest, entrySha256) {
  const { id, name, version, entry, capabilities, permissions } = manifest;
  return { id, name, version, entry, entrySha256, capabilities:[...capabilities], permissions:[...permissions],
    namespaces:[...pluginNamespaces(manifest)], effects:permissions.map(key => effects[key]) };
}

async function containedFile(directory, file) {
  const actual = await realpath(resolve(directory, file)), local = relative(directory, actual);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..\\') || local.startsWith('../'))
    throw invalid(`${file} 解析后不属于插件目录`);
  const info = await stat(actual);
  if (!info.isFile()) throw invalid(`${file} 不是文件`);
  if (info.size > (file === 'plugin.json' ? 65536 : PORTABLE_ZIP_LIMITS.maxEntryBytes)) throw invalid(`${file} 体积超限`);
  return actual;
}

export async function readPluginPackage(directory) {
  const root = await realpath(directory);
  const manifestPath = await containedFile(root, 'plugin.json');
  const text = await readFile(manifestPath, 'utf8');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw invalid('plugin.json 不是有效 JSON'); }
  const manifest = validatePluginManifest(parsed);
  const entryPath = await containedFile(root, manifest.entry);
  const bytes = await readFile(entryPath);
  return { manifest, directory: root, entryPath, entrySha256: createHash('sha256').update(bytes).digest('hex'),
    source: bytes.toString('utf8') };
}
