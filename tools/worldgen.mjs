/**
 * 程序化世界包生成器（零 token）。
 * 用法：
 *   node tools/worldgen.mjs --seed demo --places 5 --doors 2
 *   node tools/worldgen.mjs --seed demo --places 5 --mermaid
 *   node tools/worldgen.mjs --seed demo --places 5 --out pack.json
 *
 * 产物是符合世界包规范的 JSON：places / connections / objects / items / intentAliases。
 * 只生成结构，不写剧情；命名使用固定词池，确定性来自 seed。
 */
import { writeFileSync } from 'node:fs';

const PLACE_POOL = [
  { id: 'hall', name: '门厅' },
  { id: 'corridor', name: '走廊' },
  { id: 'kitchen', name: '厨房' },
  { id: 'store', name: '储藏室' },
  { id: 'yard', name: '院子' },
  { id: 'workshop', name: '工坊' },
  { id: 'study', name: '书房' },
  { id: 'cellar', name: '地窖' },
  { id: 'attic', name: '阁楼' },
  { id: 'washroom', name: '水房' }
];

const ITEM_POOL = [
  { itemId: 'eggs', name: '鸡蛋', weight: 0.1, tags: ['consumable'] },
  { itemId: 'bread', name: '面包', weight: 0.2, tags: ['consumable'] },
  { itemId: 'bolt', name: '螺栓', weight: 0.1 },
  { itemId: 'sack', name: '麻袋', weight: 0.2 }
];

const CONTAINER_NAMES = ['木箱', '柜子', '橱柜', '箱子', '储物架'];
const PROP_NAMES = [
  { type: 'table', name: '桌子' },
  { type: 'bench', name: '长凳' },
  { type: 'barrel', name: '木桶' },
  { type: 'shelf', name: '架子' },
  { type: 'bed', name: '床' }
];

