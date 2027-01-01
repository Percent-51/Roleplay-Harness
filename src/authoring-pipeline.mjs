import { contentHashOf } from './authoring.mjs';

/**
 * 10B：作者流水线的纯函数内核（意图 → 条目 → 校验 → 预览）。
 *
 * 只做两件事：
 * - `validateCandidates`：逐条校验「候选条目」，问题全部进 `issues`，**永不抛异常**；
 * - `previewCandidates`：把校验结果渲染成作者可读的预览 + 结构差异 + 影响面，
 *   **只读**，不修改传入的 `world` / `candidates` / `validation`。
 *
 * 明确不做：AI 调用、UI、文件读写、删除/重命名、多作者合并、`applyCandidates`。
 * 也不改 `src/authoring.mjs` 的任何既有语义——这里只**调用**它的 `contentHashOf`，
 * 复用「条目必须是可规范化的 JSON」这同一条定义，不自己重写一遍 JSON 规范化。
 *
 * 依赖边界：本文件只 import 相对路径（`./authoring.mjs`），没有裸包名，也没有
 * `node:` 以外的运行时依赖。同样的输入永远得到同样的输出（无时间/随机/IO）。
 */

/** 候选条目允许的 `kind`（与 World Package 既有结构一一对应，不发明新格式）。 */
export const AUTHORING_KINDS = Object.freeze([
  'place', 'connection', 'object', 'item', 'npc', 'lore', 'rule', 'prompt'
]);

/** 不允许出现在候选 `entry` **顶层**的运行时字段（`entry.profileMeta` 是合法的）。 */
export const RESERVED_ENTRY_FIELDS = Object.freeze([
  'state', 'revision', 'runId', 'branchId', 'epoch', 'commitReceipt', 'events'
]);

const KIND_SET = new Set(AUTHORING_KINDS);
const KNOWLEDGE_CLASSES = new Set(['public', 'npc_private', 'truth']);
const PRECISIONS = new Set(['full', 'partial', 'none']);

/** `place` 的 id 形状：小写字母开头，只含 `a-z 0-9 _ -`（规格 §3.3 只对 place 要求 slug）。 */
const SLUG_PATTERN = /^[a-z][a-z0-9_-]*$/;

/** `lore.text` 的建议长度上限（超过只给 warning，不阻止提交）。 */
const LORE_TEXT_WARN_LENGTH = 400;

/**
 * `rule` 的路径白名单与值类型（规格 §10 未定问题 1 的答案）。
 *
 * 答案：**在模块里显式维护一份冻结常量**，键取自
 * `templates/{empty,station}/rules/rules.json` 的现有结构。
 * 不新建 `schemas/authoring-paths.json`（任务卡只允许新建两个文件），
 * 也不在运行时读 `templates/`（本阶段不做文件 I/O）。新增允许路径只能改这里。
 */
const RULE_PATH_TYPES = Object.freeze({
  intentAliases: 'object',
  'time.dawnStart': 'number',
  'time.dayStart': 'number',
  'time.duskStart': 'number',
  'time.nightStart': 'number',
  'weather.periodMinutes': 'number',
  'weather.sequence': 'array',
  'boundaries.rating': 'string',
  'boundaries.note': 'string',
  demoChain: 'array'
});

/** `prompt` 的路径白名单与值类型（取自 `templates/` 下各包的 `prompts/style.json`）。 */
const PROMPT_PATH_TYPES = Object.freeze({
  'style.voice': 'string',
  'style.tense': 'string',
  'style.person': 'string',
  'style.sentenceLength': 'string',
  'style.rules': 'array',
  'opening.place': 'string',
  'opening.text': 'string',
  'boundaries.rating': 'string',
  'boundaries.note': 'string'
});

/** `intentAliases.<verb>.<leaf>`：动词段是小写标识符，叶子固定五种。 */
const INTENT_ALIAS_PATH = /^intentAliases\.[a-z][a-z0-9_]*\.(objectId|itemId|npcId|objectWords|itemWords)$/;
const INTENT_ALIAS_LEAF_TYPES = Object.freeze({
  objectId: 'string',
  itemId: 'string',
  npcId: 'string',
  objectWords: 'stringArray',
  itemWords: 'stringArray'
});

/** `rule` 各顶层键影响的动作（只做提示，不做裁决）。 */
const RULE_ACTION_HINTS = Object.freeze({
  intentAliases: ['take', 'put', 'check'],
  time: ['wait', 'move', 'journey'],
  weather: ['wait', 'move'],
  boundaries: [],
  demoChain: ['move', 'take', 'unlock', 'open', 'search']
});

/** `prompt` 各顶层键影响的输出。 */
const PROMPT_SURFACE_HINTS = Object.freeze({
  style: ['所有叙事'],
  opening: ['开场'],
  boundaries: ['所有叙事']
});

