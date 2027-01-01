/** 馆长：以固定 seed 和权威 records 重建当前材料，不经模型 backend。 */
import { fold, pathKey } from '../fold.mjs';

export async function execute(packet) {
  const { intent, records, seed } = readPayload(packet);
  if (!Array.isArray(records) || !Array.isArray(packet.worldRecords)) {
    throw new TypeError('five-demo curator: records 必须由正式记录读取与声明自动材料提供');
  }
  if (JSON.stringify(records) !== JSON.stringify(packet.worldRecords)) {
    throw new Error('five-demo curator: 显式交接与自动 records 不属于同一份已提交材料');
  }
  return { text: JSON.stringify(curate({ intent, records: packet.worldRecords, seed })) };
}

function curate({ intent, records, seed }) {
  const state = fold([
    { entries: Array.isArray(seed?.entries) ? seed.entries : [] },
    ...records
  ]);
  const { values } = state;
  const entities = { places: new Map(), actors: new Map() };
  for (const [key, value] of values) {
    const path = JSON.parse(key);
    if (path.length < 2) continue;
    const bucket = entities[path[0]];
    if (!(bucket instanceof Map)) continue;
    const [, id, ...rest] = path;
    const current = bucket.get(id) ?? { id };
    bucket.set(id, rest.length === 0
      ? { id, ...(isObject(value) ? value : { value }) }
      : assignPath(current, rest, value));
  }

  const player = entities.actors.get('player') ?? {};
  const locationId = typeof player.location === 'string' ? player.location : 'entrance';
  const here = entities.places.get(locationId) ?? null;
  const places = [...entities.places.values()];
  const actors = [...entities.actors.values()];
  const clock = values.get(pathKey(['clock', 'elapsedMinutes']));

  return {
    location: here,
    visiblePlaces: here === null ? [] : [here],
    visibleActors: actors.filter((actor) => actor.id === 'player' || actor.location === locationId),
    // 已记录地点/实体引用与当前可见材料分列；重返不能把已知地点再次生成。
    recordedPlaces: places,
    recordedActors: actors,
    clock: { elapsedMinutes: typeof clock === 'number' ? clock : 0 },
    rules: Array.isArray(seed?.rules) ? seed.rules : [],
    notes: state.notes.length,
    placeCount: places.length,
    intent
  };
}

function assignPath(base, path, value) {
  const root = structuredClone(base);
  let cursor = root;
  for (const segment of path.slice(0, -1)) {
    if (!isObject(cursor[segment])) cursor[segment] = {};
    cursor = cursor[segment];
  }
  cursor[path[path.length - 1]] = structuredClone(value);
  return root;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readPayload(packet) {
  const message = packet.messages.find((candidate) => candidate.role === 'user');
  if (!message) throw new TypeError('five-demo curator: 缺少明确交接材料');
  const payload = JSON.parse(message.content);
  if (!isObject(payload)) throw new TypeError('five-demo curator: 交接材料必须为 JSON 对象');
  return payload;
}