function hashSeed(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let value = seed;
  return () => {
    value |= 0;
    value = (value + 0x6D2B79F5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, random) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function sanitizeId(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'world';
}

export function generateWorldPack({
  seed = 'demo', places = 5, doors = 2, lockedDoors = 1
} = {}) {
  if (!Number.isInteger(places) || places < 2 || places > 10) {
    throw new Error('places must be an integer between 2 and 10');
  }
  if (!Number.isInteger(doors) || doors < 0 || doors > places - 1) {
    throw new Error('doors must be between 0 and places-1');
  }
  if (!Number.isInteger(lockedDoors) || lockedDoors < 0 || lockedDoors > doors) {
    throw new Error('lockedDoors must be between 0 and doors');
  }

  const random = mulberry32(hashSeed(seed));
  const chosenPlaces = shuffled(PLACE_POOL, random).slice(0, places);
  const placeIds = chosenPlaces.map((place) => place.id);

  const world = {
    id: `gen-${sanitizeId(seed)}`,
    pack: {
      id: `gen-${sanitizeId(seed)}`,
      version: '0.2.0',
      defaultNpcLocation: placeIds[0],
      intentAliases: {}
    },
    places: {},
    connections: [],
    npcs: {},
    objects: {},
    items: {}
  };

  for (const place of chosenPlaces) {
    world.places[place.id] = { id: place.id, name: place.name };
  }

  // 主链 + 少量捷径，保证连通并留出绕路
  const connectionKeys = new Set();
  const addConnection = (from, to, doorId = null, minutes = 1) => {
    const key = [from, to].sort().join('|');
    if (connectionKeys.has(key)) return;
    connectionKeys.add(key);
    world.connections.push({
      from, to,
      ...(doorId ? { doorId } : {}),
      bidirectional: true,
      minutes
    });
  };

  for (let index = 0; index < placeIds.length - 1; index += 1) {
    addConnection(placeIds[index], placeIds[index + 1], null, random() < 0.35 ? 2 : 1);
  }
  for (let index = 0; index < placeIds.length - 2; index += 1) {
    if (random() < 0.4) {
      addConnection(placeIds[index], placeIds[index + 2], null, random() < 0.3 ? 3 : 2);
    }
  }

  // 容器与道具
  const usedItems = new Map();
  for (let index = 0; index < placeIds.length; index += 1) {
    const placeId = placeIds[index];
    const item = ITEM_POOL[index % ITEM_POOL.length];
    usedItems.set(item.itemId, item);
    const containerId = `container_${placeId}`;
    world.objects[containerId] = {
      id: containerId,
      name: CONTAINER_NAMES[index % CONTAINER_NAMES.length],
      place: placeId,
      initialContents: [{ itemId: item.itemId, quantity: 2 + (index % 3) }]
    };

    const prop = PROP_NAMES[index % PROP_NAMES.length];
    const propId = `${prop.type}_${placeId}`;
    world.objects[propId] = { id: propId, name: prop.name, place: placeId };

    if (index === 1) {
      const cartId = `cart_${placeId}`;
      world.objects[cartId] = {
        id: cartId,
        name: '板车',
        place: placeId,
        portable: true,
        initialContents: [{ itemId: 'sack', quantity: 1 }]
      };
      world.objects[`container_${placeId}`].initialContents.push({ objectId: cartId, quantity: 1 });
      usedItems.set('sack', ITEM_POOL.find((entry) => entry.itemId === 'sack'));
    }
    if (index === placeIds.length - 1) {
      world.places[placeId].dark = true;
      world.objects[`lantern_${placeId}`] = {
        id: `lantern_${placeId}`,
        name: '提灯',
        place: placeId,
        light: { level: 2 }
      };
    }
  }

  // 门：从已有连接中挑选，锁门各自配钥匙（钥匙放在起点容器，保证可达）
  const doorable = shuffled(world.connections.filter((connection) => !connection.doorId), random);
  const doorCount = Math.min(doors, doorable.length);
  const lockedCount = Math.min(lockedDoors, doorCount);
  const lockedFrom = doorCount - lockedCount;
  const startContainer = world.objects[`container_${placeIds[0]}`];
  for (let index = 0; index < doorCount; index += 1) {
    const connection = doorable[index];
    const doorId = `door_${index + 1}`;
    const locked = index >= lockedFrom;
    const keyItemId = locked ? `key_${doorId}` : null;
    world.objects[doorId] = {
      id: doorId,
      name: `${world.places[connection.from].name}的门`,
      place: connection.from,
      door: {
        closed: true,
        locked,
        noiseLevel: 1 + Math.floor(random() * 3),
        ...(keyItemId ? { keyItemId } : {})
      }
    };
    connection.doorId = doorId;
    if (keyItemId) {
      world.items[keyItemId] = {
        itemId: keyItemId,
        name: `${world.places[connection.from].name}的钥匙`,
        weight: 0.01,
        tags: ['key']
      };
      startContainer.initialContents.push({ itemId: keyItemId, quantity: 1 });
    }
  }

  for (const item of usedItems.values()) {
    if (item) world.items[item.itemId] = structuredClone(item);
  }
  world.items.torch = {
    itemId: 'torch', name: '火把', weight: 0.3, tags: ['light'],
    light: { level: 2 }, use: { light: 3, minutes: 1 }
  };

  const firstContainer = world.objects[`container_${placeIds[0]}`];
  const firstItem = firstContainer.initialContents[0];
  world.pack.intentAliases = {
    take: {
      objectId: firstContainer.id,
      itemId: firstItem.itemId,
      objectWords: [firstContainer.name],
      itemWords: [world.items[firstItem.itemId].name]
    },
    put: {
      objectId: firstContainer.id,
      itemId: firstItem.itemId,
      objectWords: [firstContainer.name],
      itemWords: [world.items[firstItem.itemId].name]
    }
  };

  return world;
}

function reachablePlaces(world, { respectLocks = false } = {}) {
  const connections = Array.isArray(world.connections) ? world.connections : [];
  const start = Object.keys(world.places || {})[0];
  if (!start) return new Set();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const connection of connections) {
      let other = null;
      if (connection.from === current) other = connection.to;
      else if (connection.bidirectional !== false && connection.to === current) other = connection.from;
      if (!other || seen.has(other)) continue;
      if (respectLocks && connection.doorId) {
        const door = world.objects[connection.doorId];
        if (door?.door?.locked) continue;
      }
      seen.add(other);
      queue.push(other);
    }
  }
  return seen;
}