/** 知识分级 → 「谁会知道」的估算（只做提示）。 */
const LORE_AUDIENCE = Object.freeze({
  public: '公开：玩家与所有 NPC 都可以知道',
  npc_private: 'NPC 私有：只有持有该坐标的 NPC 或亲见者才知道',
  truth: '真相：默认无人知道，必须由披露门按证据放开'
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function issue(code, severity, field, message) {
  const value = { code, severity };
  if (isNonEmptyString(field)) value.field = field;
  value.message = message;
  return value;
}

function batchIssue(code, field, message) {
  return issue(code, 'error', field, message);
}

// --- 只读输入归一 ---------------------------------------------------------

/** 把 `places`/`objects`/`items` 这类容器归一成 id 集合（数组或键值对象都认）。 */
function idsOf(collection, { keyedBy = 'id', extraKeys = [] } = {}) {
  const ids = new Set();
  if (Array.isArray(collection)) {
    for (const entry of collection) {
      if (!isPlainObject(entry)) continue;
      for (const key of [keyedBy, ...extraKeys]) {
        if (isNonEmptyString(entry[key])) {
          ids.add(entry[key]);
          break;
        }
      }
    }
    return ids;
  }
  if (isPlainObject(collection)) {
    for (const [key, entry] of Object.entries(collection)) {
      ids.add(key);
      if (!isPlainObject(entry)) continue;
      for (const extra of [keyedBy, ...extraKeys]) {
        if (isNonEmptyString(entry[extra])) ids.add(entry[extra]);
      }
    }
  }
  return ids;
}

/** `lore` 的条目数组：`[...]` 或 `{ entries: [...] }` 两种既有写法。 */
function loreEntriesOf(world) {
  const sources = [world.lore, world.index];
  const entries = [];
  for (const source of sources) {
    if (Array.isArray(source)) {
      for (const entry of source) if (isPlainObject(entry)) entries.push(entry);
    } else if (isPlainObject(source) && Array.isArray(source.entries)) {
      for (const entry of source.entries) if (isPlainObject(entry)) entries.push(entry);
    }
  }
  return entries;
}

/**
 * `lore` 的既有「坐标」(subject, predicate) 集合：同批候选与既有条目都要比对。
 *
 * 规格 §3.3 的 lore 行只写「不得重复」，§6 的 `authoring_entry_duplicate` 写的是
 * 「同批或与既有内容重复」。这里按 §6 从严：既有坐标撞车也是 error——披露门就按
 * (subject, predicate) 取条目，两条同坐标会让「谁说了算」变成隐式裁决。
 * 既有条目里坐标不全的（只有 subject 或只有 predicate）忽略，不当成撞车。
 */
function loreCoordsOf(world) {
  const coords = new Set();
  for (const entry of loreEntriesOf(world)) {
    if (!isNonEmptyString(entry.subject) || !isNonEmptyString(entry.predicate)) continue;
    coords.add(`${entry.subject}\u0000${entry.predicate}`);
  }
  return coords;
}

/** `lore` 的既有 id 集合：条目 id 与键名都算。 */
function loreIdsOf(world) {
  const ids = new Set();
  for (const entry of loreEntriesOf(world)) {
    if (isNonEmptyString(entry.id)) ids.add(entry.id);
  }
  for (const source of [world.lore, world.index]) {
    if (isPlainObject(source) && !Array.isArray(source.entries)) {
      for (const key of Object.keys(source)) {
        if (isNonEmptyString(key) && key !== 'schemaVersion' && key !== 'about') ids.add(key);
      }
    }
  }
  return ids;
}

/** NPC 所在地点（`place` / `location` 两种既有写法都认）。 */
function npcPlacesOf(world) {
  const places = new Map();
  for (const npc of Object.values(isPlainObject(world.npcs) ? world.npcs : {})) {
    if (!isPlainObject(npc)) continue;
    const place = isNonEmptyString(npc.place) ? npc.place
      : (isNonEmptyString(npc.location) ? npc.location : null);
    if (!place) continue;
    if (!places.has(place)) places.set(place, []);
    if (isNonEmptyString(npc.id)) places.get(place).push(npc.id);
  }
  return places;
}

/**
 * 把 `options.world` 归一成只读视图。任何形状异常都退化成「空世界」：
 * 校验器不允许因为调用方传错 `world` 就抛异常。
 */
function worldViewOf(options) {
  const opts = isPlainObject(options) ? options : {};
  const world = isPlainObject(opts.world) ? opts.world : {};
  const places = idsOf(world.places);
  const connections = Array.isArray(world.connections)
    ? world.connections.filter((connection) => isPlainObject(connection))
    : [];
  const objects = isPlainObject(world.objects) ? world.objects : {};
  const lockedDoorPlaces = new Set();
  for (const connection of connections) {
    if (!isNonEmptyString(connection.doorId)) continue;
    const door = objects[connection.doorId];
    if (door?.door?.locked !== true) continue;
    if (isNonEmptyString(connection.from)) lockedDoorPlaces.add(connection.from);
    if (isNonEmptyString(connection.to)) lockedDoorPlaces.add(connection.to);
  }
  const startPlace = [
    world.startPlace,
    world.start?.place,
    world.pack?.startPlace,
    world.spawn
  ].find((value) => isNonEmptyString(value)) ?? (places.size ? [...places][0] : null);
  return {
    places,
    objects: idsOf(world.objects),
    items: idsOf(world.items, { keyedBy: 'itemId', extraKeys: ['id'] }),
    npcs: idsOf(world.npcs),
    loreEntries: loreEntriesOf(world),
    loreIds: loreIdsOf(world),
    loreCoords: loreCoordsOf(world),
    connections,
    rules: isPlainObject(world.rules) ? world.rules : null,
    prompts: isPlainObject(world.prompts) ? world.prompts : null,
    startPlace,
    npcPlaces: npcPlacesOf(world),
    lockedDoorPlaces
  };
}

/** 条目自身的 id（connection 没有 id；item 用 `itemId` 兼容既有模板）。 */
function entryIdOf(kind, entry) {
  if (!isPlainObject(entry)) return null;
  if (kind === 'connection') {
    if (!isNonEmptyString(entry.from) || !isNonEmptyString(entry.to)) return null;
    return `${entry.from}→${entry.to}`;
  }
  if (kind === 'rule' || kind === 'prompt') {
    return isNonEmptyString(entry.path) ? entry.path : null;
  }
  if (kind === 'item') {
    if (isNonEmptyString(entry.id)) return entry.id;
    return isNonEmptyString(entry.itemId) ? entry.itemId : null;
  }
  return isNonEmptyString(entry.id) ? entry.id : null;
}

/**
 * connection 的去重键。既有模板与 worldgen 都是双向的，所以默认按无向处理；
 * 显式 `bidirectional: false` 时才是有向（`a>b` 与 `b>a` 不同）。
 */
function connectionKey(connection) {
  const from = String(connection.from);
  const to = String(connection.to);
  return connection.bidirectional === false ? `${from}>${to}` : [from, to].sort().join('|');
}

function typeMatches(value, expected) {
  switch (expected) {
    case 'string': return isNonEmptyString(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'array': return Array.isArray(value);
    case 'object': return isPlainObject(value);
    case 'stringArray':
      return Array.isArray(value) && value.length > 0
        && value.every((item) => isNonEmptyString(item));
    default: return false;
  }
}

/** 解析 `rule` / `prompt` 的路径：命中白名单返回 `{ type }`，否则 `null`。 */
function resolveAuthoringPath(kind, path) {
  if (!isNonEmptyString(path)) return null;
  if (kind === 'rule') {
    if (Object.hasOwn(RULE_PATH_TYPES, path)) return { type: RULE_PATH_TYPES[path] };
    const alias = INTENT_ALIAS_PATH.exec(path);
    return alias ? { type: INTENT_ALIAS_LEAF_TYPES[alias[1]] } : null;
  }
  if (kind === 'prompt') {
    return Object.hasOwn(PROMPT_PATH_TYPES, path) ? { type: PROMPT_PATH_TYPES[path] } : null;
  }
  return null;
}

// --- 按 kind 的校验 -------------------------------------------------------

function checkReservedFields(entry, issues) {
  for (const key of RESERVED_ENTRY_FIELDS) {
    if (!Object.hasOwn(entry, key)) continue;
    issues.push(issue(
      'authoring_entry_reserved_field', 'error', key,
      `entry 顶层不允许运行时字段 ${key}（这类字段由内核维护，创作侧不能自带）`
    ));
  }
}

function validatePlace(entry, issues) {
  if (!isNonEmptyString(entry.id) || !SLUG_PATTERN.test(entry.id)) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'id',
      'place.id 必须是小写字母开头的 slug（仅 a-z 0-9 _ -）'
    ));
  }
  if (!isNonEmptyString(entry.name)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'name', 'place.name 必须是非空字符串'));
  }
}

