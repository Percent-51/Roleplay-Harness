export const STAGE_FORMAT = 'rph-stage-pack/v1';
const image = /\.(?:png|webp|jpe?g)$/i;
const sound = /\.(?:ogg|mp3|wav)$/i;
const label = value => typeof value === 'string' && value.trim() && value.length <= 256 &&
  !['__proto__', 'constructor', 'prototype'].includes(value) && !/[\x00-\x1f]/.test(value);
function requirePack(ok, code = 'STAGE_PACK') {
  if (!ok) throw Object.assign(new Error(code), { code });
}
function entries(value) {
  requirePack(value && typeof value === 'object' && !Array.isArray(value));
  const rows = Object.entries(value);
  requirePack(rows.every(([key]) => label(key)));
  return rows;
}
export function safeKey(path) {
  return typeof path === 'string' && path.length <= 512 && !/[\\:%?#*"<>|\x00-\x1f\x7f]/.test(path) &&
    path.split('/').every(part => part && !part.startsWith('.') && !/[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}
export function validateStagePack(pack) {
  requirePack(pack?.format === STAGE_FORMAT && Array.isArray(pack.credits));
  for (const credit of pack.credits) {
    requirePack(credit && ['author', 'license', 'text'].some(k => typeof credit[k] === 'string' && credit[k].trim()));
    for (const [key, value] of Object.entries(credit)) {
      requirePack(key === 'paths' ? Array.isArray(value) && value.every(safeKey) : typeof value === 'string');
    }
  }
  function resources(table, pattern) {
    for (const [, key] of entries(table)) requirePack(safeKey(key) && pattern.test(key), 'STAGE_ASSET');
  }
  for (const [, character] of entries(pack.characters ?? {})) {
    requirePack(character && typeof character === 'object' && !Array.isArray(character));
    requirePack(character.aliases === undefined || Array.isArray(character.aliases) && character.aliases.every(label));
    if (character.defaultEmotion !== undefined) requirePack(label(character.defaultEmotion));
    resources(character.expressions ?? {}, image);
  }
  for (const [, variants] of entries(pack.scenes ?? {})) resources(variants, image);
  for (const group of ['bgm', 'sfx']) resources(pack[group] ?? {}, sound);
  for (const [group, names] of entries(pack.aliases ?? {})) {
    requirePack(['scenes', 'bgm', 'sfx'].includes(group));
    for (const [, key] of entries(names)) requirePack(label(key) && Object.hasOwn(pack[group] ?? {}, key));
  }
  return pack;
}

const own = (table, key) => table && key && Object.hasOwn(table, key) ? table[key] : undefined;
function preferred(table, order, available) {
  if (!table) return null;
  for (const key of new Set([...order, ...Object.keys(table)])) {
    const asset = own(table, key);
    if (asset && (!available || available.has(asset))) return { key, asset };
  }
  return null;
}

// Complete frames support seeking without replaying earlier audio events.
export function resolveStage(beats, pack, { available } = {}) {
  if (pack) validateStagePack(pack);
  const { characters = {}, scenes = {}, aliases = {}, bgm = {}, sfx = {} } = pack ?? {};
  function name(group, table, hint) {
    return own(table, hint) ? hint : own(aliases[group], hint);
  }
  function track(group, table, hint) {
    const asset = own(table, name(group, table, hint));
    return asset && (!available || available.has(asset)) ? asset : null;
  }
  let scene, time, music = null, previous = null;
  const roster = new Map();
  return beats.map((beat, index) => {
    const place = name('scenes', scenes, beat.sceneHint) ?? beat.sceneHint;
    if (place && scene !== place) {
      scene = place;
      roster.clear();
    }
    time = beat.timeOfDay ?? time;
    const variants = own(scenes, scene) ?? own(scenes, 'default');
    const background = preferred(variants, [time, 'default', 'day'], available)?.asset ?? null;
    const transition = index === 0 ? 'cut' : background === previous ? 'hold' : 'fade';
    previous = background;
    for (const person of beat.present ?? []) if (!roster.has(person) && own(characters, person)) roster.set(person, null);
    if (own(characters, beat.speaker)) roster.set(beat.speaker, beat.emotion ?? roster.get(beat.speaker));
    const portraits = [];
    for (const [person, emotion] of roster) {
      const character = characters[person];
      const pick = preferred(character.expressions, [emotion, character.defaultEmotion, 'neutral', 'default'], available);
      if (pick) portraits.push({ name: person, emotion: pick.key, asset: pick.asset, active: person === beat.speaker });
    }
    const next = beat.bgmHint ? track('bgm', bgm, beat.bgmHint) : music;
    const bgmAction = music === next ? 'keep' : next ? 'play' : 'stop';
    music = next;
    return { background, portraits, transition, bgm: music, bgmAction, sfx: track('sfx', sfx, beat.sfxHint) };
  });
}
