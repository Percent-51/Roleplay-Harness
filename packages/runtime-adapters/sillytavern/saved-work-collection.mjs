import { readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { parseCleanRoomCard } from '../../compatibility/clean-room-card-mapper.mjs';
import { stFixedExecutionRuntimeConfig } from './fixed-execution-config.mjs';
const fail = (code, message) => Object.assign(new Error(message), { code });
const copy = value => structuredClone(value);
const fileId = value => {
  if (typeof value !== 'string' || !value || /[\\/\x00-\x1f<>:"|?*]/.test(value) || ['.', '..'].includes(value))
    throw fail('ST_INVALID_ID', 'Saved work contains an invalid native filename');
  return value;
};
const get = (value, fields) => fields.reduce((at, field) => at?.[field], value);
function walk(value, visitor, at = []) {
  if (typeof value === 'string') visitor(value, at);
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, visitor, [...at, key]);
}

/** After original close: collect original bytes, not a second logical save writer.
 * dependencies are concrete referenced objects we could not collect; callers must
 * not turn this checkpoint into complete-export capability while they remain.
 */
export async function collectStSavedWork({ dataRoot, workId, sessionId, readSavedChat, fixedExecutionSource, helperMessageOwner, memory }) {
  fileId(workId); fileId(sessionId);
  const root = await realpath(path.join(dataRoot, 'default-user'));
  const dependencies = [], assets = [], externalStorage = [], refs = new Map();
  async function bytes(relative) {
    const candidate = path.resolve(root, relative);
    if (!candidate.startsWith(root + path.sep)) throw fail('ST_PLAY_RESOURCE_PATH', 'Referenced work resource escapes the native user root');
    const resolved = await realpath(candidate);
    if (!resolved.startsWith(root + path.sep)) throw fail('ST_PLAY_RESOURCE_PATH', 'Referenced work resource resolves outside the native user root');
    return readFile(resolved);
  }
  async function external(relative, fields) {
    try {
      const json = JSON.parse((await bytes(relative)).toString('utf8'));
      const selected = fields ? fields.filter(at => get(json, at) !== undefined).map(at => ({ path: at, value: copy(get(json, at)) })) : null;
      externalStorage.push({ path: relative, ...(selected ? { fields: selected } : { json }) });
      return json;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      dependencies.push({ code: 'ST_PLAY_RESOURCE_MISSING', path: relative, reason: 'Selected native external save is not present' });
      return null;
    }
  }
  const png = await bytes('characters/' + workId), card = parseCleanRoomCard(png).original;
  const entries = await readdir(path.join(root, 'chats', workId.replace('.png', '')), { withFileTypes: true });
  const chats = await Promise.all(entries.filter(item => item.isFile() && item.name.endsWith('.jsonl'))
    .sort((a, b) => a.name.localeCompare(b.name)).map(item => readSavedChat(workId, item.name.slice(0, -6))));
  if (!chats.some(chat => chat.sessionId === sessionId)) throw fail('ST_SESSION_INVALID', 'Selected session is absent from its original work inventory');
  const profile = fixedExecutionSource?.profile ?? null;
  const helper = profile?.helperEventStop === true;
  const settings = JSON.parse((await bytes('settings.json')).toString('utf8'));
  // Deliberately select gameplay/Helper fields; API credentials are not collected.
  const settingsFields = [['world_info_settings'], ['main_api'], ['oai_settings', 'preset_settings_openai'], ...(helper ? [['extension_settings', 'tavern_helper'], ['extension_settings', 'TavernHelper'],
    ['extension_settings', 'variables']] : [])];
  externalStorage.push({ path: 'settings.json', fields: settingsFields.filter(at => get(settings, at) !== undefined)
    .map(at => ({ path: at, value: copy(get(settings, at)) })) });
  const data = card?.data ?? card;
  const worldInfo = settings.world_info_settings?.world_info;
  const characterLore = worldInfo?.charLore?.find(row => row.name === workId.replace('.png', ''));
  const worldNames = new Set([data?.extensions?.world, ...worldInfo?.globalSelect ?? [],
    ...characterLore?.extraBooks ?? [], ...chats.map(chat => chat.records[0]?.chat_metadata?.world_info)].filter(name => typeof name === 'string' && name));
  for (const name of worldNames) await external('worlds/' + fileId(name) + '.json');
  if (helper && settings.main_api === 'openai' && settings.oai_settings?.preset_settings_openai) {
    const name = fileId(settings.oai_settings.preset_settings_openai);
    // The selected original preset is gameplay input; never mirror all presets.
    await external('OpenAI Settings/' + name + '.json');
  }
  const addRef = (url, at) => {
    if (typeof url !== 'string' || !url || url.startsWith('data:') || url.startsWith('#')) return;
    if (!refs.has(url)) refs.set(url, []);
    refs.get(url).push(at.join('.'));
  };
  const source = { card, chats, externalStorage };
  walk(source, (text, at) => {
    if (at.at(-1) === 'uri' || at.at(-1) === 'url' && at.some(field => ['assets', 'media', 'image', 'images', 'file', 'files', 'bgm', 'ambient'].includes(field))) addRef(text, at);
    for (const match of text.matchAll(/(?:\b(?:src|poster)\s*=\s*["']([^"']+)["']|\burl\(\s*["']?([^\s"')]+)|!\[[^\]]*\]\(([^\s)]+)\))/g))
      addRef(match[1] ?? match[2] ?? match[3], at);
  });
  // Script.data is persisted in its owning card/preset/global script tree.
  const scripts = [];
  const flatten = tree => { for (const script of tree ?? []) {
    if (script.type === 'folder') { if (script.enabled) flatten(script.scripts); }
    else if (script.enabled) scripts.push(script);
  } };
  if (helper) {
    const helperSettings = settings.extension_settings?.tavern_helper;
    if (helperSettings?.script?.enabled?.global !== false) flatten(helperSettings?.script?.scripts);
    if (helperSettings?.script?.enabled?.characters?.includes(workId)) flatten(data?.extensions?.tavern_helper?.scripts);
    const preset = externalStorage.find(item => item.path.startsWith('OpenAI Settings/'))?.json;
    if (helperSettings?.script?.enabled?.presets?.includes(settings.oai_settings?.preset_settings_openai)) flatten(preset?.extensions?.tavern_helper?.scripts);
  }
  for (const script of scripts) for (const match of String(script.content ?? '').matchAll(/(?:\b(?:import|export)\b[^;\n]*?\bfrom\s*["']([^"']+)["']|\bimport\s*(?:\(\s*)?["']([^"']+)["'])/g))
    addRef(match[1] ?? match[2], ['script', script.id, 'import']);
  const runtimeManifest = fixedExecutionSource && JSON.parse(await readFile(path.join(fixedExecutionSource.root, 'manifest.json'), 'utf8'));
  const fixedItems = new Map(runtimeManifest?.inventory.map(item => [item.url, item]) ?? []);
  const helperConfig = profile && stFixedExecutionRuntimeConfig({ ...Object.fromEntries(Object.entries(profile).map(([key, enabled]) => [key, { enabled }])),
    helperMessageOwner: { enabled: profile.helperMessageOwner, approvedWorkIds: helperMessageOwner?.approvedWorkIds ?? [] } }).helperIntegration;
  for (const [url, referencedBy] of refs) {
    const resolvedUrl = helperConfig?.approvedWorkIds.includes(workId) && url === helperConfig.mvuSourceUrl
      ? '/__managed/unified-execution/vendor/mvu/bundle.js' : url;
    const clean = resolvedUrl.split(/[?#]/)[0];
    const native = clean.replace(/^\//, '');
    let relative;
    if (/^(?:backgrounds|characters|User(?:%20| )Avatars|assets|user\/(?:images|files))\//.test(native)) relative = decodeURIComponent(native);
    else if (fixedItems.has(clean)) {
      const item = fixedItems.get(clean);
      const value = await readFile(path.join(fixedExecutionSource.root, item.file));
      assets.push({ url, resolvedUrl, runtimeResource: true, path: item.file, bytesBase64: value.toString('base64'), referencedBy });
      continue;
    }
    if (!relative) {
      dependencies.push({ code: 'ST_PLAY_RESOURCE_UNCOLLECTED', url, referencedBy, reason: 'Referenced asset has no original user-file or fixed resource reader mapping' });
      continue;
    }
    try { assets.push({ url, path: relative, bytesBase64: (await bytes(relative)).toString('base64'), referencedBy }); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      dependencies.push({ code: 'ST_PLAY_RESOURCE_MISSING', url, path: relative, referencedBy });
    }
  }
  // Native sprites are character-scoped files, not a global plugin image.
  const spriteDirectory = 'characters/' + workId.replace('.png', '');
  try {
    for (const item of await readdir(path.join(root, spriteDirectory), { withFileTypes: true })) if (item.isFile()) {
      const relative = spriteDirectory + '/' + item.name;
      if (!assets.some(asset => asset.path === relative)) assets.push({ url: '/' + relative, path: relative,
        bytesBase64: (await bytes(relative)).toString('base64'), referencedBy: ['native character sprites'] });
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  // Actual author script calls to external browser storage cannot be recovered
  // from JSONL/PNG. Name those source expressions, rather than claim an empty DB.
  for (const script of scripts) for (const match of String(script.content ?? '').matchAll(/(?:localStorage|sessionStorage|indexedDB)\s*\.\s*[A-Za-z_$][\w$]*/g))
    dependencies.push({ code: 'ST_PLAY_BROWSER_STORAGE_UNCOLLECTED', scriptId: script.id, expression: match[0], reason: 'Enabled original script storage is outside native JSONL/card/settings' });
  return { format: 'st-native-work-save@1', runtimeId: 'sillytavern', workId, selectedSessionId: sessionId,
    card: { json: card, png: { path: 'characters/' + workId, bytesBase64: png.toString('base64') } },
    chats, assets, externalStorage,
    runtimeResources: runtimeManifest ? { contract: runtimeManifest.contract, profile: runtimeManifest.profile,
      inventory: runtimeManifest.inventory,
      licenses: runtimeManifest.licenses.map(({ name, license, file, bytes }) => ({ name, license, file, bytes })) } : null,
    memory: { enabled: memory?.enabled === true, configuration: copy(memory ?? { enabled: false }) }, dependencies };
}
