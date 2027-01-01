// Format reference (not a runtime dependency): flizzywine/dsh-tavern 9d03503,
// contributors, GNU AGPL-3.0. See examples/dafeiyu-card/{build,compress}.mjs,
// lib/domain/{card-archive,asset-packs}.js and dsh-asset-library/src/asset-packs/hash.js.
import { createHash } from 'node:crypto';
import { check, readStaticZip, utf8 } from './zip.mjs';
import { STAGE_FORMAT, safeKey, validateStagePack } from './asset-pack.mjs';
import { normalizeMood, projectAssets, record, text, uuid } from './dsh-assets.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const integrity = ok => check(ok, 'DSH_INTEGRITY');
const reference = ok => check(ok, 'DSH_REFERENCE');
const packCheck = ok => check(ok, 'DSH_PACK');
const table = () => Object.create(null);

// UTF-8 byte order is scalar order. Serialize keys explicitly, including numeric keys.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (!record(value)) return JSON.stringify(value);
  const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return '{' + keys.map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
function parse(bytes, code) {
  const source = utf8(bytes, code);
  // Reject duplicate property names (including escaped spellings) before JSON.parse can collapse them.
  const stack = [];
  let nodes = 0;
  for (let i = 0; i < source.length; i++) {
    const token = source[i];
    if (token === '{' || token === '[') {
      check(stack.length < 64, 'DSH_LIMIT');
      stack.push(token === '{' ? new Set() : null);
    } else if (token === '}' || token === ']') stack.pop();
    else if (token === '"') {
      const start = i;
      while (++i < source.length && source[i] !== '"') if (source[i] === '\\') i++;
      let at = i + 1;
      while (/\s/.test(source[at] ?? '')) at++;
      if (!stack.at(-1) || source[at] !== ':') continue;
      let name;
      try { name = JSON.parse(source.slice(start, i + 1)); } catch { check(false, code); }
      check(!stack.at(-1).has(name) && !['__proto__', 'constructor', 'prototype'].includes(name), code);
      stack.at(-1).add(name);
    }
    if (token === ',' || token === '{' || token === '[') check(++nodes <= 250000, 'DSH_LIMIT');
  }
  try { return JSON.parse(source); } catch { check(false, code); }
}
const types = new Map(Object.entries({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav' }));
export function mediaType(path, bytes) {
  const ext = path.split('.').at(-1).toLowerCase();
  const at = (offset, s) => bytes.subarray(offset, offset + s.length).equals(Buffer.from(s, 'latin1'));
  const valid = {
    png: () => at(0, '\x89PNG\r\n\x1a\n') && at(12, 'IHDR'),
    jpeg: () => at(0, '\xff\xd8\xff'),
    webp: () => at(0, 'RIFF') && at(8, 'WEBP') && at(12, 'VP8'),
    ogg: () => at(0, 'OggS\x00') && (at(27 + bytes[26], 'OpusHead') || at(27 + bytes[26], '\x01vorbis')),
    wav: () => at(0, 'RIFF') && at(8, 'WAVE'),
    mp3: () => at(0, 'ID3') || bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0,
  };
  check(types.has(ext) && valid[ext === 'jpg' ? 'jpeg' : ext](), 'DSH_TYPE');
  return types.get(ext);
}
function documents(files) {
  const used = new Set(), resources = new Map();
  function get(path) {
    reference(safeKey(path) && files.has(path));
    used.add(path); return files.get(path);
  }
  function json(path, code = 'DSH_PACK') {
    check(files.has(path), code);
    const data = parse(get(path), code);
    check(record(data), code);
    return data;
  }
  function media(path) {
    if (!resources.has(path)) {
      const bytes = get(path);
      resources.set(path, { mime: mediaType(path, bytes), bytes });
    }
    return resources.get(path);
  }
  return { get, json, media, resources, used };
}

function readPack(ref, doc, stage, warnings) {
  const prefix = ref.path;
  packCheck(uuid(ref.id) && text(ref.title) && text(prefix) && /^assets\/[^/]+\/$/.test(prefix) && safeKey(prefix + 'manifest.json') &&
    !/^assets\/(?:(?:icon|emotion|background|user_icon|other)\/|x_)/i.test(prefix));
  const manifestPath = prefix + 'manifest.json';
  const manifest = doc.json(manifestPath);
  const { contentHash, ...body } = manifest;
  packCheck(body.format === 'dsh-asset-pack' && ref.format === body.format && body.id === ref.id && text(body.name) &&
    [1, 2].includes(body.schemaVersion) && Array.isArray(body.files) && Array.isArray(body.figures) && Array.isArray(body.assets) &&
    record(body.sprites) && record(body.bundles) && record(body.blobs) && Array.isArray(body.credits ?? []) && Array.isArray(ref.credits ?? []));
  check(!Object.keys(body.bundles).length, 'DSH_UNSUPPORTED');
  integrity(sha(canonical(body)) === contentHash);
  const manifestBytes = doc.get(manifestPath);
  const hashes = new Map([['manifest.json', sha(manifestBytes)]]);
  let size = manifestBytes.length;
  const credits = new Set(), declared = new Set();
  for (const row of body.files) {
    packCheck(safeKey(row?.path) && !hashes.has(row.path));
    const data = doc.get(prefix + row.path);
    integrity(row.size === data.length && row.sha256 === sha(data));
    size += data.length; hashes.set(row.path, row.sha256);
    if (row.path.startsWith('credits/')) {
      check(/\.(md|json)$/.test(row.path), 'DSH_TYPE');
      if (row.path.endsWith('.json')) parse(data, 'DSH_PACK');
      credits.add(row.path); declared.add(row.path);
    }
  }
  const outer = createHash('sha256');
  for (const path of [...hashes.keys()].sort()) outer.update(path + '\0' + hashes.get(path) + '\n');
  integrity(ref.bytes === size && ref.contentHash === outer.digest('hex'));
  for (const path of body.credits ?? []) reference(credits.has(path));
  for (const path of ref.credits ?? []) reference(text(path) && path.startsWith(prefix) && credits.has(path.slice(prefix.length)));
  const origin = { packId: body.id, title: body.name, author: body.author ?? '', license: body.license ?? '' };
  if (!credits.size) {
    warnings.add('MISSING_CREDITS');
    stage.credits.push({ ...origin, text: body.name });
  }
  for (const path of credits) stage.credits.push({ ...origin, path: prefix + path, text: utf8(doc.get(prefix + path), 'DSH_PACK') });
  for (const item of body.assets) {
    packCheck(record(item) && Array.isArray(item.credits ?? []));
    if (!item.author && !item.license && !item.credits?.length) continue;
    for (const path of item.credits ?? []) reference(credits.has(path));
    stage.credits.push({ ...origin, kind: item.kind, assetId: item.id, text: item.name,
      author: item.author ?? origin.author, license: item.license ?? origin.license,
      paths: (item.credits ?? []).map(path => prefix + path) });
  }
  for (const [hash, blob] of Object.entries(body.blobs)) {
    packCheck(/^[a-f0-9]{64}$/.test(hash) && types.has(blob?.ext) && blob.mime === types.get(blob.ext));
    const path = 'media/' + hash + '.' + blob.ext;
    integrity(hashes.get(path) === hash);
    const { mime, bytes } = doc.media(prefix + path);
    integrity(bytes.length === blob.size && mime === blob.mime);
    declared.add(path);
  }
  const figures = new Map();
  projectAssets(manifest, { prefix, figures, json(path) {
    reference(hashes.has(path)); declared.add(path); return doc.json(prefix + path);
  } }, stage, warnings);
  reference(declared.size === body.files.length);
  return figures;
}
function recommendation(defaults, doc) {
  if (defaults.preset === undefined) return null;
  const ref = typeof defaults.preset === 'string' ? { path: defaults.preset } : defaults.preset;
  const valid = ok => check(ok, 'DSH_PRESET');
  valid(text(ref?.path) && /^presets\/[^/]+\.json$/.test(ref.path));
  const data = doc.json(ref.path, 'DSH_PRESET');
  valid(text(data.name) && Array.isArray(data.prompts) && data.prompts.length);
  const ids = new Set();
  for (const prompt of data.prompts) {
    valid(text(prompt?.identifier) && !ids.has(prompt.identifier) && ['system', 'assistant', 'user'].includes(prompt.role) &&
      typeof prompt.content === 'string' && (prompt.enabled === undefined || typeof prompt.enabled === 'boolean'));
    ids.add(prompt.identifier);
  }
  valid(Array.isArray(data.prompt_order ?? []));
  for (const row of data.prompt_order ?? []) valid(Array.isArray(row?.order) && row.order.every(item =>
    ids.has(item?.identifier) && typeof item.enabled === 'boolean'));
  return { path: ref.path, title: text(ref.title) ? ref.title : data.name, data };
}
function settings(value = {}) {
  check(record(value), 'DSH_MANIFEST');
  const result = {};
  if (['sidebar', 'body'].includes(value.statusBarPlacement)) result.statusBarPlacement = value.statusBarPlacement;
  if (record(value.backgroundTasks)) {
    result.backgroundTasks = {};
    for (const key of ['variables', 'posture']) if (typeof value.backgroundTasks[key] === 'boolean') result.backgroundTasks[key] = value.backgroundTasks[key];
  }
  for (const key of ['webSearch', 'sceneImages']) if (typeof value[key] === 'boolean') result[key] = value[key];
  return result;
}
function bindCard(card, doc, stage, packs) {
  const data = card.data;
  check(card.spec === 'chara_card_v3' && card.spec_version === '3.0' && text(data?.name) &&
    typeof data.description === 'string' && typeof data.first_mes === 'string' && Array.isArray(data.assets ?? []) &&
    (data.creator === undefined || typeof data.creator === 'string') && record(data.extensions ?? {}), 'DSH_CARD');
  const ext = data.extensions?.dsh_tavern ?? {};
  check(record(ext) && (ext.schemaVersion === undefined || ext.schemaVersion === 1) &&
    (ext.stage?.enabled === undefined || typeof ext.stage.enabled === 'boolean'), 'DSH_CARD');
  check(['assetBindings', 'openings', 'stage'].every(k => ext[k] === undefined || record(ext[k])), 'DSH_CARD');
  const bound = ext.assetBindings?.boundPackIds ?? [];
  reference(Array.isArray(bound) && bound.every(id => packs.has(id)));
  const lead = ext.openings?.lead;
  const name = lead ? packs.get(lead.packId)?.get(lead.figureId) : data.name;
  reference(text(name));
  const avatars = table();
  for (const asset of data.assets ?? []) {
    reference(text(asset?.uri) && asset.uri.startsWith('embeded://assets/') && text(asset.name));
    const path = asset.uri.slice('embeded://'.length);
    const media = doc.media(path);
    reference(asset.ext === path.split('.').at(-1));
    if (['emotion', 'icon'].includes(asset.type)) reference(media.mime.startsWith('image/'));
    if (asset.type === 'emotion') avatars[normalizeMood(asset.name)] = path;
  }
  if (Object.keys(avatars).length) {
    const role = stage.characters[name] ??= { expressions: table(), aliases: [] };
    for (const [key, path] of Object.entries(avatars)) role.expressions[key] ??= path;
  }
  if (ext.stage?.enabled !== undefined) return ext.stage.enabled;
  if (ext.stage?.dialogue !== undefined || ext.stage?.stage !== undefined) {
    return ext.stage.dialogue === true && ext.stage.stage === true;
  }
}

export function importDshCard(bytes) {
  const files = readStaticZip(bytes), doc = documents(files);
  const root = doc.json('dsh.json', 'DSH_MANIFEST');
  check(root.format === 'dshcard' && root.formatVersion === 1 && text(root.card?.title) && text(root.card.version) &&
    (root.card.author === undefined || typeof root.card.author === 'string') &&
    (root.requires === undefined || record(root.requires) && Number.isSafeInteger(root.requires.tavernApi) && root.requires.tavernApi > 0) &&
    Array.isArray(root.packs) && record(root.defaults ?? {}) && (root.defaults?.stage === undefined || typeof root.defaults.stage === 'boolean'), 'DSH_MANIFEST');
  check(!root.lock && !root.base && !root.textAssets && Array.isArray(root.plugins ?? []) && !root.plugins?.length &&
    Array.isArray(root.dependencies ?? []) && !root.dependencies?.length, 'DSH_UNSUPPORTED');
  const card = doc.json('card.json', 'DSH_CARD'), defaults = root.defaults ?? {};
  const preset = recommendation(defaults, doc);
  const packs = new Map(), paths = new Set(), warnings = new Set();
  const stagePack = { format: STAGE_FORMAT, characters: table(), scenes: table(), bgm: table(), sfx: table(),
    aliases: { scenes: table(), bgm: table(), sfx: table() }, credits: [] };
  for (const ref of root.packs) {
    packCheck(record(ref) && !packs.has(ref.id) && !paths.has(ref.path));
    paths.add(ref.path);
    try { packs.set(ref.id, readPack(ref, doc, stagePack, warnings)); }
    catch (cause) { if (cause instanceof TypeError) check(false, 'DSH_PACK'); throw cause; }
  }
  const enabled = bindCard(card, doc, stagePack, packs);
  reference(doc.used.size === files.size);
  try { validateStagePack(stagePack); } catch { check(false, 'DSH_PACK'); }
  const source = { format: root.format, formatVersion: root.formatVersion, title: root.card.title, version: root.card.version,
    author: root.card.author ?? card.data.creator ?? '', packs: root.packs.map(({ id, title, contentHash }) => ({ id, title, contentHash })) };
  return { card, preset, defaults: { stage: enabled ?? defaults.stage ?? false, settings: settings(defaults.settings) },
    stagePack, resources: doc.resources, credits: stagePack.credits, warnings: [...warnings], source };
}