export function validateWorldPack(world) {
  const errors = [];
  if (!world || typeof world !== 'object') return ['world_not_object'];
  const places = world.places || {};
  const objects = world.objects || {};
  const items = world.items || {};
  if (!Object.keys(places).length) errors.push('places_empty');
  if (!Array.isArray(world.connections)) errors.push('connections_invalid');
  const connections = Array.isArray(world.connections) ? world.connections : [];

  for (const [id, place] of Object.entries(places)) {
    if (place.id !== id) errors.push(`place_key_mismatch:${id}`);
  }
  for (const [id, object] of Object.entries(objects)) {
    if (object.id !== id) errors.push(`object_key_mismatch:${id}`);
    if (object.place && !places[object.place]) errors.push(`object_place_unknown:${id}`);
    if (object.portable !== undefined && typeof object.portable !== 'boolean') {
      errors.push(`object_portable_invalid:${id}`);
    }
    for (const entry of object.initialContents || []) {
      if (entry.itemId) {
        if (!items[entry.itemId]) errors.push(`content_item_unknown:${id}:${entry.itemId}`);
        if (!Number.isFinite(entry.quantity) || entry.quantity <= 0) {
          errors.push(`content_quantity_invalid:${id}:${entry.itemId}`);
        }
      }
      if (entry.objectId) {
        if (!objects[entry.objectId]) errors.push(`content_object_unknown:${id}:${entry.objectId}`);
        else if (objects[entry.objectId].portable !== true) errors.push(`content_object_not_portable:${id}:${entry.objectId}`);
        if (entry.quantity !== 1) errors.push(`content_object_quantity_invalid:${id}:${entry.objectId}`);
      }
    }
  }
  for (const [index, connection] of connections.entries()) {
    if (!places[connection.from]) errors.push(`connection_from_unknown:${index}`);
    if (!places[connection.to]) errors.push(`connection_to_unknown:${index}`);
    if (connection.minutes !== undefined
      && (!Number.isInteger(connection.minutes) || connection.minutes <= 0)) {
      errors.push(`connection_minutes_invalid:${index}`);
    }
    if (connection.doorId) {
      const door = objects[connection.doorId];
      if (!door) errors.push(`connection_door_unknown:${index}:${connection.doorId}`);
      else if (!door.door) errors.push(`connection_door_not_door:${index}:${connection.doorId}`);
    }
  }

  const topo = reachablePlaces(world);
  for (const placeId of Object.keys(places)) {
    if (!topo.has(placeId)) errors.push(`place_unreachable:${placeId}`);
  }

  const reachableWithoutKeys = reachablePlaces(world, { respectLocks: true });
  for (const [id, object] of Object.entries(objects)) {
    const keyId = object.door?.keyItemId;
    if (!keyId) continue;
    if (!items[keyId]) errors.push(`key_item_unknown:${id}:${keyId}`);
    const keyHeldBy = Object.values(objects).some((candidate) =>
      (candidate.initialContents || []).some((entry) =>
        entry.itemId === keyId && Number(entry.quantity) > 0)
      && reachableWithoutKeys.has(candidate.place));
    if (!keyHeldBy) errors.push(`key_unreachable:${id}:${keyId}`);
  }

  const aliases = world.pack?.intentAliases || {};
  if (aliases.take) {
    if (!objects[aliases.take.objectId]) errors.push('alias_take_object_unknown');
    if (!items[aliases.take.itemId]) errors.push('alias_take_item_unknown');
  }
  if (aliases.put) {
    if (!objects[aliases.put.objectId]) errors.push('alias_put_object_unknown');
    if (!items[aliases.put.itemId]) errors.push('alias_put_item_unknown');
  }
  return errors;
}

export function toMermaid(world) {
  const lines = ['graph LR'];
  for (const place of Object.values(world.places || {})) {
    lines.push(`  ${place.id}[${place.name}]`);
  }
  for (const connection of world.connections || []) {
    const door = connection.doorId ? world.objects?.[connection.doorId] : null;
    const label = door ? `${door.name}${door.door?.locked ? '（锁）' : ''}` : `${connection.minutes || 1}分`;
    lines.push(`  ${connection.from} -->|${label}| ${connection.to}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { seed: 'demo', places: 5, doors: 2, lockedDoors: 1, mermaid: false, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--mermaid') options.mermaid = true;
    else if (arg === '--seed') options.seed = argv[++index];
    else if (arg === '--places') options.places = Number(argv[++index]);
    else if (arg === '--doors') options.doors = Number(argv[++index]);
    else if (arg === '--locked-doors') options.lockedDoors = Number(argv[++index]);
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

if (process.argv[1] && process.argv[1].endsWith('worldgen.mjs')) {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('usage: node tools/worldgen.mjs --seed demo --places 5 --doors 2 [--mermaid] [--out pack.json]');
    process.exit(0);
  }
  const world = generateWorldPack(options);
  const errors = validateWorldPack(world);
  if (errors.length) {
    console.error(JSON.stringify({ ok: false, errors }, null, 2));
    process.exit(1);
  }
  if (options.out) writeFileSync(options.out, `${JSON.stringify(world, null, 2)}\n`);
  if (options.mermaid) console.log(toMermaid(world));
  else if (!options.out) console.log(JSON.stringify(world, null, 2));
  if (options.out) console.error(`wrote ${options.out} (${Object.keys(world.places).length} places)`);
}