function validateConnection(entry, issues, ctx) {
  const from = entry.from;
  const to = entry.to;
  if (!isNonEmptyString(from)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'from', 'connection.from 必须是非空字符串'));
  }
  if (!isNonEmptyString(to)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'to', 'connection.to 必须是非空字符串'));
  }
  if (isNonEmptyString(from) && isNonEmptyString(to) && from === to) {
    issues.push(issue('authoring_entry_invalid', 'error', 'to', 'connection.from 与 connection.to 不能相同'));
  }
  // 同批新增的 place 也算「已存在的 place」：先收集、再校验，与候选顺序无关。
  for (const [field, value] of [['from', from], ['to', to]]) {
    if (!isNonEmptyString(value)) continue;
    if (ctx.knownPlaces.has(value)) continue;
    issues.push(issue(
      'authoring_reference_dangling', 'error', field,
      `connection.${field} 指向不存在的地点：${value}`
    ));
  }
  if (!isNonEmptyString(from) || !isNonEmptyString(to)) return;
  const key = connectionKey(entry);
  if (ctx.existingConnections.has(key)) {
    issues.push(issue(
      'authoring_entry_duplicate', 'error', 'from',
      `世界包已存在同样的连接：${from} ↔ ${to}`
    ));
  } else if (ctx.batchConnections.has(key)) {
    issues.push(issue(
      'authoring_entry_duplicate', 'error', 'from',
      `同批已存在同样的连接：${from} ↔ ${to}`
    ));
  } else {
    ctx.batchConnections.add(key);
  }
  // 单点必经只是 warning（规格 §3.4）：提示作者「这条一断就断联」，不阻止提交。
  // 只对「两个既有地点之间新增唯一通路」报警：新建地点本来就需要一条入口，属正常。
  if (from === to) return;
  if (!ctx.existingPlaces.has(from) || !ctx.existingPlaces.has(to)) return;
  if (!ctx.adjacency.has(from) || !ctx.adjacency.has(to)) return;
  if (connectedWithout(ctx.adjacency, from, to)) return;
  issues.push(issue(
    'authoring_connection_single_point', 'warning', 'from',
    `${from} 与 ${to} 之间只有这一条通路（单点必经），被封住就会切断可达性`
  ));
}

function validateObject(entry, issues, ctx) {
  // 规格 §3.3 对 object 只要求 `id`/`name` 非空（slug 形状只约束 place）。
  if (!isNonEmptyString(entry.id)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'id', 'object.id 必须是非空字符串'));
  }
  if (!isNonEmptyString(entry.name)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'name', 'object.name 必须是非空字符串'));
  }
  // 既有模板把地点写在 `place`，规格写 `location`：两者都认，但必须给一个。
  const location = isNonEmptyString(entry.location) ? entry.location
    : (isNonEmptyString(entry.place) ? entry.place : null);
  if (!location) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'location',
      'object 需要 location（或既有写法 place）指向一个地点'
    ));
    return;
  }
  if (!ctx.knownPlaces.has(location)) {
    issues.push(issue(
      'authoring_reference_dangling', 'error', 'location',
      `object.location 指向不存在的地点：${location}`
    ));
  }
}

function validateItem(entry, issues) {
  const id = isNonEmptyString(entry.id) ? entry.id : entry.itemId;
  if (!isNonEmptyString(id)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'id', 'item.id 必须是非空字符串'));
  }
  if (!isNonEmptyString(entry.name)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'name', 'item.name 必须是非空字符串'));
  }
}

