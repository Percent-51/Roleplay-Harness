// Static projection of dsh-asset-library/src/asset-packs/{figure,sprite,manifest}.js.
// Format reference: flizzywine and dsh-tavern contributors, GNU AGPL-3.0.
import { check } from './zip.mjs';
import { safeKey } from './asset-pack.mjs';

const need = value => check(value, 'DSH_PACK');
const exists = value => check(value, 'DSH_REFERENCE');
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const text = value => typeof value === 'string' && value.trim().length > 0;
export const uuid = value => text(value) && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const short = value => text(value) && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const normal = new Map(Object.entries({ calm: 'neutral', joy: 'happy', smile: 'happy', anger: 'angry',
  surprise: 'surprised', crying: 'sad', 平和: 'neutral', 喜悦: 'happy', 愤怒: 'angry', 悲伤: 'sad', 害羞: 'shy', 惊讶: 'surprised', 严肃: 'serious' }));
export function normalizeMood(key) { return normal.get(key) ?? key; }

function character(figure, sprites, lookup, warnings) {
  need(text(figure.name) && typeof figure.enabled === 'boolean' && Array.isArray(figure.outfits) &&
    Array.isArray(figure.aliases ?? []) && (figure.aliases ?? []).every(text));
  const selected = figure.outfits.find(outfit => outfit?.enabled === true);
  if (figure.outfits.length > 1) warnings.add('FIRST_ENABLED_OUTFIT');
  const expressions = Object.create(null);
  for (const outfit of figure.outfits) {
    need(short(outfit?.key) && typeof outfit.enabled === 'boolean' && record(outfit.avatars ?? {}));
    check(!outfit.live2d && !outfit.spine, 'DSH_UNSUPPORTED');
    const pictures = new Map();
    for (const [key, hash] of Object.entries(outfit.avatars ?? {})) pictures.set(key, lookup(hash, 'image'));
    if (outfit.sprite) {
      const { manifestKey, assets, imagePools } = outfit.sprite;
      const sprite = sprites.get(manifestKey);
      exists(sprite && record(assets));
      const layered = sprite.kind === 'layered-static-sprites';
      if (layered) warnings.add('STATIC_BASE_ONLY');
      const images = new Map();
      for (const [source, hash] of Object.entries(assets)) {
        need(safeKey(source)); lookup(hash, 'image');
      }
      for (const [key, view] of Object.entries(sprite.images ?? sprite.emotions)) {
        const source = layered ? view.stage?.src : view.src;
        exists(safeKey(source) && Object.hasOwn(assets, source));
        images.set(key, lookup(assets[source], 'image'));
      }
      if (figure.schemaVersion === 2) {
        need(sprite.images && record(imagePools));
        for (const [key, pool] of Object.entries(imagePools)) {
          exists(Array.isArray(pool?.imageIds) && pool.imageIds.includes(pool.defaultImageId) && pool.imageIds.every(id => images.has(id)));
          pictures.set(key, images.get(pool.defaultImageId));
        }
      } else {
        need(sprite.emotions);
        for (const [key, image] of images) pictures.set(key, image);
      }
    } else if (pictures.size) warnings.add('AVATAR_ONLY');
    if (outfit !== selected) continue;
    for (const [key, image] of pictures) expressions[key] = image;
    for (const [key, target] of Object.entries(outfit.fallbackTo ?? {})) if (pictures.has(target)) expressions[key] ??= pictures.get(target);
    for (const [key, image] of Object.entries(expressions)) expressions[normalizeMood(key)] ??= image;
    for (const row of figure.emotions ?? []) {
      if (normal.has(row.label) && expressions[row.id]) expressions[normal.get(row.label)] ??= expressions[row.id];
    }
  }
  if (!figure.enabled || !selected) return null;
  const defaultEmotion = selected.defaultEmotion ?? figure.emotions?.[0]?.id ?? 'neutral';
  return { expressions, defaultEmotion, aliases: figure.aliases ?? [] };
}

const groups = new Map([['backgrounds', 'scenes'], ['music', 'bgm'], ['sfx', 'sfx']]);
function bindAsset(row, lookup, pack, warnings) {
  const group = groups.get(row.kind);
  need(short(row.id) && text(row.name) && typeof row.enabled === 'boolean');
  if (!group) { warnings.add('UNMAPPED_ASSET_KIND'); return; }
  const variants = row.variants;
  const options = variants ? variants.entries : [{ id: 'default', content: row }];
  const primary = variants ? variants.default : 'default';
  need(Array.isArray(options) && options.some(item => item?.id === primary) &&
    new Set(options.map(item => item.id)).size === options.length);
  const choices = Object.create(null);
  for (const { id, content } of options) {
    need(short(id) && record(content));
    if (content.media === null && content.pendingMedia) { warnings.add('PENDING_MEDIA'); continue; }
    choices[id] = lookup(content.media, group === 'scenes' ? 'image' : 'audio');
  }
  if (!row.enabled || !Object.keys(choices).length) return;
  const table = pack[group], aliases = pack.aliases[group];
  let key = row.name;
  if (Object.hasOwn(table, key)) {
    warnings.add('DUPLICATE_ASSET_NAME');
    key = row.name + ' (' + row.id + ')';
    need(!Object.hasOwn(table, key));
  }
  const fallback = choices[primary] ?? Object.values(choices)[0];
  if (group === 'scenes') table[key] = { ...choices, default: fallback };
  else {
    if (variants) warnings.add('DEFAULT_AUDIO_VARIANT');
    table[key] = fallback;
  }
  need(Array.isArray(row.aliases ?? []) && Array.isArray(row.recall?.keywords ?? []));
  const names = [row.id, ...(row.aliases ?? []), ...(row.recall?.keywords ?? [])];
  for (const name of names) if (text(name) && name.length <= 256 && name !== key) aliases[name] ??= key;
}

export function projectAssets(manifest, read, pack, warnings) {
  const lookup = (hash, type) => {
    const blob = manifest.blobs[hash];
    exists(typeof hash === 'string' && blob?.mime?.startsWith(type + '/'));
    return read.prefix + 'media/' + hash + '.' + blob.ext;
  };
  const sprites = new Map();
  for (const [key, path] of Object.entries(manifest.sprites)) {
    need(short(key) && path === 'sprites/' + key + '/manifest.json');
    const sprite = read.json(path);
    const flat = sprite.kind === 'static-sprites';
    need(flat || sprite.kind === 'layered-static-sprites');
    const modern = manifest.schemaVersion === 2;
    need(sprite.version === (flat ? 1 : 2) + Number(modern) && record(modern ? sprite.images : sprite.emotions));
    sprites.set(key, sprite);
  }
  const seen = new Set();
  for (const id of manifest.figures) {
    need(uuid(id) && !seen.has(id)); seen.add(id);
    const figure = read.json('figures/' + id + '.json');
    need(figure.id === id && figure.schemaVersion === manifest.schemaVersion);
    const row = character(figure, sprites, lookup, warnings);
    if (!row) continue;
    need(!Object.hasOwn(pack.characters, figure.name));
    pack.characters[figure.name] = row;
    read.figures.set(id, figure.name);
  }
  for (const row of manifest.assets) {
    const key = row.kind + '/' + row.id;
    need(!seen.has(key)); seen.add(key);
    bindAsset(row, lookup, pack, warnings);
  }
}