function validateNpc(entry, issues) {
  if (!isNonEmptyString(entry.id)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'id', 'npc.id 必须是非空字符串'));
  }
  if (!isNonEmptyString(entry.name)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'name', 'npc.name 必须是非空字符串'));
  }
  // `entry.profileMeta` 是合法扩展点（保留字段检查只看顶层键，不含这个）。
  if (Object.hasOwn(entry, 'profileMeta') && !isPlainObject(entry.profileMeta)) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'profileMeta',
      'npc.profileMeta 必须是普通对象'
    ));
  }
}

function validateLore(entry, issues, ctx) {
  const subject = entry.subject;
  const predicate = entry.predicate;
  if (!isNonEmptyString(subject)) {
    issues.push(issue(
      'authoring_lore_coordinate_missing', 'error', 'subject',
      'lore.subject 必须显式给出（披露门的坐标，不允许留空让运行时去猜）'
    ));
  }
  if (!isNonEmptyString(predicate)) {
    issues.push(issue(
      'authoring_lore_coordinate_missing', 'error', 'predicate',
      'lore.predicate 必须显式给出（披露门的坐标，不允许留空让运行时去猜）'
    ));
  }
  if (isNonEmptyString(subject) && isNonEmptyString(predicate)) {
    const key = `${subject}\u0000${predicate}`;
    if (ctx.loreCoords.has(key)) {
      issues.push(issue(
        'authoring_entry_duplicate', 'error', 'subject',
        `已有相同坐标的 lore：（${subject}, ${predicate}）`
      ));
    } else {
      ctx.loreCoords.add(key);
    }
  }
  if (!KNOWLEDGE_CLASSES.has(entry.knowledgeClass)) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'knowledgeClass',
      'lore.knowledgeClass 必须是 public / npc_private / truth 之一'
    ));
  }
  if (!isNonEmptyString(entry.text)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'text', 'lore.text 必须是非空字符串'));
  } else if (entry.text.length > LORE_TEXT_WARN_LENGTH) {
    issues.push(issue(
      'authoring_lore_text_long', 'warning', 'text',
      `lore.text 超过建议长度 ${LORE_TEXT_WARN_LENGTH} 字（实际 ${entry.text.length} 字）`
    ));
  }
  const precision = entry.precision;
  if (precision === undefined) return;
  if (!PRECISIONS.has(precision)) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'precision',
      'lore.precision 必须是 full / partial / none 之一'
    ));
    return;
  }
  if (precision !== 'partial') return;
  // 9D-2b 的规则前移到创作期：partial 必须给 partialText，且不能等于全文。
  const partialText = entry.partialText;
  if (!isNonEmptyString(partialText)) {
    issues.push(issue(
      'authoring_lore_partial_invalid', 'error', 'partialText',
      "lore.precision 为 'partial' 时必须提供非空 partialText"
    ));
    return;
  }
  if (partialText === entry.text) {
    issues.push(issue(
      'authoring_lore_partial_invalid', 'error', 'partialText',
      'lore.partialText 不能与 text 完全相同（等于把全文标成二手投影）'
    ));
  }
}

function validatePathEntry(kind, entry, issues) {
  const path = entry.path;
  if (!isNonEmptyString(path)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'path', `${kind}.path 必须是非空点分路径`));
    return;
  }
  const resolved = resolveAuthoringPath(kind, path);
  if (!resolved) {
    issues.push(issue(
      'authoring_rule_path_unknown', 'error', 'path',
      `${kind}.path 不在允许的白名单内：${path}`
    ));
    return;
  }
  if (!Object.hasOwn(entry, 'value')) {
    issues.push(issue('authoring_entry_invalid', 'error', 'value', `${kind}.value 缺失`));
    return;
  }
  if (!typeMatches(entry.value, resolved.type)) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'value',
      `${kind}.value 类型不符：${path} 需要 ${resolved.type}`
    ));
  }
}

/** 单条候选的校验。返回 `{ candidateId, kind, ok, issues }`。 */
function validateCandidate(record, ctx) {
  const { index, candidate } = record;
  const issues = [];

  if (!isPlainObject(candidate)) {
    issues.push(batchIssue(
      'authoring_candidate_invalid', 'candidate',
      `第 ${index + 1} 个候选不是普通对象`
    ));
    return { candidateId: null, kind: null, ok: false, issues };
  }

  const rawId = candidate.candidateId;
  let candidateId = null;
  if (!isNonEmptyString(rawId)) {
    issues.push(batchIssue('authoring_candidate_invalid', 'candidateId', 'candidateId 必须是非空字符串'));
  } else {
    candidateId = rawId;
    if (ctx.seenCandidateIds.has(rawId)) {
      issues.push(batchIssue('authoring_candidate_duplicate', 'candidateId', `candidateId 重复：${rawId}`));
    } else {
      ctx.seenCandidateIds.add(rawId);
    }
  }

  if (candidate.confidence === 'low') {
    issues.push(issue(
      'authoring_candidate_low_confidence', 'warning', 'confidence',
      'confidence 为 low：建议作者复核该候选（仅提示，不影响是否可提交）'
    ));
  }

  const kind = candidate.kind;
  const kindKnown = typeof kind === 'string' && KIND_SET.has(kind);
  if (!kindKnown) {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'kind',
      `kind 必须是 ${AUTHORING_KINDS.join(' / ')} 之一`
    ));
  }

  const entry = candidate.entry;
  if (!isPlainObject(entry)) {
    issues.push(issue('authoring_entry_invalid', 'error', 'entry', 'entry 必须是普通对象'));
    return { candidateId, kind: kindKnown ? kind : null, ok: false, issues };
  }

  checkReservedFields(entry, issues);

  // 用 9C-3b 的 `contentHashOf` 判定「是不是可规范化的 JSON」，不自己重写规范化。
  try {
    contentHashOf(entry);
  } catch {
    issues.push(issue(
      'authoring_entry_invalid', 'error', 'entry',
      'entry 不是可规范化的 JSON 值（含函数、循环引用、undefined、类实例、非枚举属性等）'
    ));
  }

  if (!kindKnown) return { candidateId, kind: null, ok: false, issues };

  const id = entryIdOf(kind, entry);
  if (id !== null && kind !== 'connection') {
    const key = `${kind}\u0000${id}`;
    if (ctx.batchIds.has(key)) {
      issues.push(batchIssue('authoring_entry_duplicate', 'id', `同批已存在 ${kind}:${id}`));
    } else {
      ctx.batchIds.add(key);
    }
    if (ctx.existingIds[kind]?.has(id)) {
      issues.push(batchIssue('authoring_entry_duplicate', 'id', `世界包已存在 ${kind}:${id}`));
    }
  }

  if (kind === 'place') validatePlace(entry, issues);
  else if (kind === 'connection') validateConnection(entry, issues, ctx);
  else if (kind === 'object') validateObject(entry, issues, ctx);
  else if (kind === 'item') validateItem(entry, issues);
  else if (kind === 'npc') validateNpc(entry, issues);
  else if (kind === 'lore') validateLore(entry, issues, ctx);
  else if (kind === 'rule') validatePathEntry('rule', entry, issues);
  else if (kind === 'prompt') validatePathEntry('prompt', entry, issues);

  return { candidateId, kind, ok: !issues.some((item) => item.severity === 'error'), issues };
}

function summarize(results) {
  const errors = results.reduce(
    (total, result) => total + result.issues.filter((item) => item.severity === 'error').length,
    0
  );
  const warnings = results.reduce(
    (total, result) => total + result.issues.filter((item) => item.severity === 'warning').length,
    0
  );
  const byKind = {};
  for (const result of results) {
    if (!result.kind) continue;
    byKind[result.kind] = (byKind[result.kind] ?? 0) + 1;
  }
  return {
    candidates: results.length,
    ok: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
    errors,
    warnings,
    byKind
  };
}

function invalidBatch(message) {
  return {
    ok: false,
    results: [],
    issues: [batchIssue('authoring_candidates_invalid', 'candidates', message)],
    summary: { candidates: 0, ok: 0, failed: 0, errors: 1, warnings: 0, byKind: {} }
  };
}

/**
 * 逐条校验候选条目。**永不抛异常**：任何输入问题都进 `issues`。
 *
 * @param {unknown} candidates 候选数组；不是数组 → 一条批次级 issue，`results` 为空
 * @param {{ world?: object }} [options] 只读 `options.world`，未知 key 忽略
 * @returns {{
 *   ok: boolean,
 *   results: Array<{ candidateId: string|null, kind: string|null, ok: boolean, issues: object[] }>,
 *   issues: object[],
 *   summary: { candidates: number, ok: number, failed: number, errors: number, warnings: number, byKind: object }
 * }}
 */
export function validateCandidates(candidates, options = {}) {
  try {
    if (!Array.isArray(candidates)) return invalidBatch('候选必须是数组');
    const world = worldViewOf(options);

    const ctx = {
      seenCandidateIds: new Set(),
      batchIds: new Set(),
      // 先装入既有的 (subject, predicate)，再逐条登记同批候选的坐标。
      loreCoords: new Set(world.loreCoords),
      batchConnections: new Set(),
      // 先收集本批合法 place，再校验 connection/object 的引用（不看候选顺序）。
      knownPlaces: new Set(world.places),
      existingPlaces: new Set(world.places),
      existingConnections: existingConnectionKeys(world),
      existingIds: {
        place: new Set(world.places),
        object: new Set(world.objects),
        item: new Set(world.items),
        npc: new Set(world.npcs),
        lore: new Set(world.loreIds)
      }
    };
    for (const candidate of candidates) {
      let isPlace = false;
      let entry = null;
      try {
        isPlace = isPlainObject(candidate) && candidate.kind === 'place';
        entry = isPlace ? candidate.entry : null;
      } catch {
        // 属性访问抛错（getter/Proxy）：留给逐条校验去报，这里只跳过收集。
        continue;
      }
      if (!isPlainObject(entry)) continue;
      if (isNonEmptyString(entry.id) && SLUG_PATTERN.test(entry.id)) ctx.knownPlaces.add(entry.id);
    }
    // 既有的连通图（只读副本）：单点必经的判断基于「世界包已有的边」。
    ctx.adjacency = buildAdjacency(ctx.knownPlaces, world.connections);

    const results = [];
    for (const [index, candidate] of candidates.entries()) {
      let checked;
      try {
        checked = validateCandidate({ index, candidate }, ctx);
      } catch {
        // 单条候选里的 getter/Proxy 抛错，只让这一条失败，不拖垮整批。
        checked = {
          candidateId: null,
          kind: null,
          ok: false,
          issues: [batchIssue(
            'authoring_candidate_invalid', 'candidate',
            `第 ${index + 1} 个候选无法读取（属性访问抛错）`
          )]
        };
      }
      results.push({
        candidateId: checked.candidateId,
        kind: checked.kind,
        ok: checked.ok,
        issues: checked.issues
      });
    }

    const summary = summarize(results);
    return { ok: summary.errors === 0, results, issues: [], summary };
  } catch {
    // 兜底：校验器自身出 bug 也不能把异常抛给调用方。
    return invalidBatch('候选无法校验（输入无法安全读取）');
  }
}

/** 既有连接的去重键集合（抽出来只是为了 `ctx` 字面量能保持扁平）。 */
function existingConnectionKeys(world) {
  const keys = new Set();
  for (const connection of world.connections) {
    if (!isNonEmptyString(connection.from) || !isNonEmptyString(connection.to)) continue;
    keys.add(connectionKey(connection));
  }
  return keys;
}

// --- 预览用的结构分析（全部只读） -----------------------------------------

function batchPlaceIds(world, candidates) {
  const ids = new Set(world.places);
  for (const candidate of candidates) {
    if (!isPlainObject(candidate) || candidate.kind !== 'place') continue;
    const entry = candidate.entry;
    if (isPlainObject(entry) && isNonEmptyString(entry.id) && SLUG_PATTERN.test(entry.id)) {
      ids.add(entry.id);
    }
  }
  return ids;
}

function batchConnectionsOf(candidates) {
  const connections = [];
  for (const candidate of candidates) {
    if (!isPlainObject(candidate) || candidate.kind !== 'connection') continue;
    if (isPlainObject(candidate.entry)) connections.push(candidate.entry);
  }
  return connections;
}

/**
 * 邻接表（按 `bidirectional` 语义建边）。可达性分析按无向处理——走廊可以往回走，
 * 所以「能不能到达」不区分方向；`bidirectional: false` 的边在**存在性**上仍然连通。
 */
function buildAdjacency(nodeIds, connections) {
  const adjacency = new Map();
  for (const id of nodeIds) adjacency.set(id, new Set());
  const link = (from, to) => {
    if (!adjacency.has(from)) adjacency.set(from, new Set());
    if (!adjacency.has(to)) adjacency.set(to, new Set());
    adjacency.get(from).add(to);
    adjacency.get(to).add(from);
  };
  for (const connection of connections) {
    const { from, to } = connection;
    if (!isNonEmptyString(from) || !isNonEmptyString(to) || from === to) continue;
    link(from, to);
  }
  return adjacency;
}

function reachableFrom(adjacency, start) {
  const seen = new Set();
  if (!adjacency.has(start)) return seen;
  seen.add(start);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift();
    for (const next of adjacency.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

/** 去掉 `from—to` 这条边后，`to` 是否仍能从 `from` 到达（用于环 / 单点必经判断）。 */
function connectedWithout(adjacency, from, to) {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const current = queue.shift();
    for (const next of adjacency.get(current) ?? []) {
      if (current === from && next === to) continue;
      if (current === to && next === from) continue;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen.has(to);
}

function graphOf(world, candidates) {
  const placeIds = batchPlaceIds(world, candidates);
  return buildAdjacency(placeIds, [...world.connections, ...batchConnectionsOf(candidates)]);
}

function impactOfPlace(entry, world, candidates) {
  const adjacency = graphOf(world, candidates);
  const id = entry.id;
  const degree = adjacency.get(id)?.size ?? 0;
  const reachable = world.startPlace ? reachableFrom(adjacency, world.startPlace) : new Set();
  const notes = [`连通度 ${degree}（连到它的路径数，双向各算一条）`];
  if (degree === 0) notes.push('会成为孤岛：没有任何连接指向它');
  if (world.startPlace && !reachable.has(id)) notes.push(`从起点 ${world.startPlace} 不可达`);
  return {
    notes,
    details: { degree, isolated: degree === 0, reachableFromStart: reachable.has(id) }
  };
}

function impactOfConnection(entry, world, candidates) {
  const adjacency = graphOf(world, candidates);
  const { from, to } = entry;
  if (!isNonEmptyString(from) || !isNonEmptyString(to) || from === to) {
    return { notes: ['端点不完整：无法估算连通影响'], details: { createsCycle: false, singlePoint: false } };
  }
  const createsCycle = connectedWithout(adjacency, from, to);
  const notes = [createsCycle
    ? '会形成环：两端之间已有通路，新连接成为备用路线'
    : '是两端之间唯一的通路（单点必经），被封住就会切断可达性'];
  if (world.lockedDoorPlaces.has(from) || world.lockedDoorPlaces.has(to)) {
    notes.push('端点连着锁门：若成环可能绕过该锁门（只做存在性提示，未做图可达性裁决）');
  }
  return { notes, details: { createsCycle, singlePoint: !createsCycle } };
}

function impactOfObject(entry, world) {
  const location = isNonEmptyString(entry.location) ? entry.location
    : (isNonEmptyString(entry.place) ? entry.place : null);
  if (!location) {
    return { notes: ['没有地点：无法判断谁看得见它'], details: { location: null } };
  }
  const npcsHere = world.npcPlaces.get(location) ?? [];
  const visibleFromStart = location === world.startPlace;
  const notes = [visibleFromStart
    ? `玩家初始位置（${location}）就能看见它`
    : `玩家初始位置（${world.startPlace ?? '未指定'}）看不见它，要移动到 ${location}`];
  notes.push(npcsHere.length ? `该地点的 NPC：${npcsHere.join(', ')}` : '该地点当前没有 NPC');
  return { notes, details: { location, visibleFromStart, npcsAtLocation: npcsHere } };
}

function impactOfLore(entry, world) {
  const notes = [LORE_AUDIENCE[entry.knowledgeClass] ?? '知识分级未知：无法估算谁会知道'];
  let conflictsWithExisting = false;
  if (isNonEmptyString(entry.subject) && isNonEmptyString(entry.predicate)) {
    conflictsWithExisting = world.loreEntries.some((existing) =>
      existing.subject === entry.subject && existing.predicate === entry.predicate);
    if (conflictsWithExisting) {
      notes.push(`既有 lore 已有坐标（${entry.subject}, ${entry.predicate}），可能相互覆盖`);
    }
  }
  if (isNonEmptyString(entry.id) && world.loreIds.has(entry.id)) {
    notes.push(`既有 lore 已存在 id：${entry.id}`);
  }
  return {
    notes,
    details: { knowledgeClass: entry.knowledgeClass ?? null, conflictsWithExisting }
  };
}

function impactOfNpc(entry, world, profile) {
  const notes = [];
  const missingProfileFields = [];
  if (isPlainObject(profile)) {
    const actions = Array.isArray(profile.actions) ? profile.actions : [];
    const domains = Array.isArray(profile.stateDomains) ? profile.stateDomains : [];
    if (!actions.includes('talk') && !actions.includes('ask')) missingProfileFields.push('actions.talk');
    if (!domains.includes('social')) missingProfileFields.push('stateDomains.social');
    notes.push(missingProfileFields.length
      ? `Profile 未声明 ${missingProfileFields.join(' / ')}，可能需要在 Profile 里补字段`
      : 'Profile 已声明 talk/ask 与 social，不需要新字段');
  } else {
    notes.push('未提供 profile：无法判断是否需要新的 Profile 字段');
  }
  if (isNonEmptyString(entry.id) && world.npcs.has(entry.id)) {
    notes.push(`世界包已有同名 NPC：${entry.id}`);
  }
  return {
    notes,
    details: { missingProfileFields, existingNpc: world.npcs.has(entry.id) }
  };
}

function impactOfPathEntry(kind, entry, world) {
  const path = isNonEmptyString(entry.path) ? entry.path : '';
  const prefix = path.split('.')[0];
  const hints = kind === 'rule' ? RULE_ACTION_HINTS : PROMPT_SURFACE_HINTS;
  const affected = hints[prefix] ?? [];
  const notes = [kind === 'rule'
    ? (affected.length ? `影响的动作：${affected.join(', ')}` : '影响所有动作')
    : (affected.length ? `影响的输出：${affected.join(', ')}` : '影响所有叙事输出')];
  const container = kind === 'rule' ? world.rules : world.prompts;
  notes.push(isPlainObject(container) && pathExists(container, path)
    ? `会覆盖既有值：${path}`
    : `会新增键：${path}`);
  return { notes, details: { path, affected } };
}

function impactOfItem(entry) {
  return {
    notes: ['物品进库存表；谁持有、放在哪里由提交时的世界包决定，这里不做裁决'],
    details: { itemId: entryIdOf('item', entry) }
  };
}

/** 点分路径是否已存在于目标对象（只读）。 */
function pathExists(target, path) {
  let cursor = target;
  for (const segment of String(path).split('.')) {
    if (!isPlainObject(cursor) || !Object.hasOwn(cursor, segment)) return false;
    cursor = cursor[segment];
  }
  return true;
}

function summaryOf(entry) {
  if (!isPlainObject(entry)) return '';
  for (const key of ['name', 'title', 'text', 'summary']) {
    if (isNonEmptyString(entry[key])) return entry[key].slice(0, 60);
  }
  if (isNonEmptyString(entry.from) && isNonEmptyString(entry.to)) return `${entry.from} → ${entry.to}`;
  if (isNonEmptyString(entry.path)) return entry.path;
  return '';
}

function errorIssuesOf(validation) {
  const collected = [];
  const results = Array.isArray(validation?.results) ? validation.results : [];
  for (const result of results) {
    const issues = Array.isArray(result?.issues) ? result.issues : [];
    for (const item of issues) {
      if (item?.severity !== 'error') continue;
      collected.push({
        candidateId: isNonEmptyString(result?.candidateId) ? result.candidateId : null,
        code: item.code,
        field: item.field ?? null,
        message: item.message
      });
    }
  }
  for (const item of Array.isArray(validation?.issues) ? validation.issues : []) {
    if (item?.severity !== 'error') continue;
    collected.push({
      candidateId: null,
      code: item.code,
      field: item.field ?? null,
      message: item.message
    });
  }
  return collected;
}

function warningIssuesOf(validation) {
  const collected = [];
  for (const result of Array.isArray(validation?.results) ? validation.results : []) {
    for (const item of Array.isArray(result?.issues) ? result.issues : []) {
      if (item?.severity !== 'warning') continue;
      collected.push({
        candidateId: isNonEmptyString(result?.candidateId) ? result.candidateId : null,
        code: item.code,
        field: item.field ?? null,
        message: item.message
      });
    }
  }
  return collected;
}

function markerOf(item) {
  const owner = item.candidateId ?? '<batch>';
  return `${owner} ${item.code}${item.field ? `.${item.field}` : ''}`;
}

function previewTextOf(preview) {
  const lines = [];
  lines.push('作者流水线预览');
  lines.push(`候选 ${preview.summary.candidates} 条：可提交 ${preview.summary.ok}，有错误 ${preview.summary.failed}，warning ${preview.summary.warnings} 条。`);
  lines.push('');
  lines.push('差异：');
  if (!preview.diff.added.length && !preview.diff.modified.length) {
    lines.push('- 没有可新增或修改的内容');
  }
  for (const item of preview.diff.added) {
    lines.push(`- 新增 ${item.kind}:${item.id}${item.summary ? `（${item.summary}）` : ''}`);
  }
  for (const item of preview.diff.modified) {
    lines.push(`- 修改 ${item.kind}:${item.id}（字段：${item.fields.join(', ')}）`);
  }
  for (const conflict of preview.diff.conflicts) {
    lines.push(`- 冲突 ${conflict.candidateId ?? '<batch>'}：${conflict.code}`);
  }
  lines.push('');
  lines.push('影响面（只做提示，不做裁决）：');
  if (!preview.impacts.length) lines.push('- 无');
  for (const impact of preview.impacts) {
    lines.push(`- ${impact.candidateId ?? '<batch>'} ${impact.kind}:${impact.id ?? ''}：${impact.notes.join('；')}`);
  }
  lines.push('');
  lines.push('警告：');
  if (!preview.warnings.length) lines.push('- 无');
  for (const warning of preview.warnings) {
    lines.push(`- [warning] ${warning.candidateId ?? '<batch>'} ${warning.code}${warning.field ? `.${warning.field}` : ''}：${warning.message}`);
  }
  lines.push('');
  if (preview.blockers.length) {
    lines.push(`不能提交：存在 ${preview.blockers.length} 个错误。`);
    for (const blocker of preview.blockers) {
      lines.push(`- [error] ${markerOf(blocker)}：${blocker.message}`);
    }
  } else {
    lines.push('可以提交：没有阻止项。');
  }
  return lines.join('\n');
}

/**
 * 生成预览：可读文本 + 结构差异 + 影响面 + 阻止项。
 *
 * 纯函数：**不修改** `world` / `candidates` / `validation`；`blockers` 与
 * `validation` 里 `severity === 'error'` 的 issue **一一对应**（不多不少）。
 *
 * **批次绑定**（Codex R2 C-F1）：`validation` 必须是**这一批** `candidates` 的校验结果。
 * 如果长度对不上、或逐项 `candidateId` 对不上，就内部重跑 `validateCandidates`——
 * 套用另一批的结果会让坏候选显示「可以提交」。对不上不是调用方的错误，所以不抛异常，
 * 只是重算。
 *
 * @param {unknown} candidates 候选数组
 * @param {unknown} validation `validateCandidates` 的返回值；不属于这批时内部重算
 * @param {{ world?: object, profile?: object }} [options] 只读这两个 key，未知 key 忽略
 * @returns {{
 *   previewText: string,
 *   diff: { added: object[], modified: object[], removed: object[], conflicts: object[] },
 *   impacts: object[],
 *   blockers: object[],
 *   warnings: object[],
 *   summary: object,
 *   validationReused: boolean
 * }}
 */
export function previewCandidates(candidates, validation, options = {}) {
  try {
    const opts = isPlainObject(options) ? options : {};
    const world = worldViewOf({ world: opts.world });
    const profile = isPlainObject(opts.profile) ? opts.profile : null;
    const list = Array.isArray(candidates) ? candidates : [];
    // 只有「这批候选的」校验结果才能复用；否则重算（C-F1）。
    const usable = isValidationOf(validation, list);
    const checked = usable ? validation : validateCandidates(candidates, { world: opts.world });
    const results = Array.isArray(checked.results) ? checked.results : [];

    const diff = { added: [], modified: [], removed: [], conflicts: [] };
    const impacts = [];
    const blockers = errorIssuesOf(checked);
    const warnings = warningIssuesOf(checked);

    for (const conflict of blockers) {
      diff.conflicts.push({ candidateId: conflict.candidateId, code: conflict.code });
    }

    for (const [index, result] of results.entries()) {
      const candidate = list[index];
      const entry = isPlainObject(candidate?.entry) ? candidate.entry : null;
      const kind = typeof result?.kind === 'string' ? result.kind : null;
      if (!kind || !entry) continue;
      const failed = Array.isArray(result.issues)
        && result.issues.some((item) => item?.severity === 'error');
      if (!failed) {
        const id = entryIdOf(kind, entry);
        if (kind === 'rule' || kind === 'prompt') {
          diff.modified.push({ kind, id, fields: ['value'] });
        } else {
          diff.added.push({ kind, id, summary: summaryOf(entry) });
        }
      }
      const candidateId = isNonEmptyString(candidate?.candidateId) ? candidate.candidateId : null;
      const impact = impactFor(kind, entry, world, profile, list);
      impacts.push({
        candidateId,
        kind,
        id: entryIdOf(kind, entry),
        notes: impact.notes,
        details: impact.details
      });
    }

    const errorCount = blockers.length;
    const summary = {
      candidates: results.length,
      ok: results.filter((result) => result?.ok === true).length,
      failed: results.filter((result) => result?.ok !== true).length,
      errors: errorCount,
      warnings: warnings.length
    };

    const preview = { summary, diff, impacts, blockers, warnings };
    // `validationReused` 只是诊断：调用方可以据此判断自己传的 validation 有没有被采信。
    return { ...preview, previewText: previewTextOf(preview), validationReused: usable };
  } catch {
    return {
      previewText: '预览生成失败：不能提交。',
      diff: { added: [], modified: [], removed: [], conflicts: [] },
      impacts: [],
      warnings: [],
      blockers: [{
        candidateId: null,
        code: 'authoring_preview_internal',
        field: null,
        message: '预览器内部错误：输入无法安全读取'
      }],
      summary: { candidates: 0, ok: 0, failed: 0, errors: 1, warnings: 0 },
      validationReused: false
    };
  }
}

/**
 * 这份 `validation` 是不是**这一批**候选的校验结果？（Codex R2 C-F1）
 *
 * 两项最小检查（任务卡 §1 P2-C 要求的最低限度）：
 * 1. `results` 与 `candidates` 长度一致；
 * 2. 逐个 `candidateId` 一致（位置敏感：同一位置的候选换了，结果就不能复用）。
 *
 * 任何读取抛错都当作「不是」——重算比采信来路不明的结果安全。
 */
function isValidationOf(validation, candidates) {
  try {
    if (!isPlainObject(validation) || !Array.isArray(validation.results)) return false;
    if (validation.results.length !== candidates.length) return false;
    for (const [index, result] of validation.results.entries()) {
      const candidate = candidates[index];
      const expected = isPlainObject(candidate) && isNonEmptyString(candidate.candidateId)
        ? candidate.candidateId
        : null;
      const actual = isPlainObject(result) && isNonEmptyString(result.candidateId)
        ? result.candidateId
        : null;
      if (expected !== actual) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function impactFor(kind, entry, world, profile, candidates) {
  switch (kind) {
    case 'place': return impactOfPlace(entry, world, candidates);
    case 'connection': return impactOfConnection(entry, world, candidates);
    case 'object': return impactOfObject(entry, world);
    case 'item': return impactOfItem(entry);
    case 'npc': return impactOfNpc(entry, world, profile);
    case 'lore': return impactOfLore(entry, world);
    case 'rule': return impactOfPathEntry('rule', entry, world);
    case 'prompt': return impactOfPathEntry('prompt', entry, world);
    default: return { notes: ['未知 kind：无法估算影响面'], details: {} };
  }
}
