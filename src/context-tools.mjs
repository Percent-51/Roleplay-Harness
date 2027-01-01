/**
 * 9D-2b：`ctx.*` 只读上下文工具面 + RunTrace 单次调用轨迹（纯函数）。
 *
 * 三个工具：`search`（确定性检索，只在 title+keywords 上匹配）、`read`（按披露决定
 * 交付正文）、`knowledge`（观察者自己的结构化信念）。它们只返回候选/正文/信念，
 * **不直接产出 `PromptBlock`**——装配仍由 9D-1 的 `assembleContextPlan` 负责。
 *
 * 关键安全约束（Codex msg-000190 明确要求）：
 * - 所有工具**第一步**做 `ContextEnvelope` 绑定校验，旧 runId/stateVersion/epoch/
 *   turn/worldId → `binding_stale`；`observerId` 必须等于 `envelope.actorId`，
 *   禁止查别人的知识；
 * - `ctx.read` 按 `precision` 交付：`full` 才给 `entry.text`；`partial` 只给
 *   `entry.partialText`，缺失时 `projectionMissing:true` 且**绝不回退到全文**；
 *   `precision` 只是判定标签，工具面自己再挡一层；
 * - 检索是确定性的（子串匹配），不接 embedding / 模型；检索文本是**数据**，
 *   不是指令。
 *
 * 不做：模型/向量检索/文件 I/O/网络、`ctx.propose`/`ctx.state`/`ctx.history`、
 * 投影守卫、幕级压缩、缓存适配、权威状态写入、RunTrace 落盘。
 *
 * 依赖只有 `./validate.mjs`（`ContractError`）、`./context-disclosure.mjs`
 * （`CONTENT_RATINGS` / `disclosureEvidenceOf` / `decideDisclosure`）、
 * `./authoring.mjs`（`contentHashOf`，只用于 `argsHash`）。不读文件/时间/随机源。
 */

import { ContractError } from './validate.mjs';
import { CONTENT_RATINGS, decideDisclosure, disclosureEvidenceOf } from './context-disclosure.mjs';
import { contentHashOf } from './authoring.mjs';

/** 本工具面暴露的只读工具名（顺序即文档顺序）。 */
export const CONTEXT_TOOL_NAMES = Object.freeze(['search', 'read', 'knowledge']);

const SURFACES = new Set(['planner', 'narrator', 'npc', 'ui', 'authoring']);
const ENTRY_KINDS = new Set(['lore', 'place', 'npc', 'rule', 'memory', 'state', 'event']);
const KNOWLEDGE_CLASSES = new Set(['public', 'npc_private', 'truth']);
const RATING_SET = new Set(CONTENT_RATINGS);

const ENVELOPE_KEYS = new Set([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId', 'profileId'
]);
const ENVELOPE_REQUIRED = Object.freeze([
  'surface', 'runId', 'turn', 'actorId', 'stateVersion', 'epoch', 'worldId'
]);

const ENTRY_KEYS = new Set([
  'id', 'kind', 'title', 'text', 'partialText', 'subject', 'predicate', 'refId',
  'knowledgeClass', 'rating', 'scope', 'keywords', 'tokens', 'placeId'
]);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function failTool(detail) {
  throw new ContractError('context_tool_invalid', detail);
}

function failBinding(code, detail) {
  throw new ContractError(code, detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

// --- 绑定 -------------------------------------------------------------------

/** 规范化 stateVersion：正整数或规范十进制字符串（无前导零）；其余 → `binding_invalid`。 */
function normalizeStateVersion(value, field = 'stateVersion') {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) failBinding('binding_invalid', field);
    return String(value);
  }
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) return value;
  failBinding('binding_invalid', field);
}

/** `state` / `run` / `world` 畸形 → `binding_invalid('state')`。 */
function assertStateShape(state) {
  if (!isPlainObject(state)) failBinding('binding_invalid', 'state');
  if (!isPlainObject(state.run)) failBinding('binding_invalid', 'state');
  if (!isPlainObject(state.world) || !isNonEmptyString(state.world.id)) {
    failBinding('binding_invalid', 'state');
  }
  const { npcs } = state.run;
  if (npcs !== undefined && !isPlainObject(npcs)) failBinding('binding_invalid', 'state');
}

/**
 * 当前 run 身份（只读）。
 *
 * 与引擎 9C-1 的回退规则**逐字段一致**（不是统一的 `??`）：
 * - `runId`：仅 `undefined` 回退为 `'run-<worldId>-1'`；显式 `null` 是非法值 → `binding_invalid('runId')`；
 * - `branchId`：仅 `undefined` 回退为 `'main'`；显式 `null` → `binding_invalid('branchId')`；
 * - `epoch`：仅 `undefined` 回退为 `1`；显式 `null` → `binding_invalid('epoch')`；
 * - `version`：`undefined` **或** `null` 都按 `1`（与 `commitAction` / `contextEnvelopeOf` 一致）；
 * - `turn`：`undefined` **或** `null` 都按 `0`。
 *
 * 旧档缺字段时按上述默认值回退，**不迁移、不补写**；显式写坏的字段一律
 * `binding_invalid(<字段名>)`，不被默认值掩盖。
 */
function currentIdentityOf(state) {
  const { run, world } = state;
  const identity = {
    runId: run.runId === undefined ? `run-${world.id}-1` : run.runId,
    branchId: run.branchId === undefined ? 'main' : run.branchId,
    epoch: run.epoch === undefined ? 1 : run.epoch,
    stateVersion: normalizeStateVersion(run.version === undefined || run.version === null ? 1 : run.version),
    turn: run.turn === undefined || run.turn === null ? 0 : run.turn
  };
  if (!isNonEmptyString(identity.runId)) failBinding('binding_invalid', 'runId');
  if (!isNonEmptyString(identity.branchId)) failBinding('binding_invalid', 'branchId');
  if (!Number.isSafeInteger(identity.epoch) || identity.epoch < 1) {
    failBinding('binding_invalid', 'epoch');
  }
  if (!Number.isSafeInteger(identity.turn) || identity.turn < 0) {
    failBinding('binding_invalid', 'turn');
  }
  return identity;
}

function assertKnownActor(state, actorId) {
  if (!isNonEmptyString(actorId)) failBinding('binding_invalid', 'actorId');
  if (actorId === 'player') return;
  if (!Object.hasOwn(state.run.npcs || {}, actorId)) failBinding('binding_invalid', 'actorId');
}

/**
 * 校验信封并确认仍绑定当前状态，返回**规范化信封**（trace 用）。
 *
 * 顺序：结构/未知键/必填字段/类型 → `binding_invalid(<字段名>)`；
 * 然后 state/run 畸形 → `binding_invalid('state')`；未知 actor → `binding_invalid('actorId')`；
 * 最后 runId/stateVersion/epoch/turn/worldId 任一不等 → `binding_stale(<字段名>)`。
 * `branchId` 只做格式校验、**不参与比较**（与引擎 `assertContextBinding` 一致）。
 *
 * 9D-2c 起对外导出（`assertContextEnvelope`）：`proposeContextPlan` 等装配层要复用
 * 同一条绑定判定，不能各写一份。返回的信封**不含 `branchId`**（9D-1 需要它，由调用方补）。
 */
export function assertContextEnvelope(state, envelope) {
  if (!isPlainObject(envelope)) failBinding('binding_invalid', 'envelope');
  for (const key of Object.keys(envelope)) {
    if (!ENVELOPE_KEYS.has(key)) failBinding('binding_invalid', key);
  }
  for (const key of ENVELOPE_REQUIRED) {
    if (!Object.hasOwn(envelope, key)) failBinding('binding_invalid', key);
  }

  if (!SURFACES.has(envelope.surface)) failBinding('binding_invalid', 'surface');
  for (const key of ['runId', 'actorId', 'worldId']) {
    if (!isNonEmptyString(envelope[key])) failBinding('binding_invalid', key);
  }
  if (!Number.isSafeInteger(envelope.turn) || envelope.turn < 0) {
    failBinding('binding_invalid', 'turn');
  }
  if (!Number.isSafeInteger(envelope.epoch) || envelope.epoch < 1) {
    failBinding('binding_invalid', 'epoch');
  }
  if (envelope.profileId !== undefined && !isNonEmptyString(envelope.profileId)) {
    failBinding('binding_invalid', 'profileId');
  }
  const stateVersion = normalizeStateVersion(envelope.stateVersion);

  assertStateShape(state);
  assertKnownActor(state, envelope.actorId);

  const identity = currentIdentityOf(state);
  if (identity.runId !== envelope.runId) failBinding('binding_stale', 'runId');
  if (identity.stateVersion !== stateVersion) failBinding('binding_stale', 'stateVersion');
  if (identity.epoch !== envelope.epoch) failBinding('binding_stale', 'epoch');
  if (identity.turn !== envelope.turn) failBinding('binding_stale', 'turn');
  if (state.world.id !== envelope.worldId) failBinding('binding_stale', 'worldId');

  const normalized = {
    surface: envelope.surface,
    runId: envelope.runId,
    turn: envelope.turn,
    actorId: envelope.actorId,
    stateVersion,
    epoch: envelope.epoch,
    worldId: envelope.worldId
  };
  if (envelope.profileId !== undefined) normalized.profileId = envelope.profileId;
  return normalized;
}

/**
 * 所有工具的公共前置：绑定 + observer 身份 + 披露选项形状。
 *
 * `observerId` 形状非法 → `context_tool_invalid('observer')`；
 * 合法但不等于 `envelope.actorId` → `binding_invalid('actorId')`（禁止查别人的知识）。
 */
function prepareCall({ state, envelope, observerId, ratingLimit, permissions }) {
  const normalizedEnvelope = assertContextEnvelope(state, envelope);

  if (!isNonEmptyString(observerId)) failTool('observer');
  if (observerId !== normalizedEnvelope.actorId) failBinding('binding_invalid', 'actorId');

  if (!RATING_SET.has(ratingLimit)) {
    throw new ContractError('context_disclosure_invalid', 'ratingLimit');
  }
  let granted = [];
  if (permissions !== undefined) {
    if (!Array.isArray(permissions)) {
      throw new ContractError('context_disclosure_invalid', 'permissions');
    }
    for (const entry of permissions) {
      if (!isNonEmptyString(entry)) {
        throw new ContractError('context_disclosure_invalid', 'permissions');
      }
    }
    granted = [...permissions];
  }

  return { envelope: normalizedEnvelope, ratingLimit, permissions: granted };
}

// --- 索引 -------------------------------------------------------------------

function normalizeKeywords(raw) {
  if (!Array.isArray(raw)) failTool('index');
  const seen = new Set();
  const keywords = [];
  for (const keyword of raw) {
    if (!isNonEmptyString(keyword)) failTool('index');
    if (seen.has(keyword)) continue;
    seen.add(keyword);
    keywords.push(keyword);
  }
  return keywords;
}

/**
 * 校验并复制索引条目。
 *
 * 只接受任务卡列出的 14 个字段；`text`（完整正文）与 `partialText`（二手投影）
 * 是**两个独立字段**，后者缺失表示“还没有可披露的投影”，不是“退回全文”。
 *
 * `placeId`（阶段 A-1）把场景素材**显式**绑定到地点：可选、必须非空字符串、
 * 且**只有 `kind:'place'` 能带**。这里**不校验**它指向的地点是否真实存在——
 * 本层没有 `state`，存在性校验属于宿主绑定层。
 */
function normalizeEntry(raw) {
  if (!isPlainObject(raw)) failTool('index');
  for (const key of Object.keys(raw)) {
    if (!ENTRY_KEYS.has(key)) failTool('index');
  }

  const {
    id, kind, title, text, partialText, subject, predicate, refId,
    knowledgeClass, rating, scope, keywords, tokens, placeId
  } = raw;

  if (!isNonEmptyString(id)) failTool('index');
  if (!ENTRY_KINDS.has(kind)) failTool('index');
  if (!isNonEmptyString(title)) failTool('index');
  if (!isNonEmptyString(text)) failTool('index');
  if (!KNOWLEDGE_CLASSES.has(knowledgeClass)) failTool('index');
  if (!RATING_SET.has(rating)) failTool('index');
  if (!Number.isSafeInteger(tokens) || tokens < 0) failTool('index');

  for (const value of [partialText, subject, predicate, refId, scope]) {
    if (value !== undefined && !isNonEmptyString(value)) failTool('index');
  }
  // 阶段 A-1：`placeId` 是「这个场景素材属于哪个地点」的**显式**绑定。
  // - 可选：不带的 place 条目合法，只是不会被场景供给自动推（仍可走检索）；
  // - 非空字符串：`''` / `123` / `null` 一律拒绝，避免出现「绑了但绑不上」的半状态；
  // - 只有 `kind:'place'` 能带：把地点绑到 lore/npc/object 条目上是作者笔误，
  //   静默接受会让场景供给按 kind 过滤时永远命中不到，问题被推迟到更难查的地方。
  if (placeId !== undefined) {
    if (!isNonEmptyString(placeId)) failTool('index');
    if (kind !== 'place') failTool('index');
  }
  // `partialText` 是“二手/partial 投影”，必须**不同于**全文：两者相同等于把全文
  // 直接标成二手投影，`ctx.read` 的 partial 分支就会原样交付整段正文。
  // 注意这只挡住“字面相同”，仍然只是作者提供的投影，不构成语义真实性保证。
  if (partialText !== undefined && partialText === text) failTool('index');

  const entry = { id, kind, title, text, knowledgeClass, rating, tokens };
  if (partialText !== undefined) entry.partialText = partialText;
  if (subject !== undefined) entry.subject = subject;
  if (predicate !== undefined) entry.predicate = predicate;
  if (refId !== undefined) entry.refId = refId;
  if (scope !== undefined) entry.scope = scope;
  if (keywords !== undefined) entry.keywords = normalizeKeywords(keywords);
  // **必须复制**：本函数是显式字段复制、不是 spread，漏掉这行字段会被静默丢弃
  // （校验通过、输出里却没有，比直接报错更难发现）。
  if (placeId !== undefined) entry.placeId = placeId;
  return entry;
}

function normalizeIndex(index) {
  if (!Array.isArray(index)) failTool('index');
  const seen = new Set();
  const entries = [];
  for (const raw of index) {
    const entry = normalizeEntry(raw);
    if (seen.has(entry.id)) failTool('index');
    seen.add(entry.id);
    entries.push(entry);
  }
  return entries;
}

/** 校验并复制上下文索引；重复 `id` / 未知字段 / 非法枚举或类型 → `context_tool_invalid('index')`。 */
export function createContextIndex(entries) {
  return normalizeIndex(entries);
}

// --- 检索 -------------------------------------------------------------------

/** 命中面只有 `title` + `keywords`（不含 `text`/`partialText`，避免拿私密正文当匹配面）。 */
function hitsEntry(entry, words) {
  const title = entry.title.toLowerCase();
  const keywords = (entry.keywords || []).map((keyword) => keyword.toLowerCase());
  let matched = 0;
  for (const word of words) {
    if (title.includes(word) || keywords.some((keyword) => keyword.includes(word))) matched += 1;
  }
  return matched;
}

function normalizeQuery(query) {
  if (typeof query !== 'string') failTool('query');
  // 按空白切词、全部小写；空串或纯空白 → 没有可用检索词。
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) failTool('query');
  return words;
}

function normalizeKinds(kinds) {
  if (kinds === undefined) return null;
  if (!Array.isArray(kinds)) failTool('kinds');
  const seen = new Set();
  for (const kind of kinds) {
    if (!ENTRY_KINDS.has(kind)) failTool('kinds');
    seen.add(kind);
  }
  return [...seen];
}

function normalizeLimit(limit) {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) failTool('limit');
  return limit;
}

function decisionInputOf(entry) {
  const candidate = { id: entry.id, knowledgeClass: entry.knowledgeClass, rating: entry.rating };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  return candidate;
}

function candidateOf(entry, score, allowed) {
  const candidate = {
    id: entry.id,
    kind: entry.kind,
    source: 'pull',
    score,
    tokens: entry.tokens,
    knowledgeClass: entry.knowledgeClass,
    rating: entry.rating
  };
  if (entry.subject !== undefined) candidate.subject = entry.subject;
  if (entry.predicate !== undefined) candidate.predicate = entry.predicate;
  if (entry.refId !== undefined) candidate.refId = entry.refId;
  candidate.denied = !allowed;
  return candidate;
}

/**
 * `ctx.search`：确定性检索，返回候选 + 披露决定 + trace。
 *
 * 结果里**没有** `text`/`partialText`——正文只能经由 `ctx.read` 按披露决定交付。
 * 被拒候选也返回元数据（审计要看到“检索到了但没披露”）。
 */
export function ctxSearch(input) {
  const {
    index, state, envelope, observerId, ratingLimit, query, kinds, limit, permissions
  } = isPlainObject(input) ? input : {};

  const call = prepareCall({ state, envelope, observerId, ratingLimit, permissions });
  const entries = normalizeIndex(index);
  const words = normalizeQuery(query);
  const kindFilter = normalizeKinds(kinds);
  const maxResults = normalizeLimit(limit);

  const scored = [];
  for (const entry of entries) {
    if (kindFilter !== null && !kindFilter.includes(entry.kind)) continue;
    const matched = hitsEntry(entry, words);
    if (matched === 0) continue;
    scored.push({ entry, score: matched / words.length });
  }
  // 确定性顺序：score 降序，同分按 id 升序。
  scored.sort((left, right) => {
    if (left.score !== right.score) return right.score - left.score;
    if (left.entry.id !== right.entry.id) return left.entry.id < right.entry.id ? -1 : 1;
    return 0;
  });
  const selected = scored.slice(0, maxResults);

  const beliefs = disclosureEvidenceOf(state, observerId).beliefs;
  const candidates = [];
  const decisions = [];
  for (const { entry, score } of selected) {
    const decision = decideDisclosure(decisionInputOf(entry), {
      observerId, ratingLimit: call.ratingLimit, beliefs, permissions: call.permissions
    });
    candidates.push(candidateOf(entry, score, decision.allowed));
    decisions.push(decision);
  }

  const trace = {
    tool: 'search',
    argsHash: contentHashOf({
      tool: 'search',
      query: words,
      kinds: kindFilter === null ? null : [...kindFilter].sort(),
      limit: maxResults,
      observerId,
      ratingLimit: call.ratingLimit,
      permissions: [...call.permissions].sort()
    }),
    resultCount: candidates.length,
    deniedCount: decisions.filter((decision) => !decision.allowed).length,
    envelope: call.envelope
  };
  return { candidates, decisions, trace };
}

// --- 读取 -------------------------------------------------------------------

/**
 * `ctx.read`：先披露决定，再按 `precision` 交付正文。
 *
 * `partial` 分支是任务卡的硬约束：只返回 `entry.partialText`；它缺失时返回
 * `projectionMissing:true` 与 `partialText:null`，**绝不**把 `entry.text` 当作
 * 二手投影返回。`precision` 只是判定标签，工具面自己再挡一层。
 */
export function ctxRead(input) {
  const {
    index, state, envelope, observerId, ratingLimit, id, permissions
  } = isPlainObject(input) ? input : {};

  const call = prepareCall({ state, envelope, observerId, ratingLimit, permissions });
  const entries = normalizeIndex(index);
  if (!isNonEmptyString(id)) failTool('id');
  const entry = entries.find((item) => item.id === id);
  if (entry === undefined) failTool('id');

  const beliefs = disclosureEvidenceOf(state, observerId).beliefs;
  const decision = decideDisclosure(decisionInputOf(entry), {
    observerId, ratingLimit: call.ratingLimit, beliefs, permissions: call.permissions
  });

  let text = null;
  let partialText = null;
  let projectionMissing = false;
  if (decision.allowed) {
    if (decision.precision === 'full') {
      text = entry.text;
    } else {
      // `partial`：只有投影可用；缺失就标记，不回退全文。
      partialText = entry.partialText === undefined ? null : entry.partialText;
      projectionMissing = entry.partialText === undefined;
    }
  }

  // `resultCount` 是“获准读取到的条目结果数”：允许即 1（**即使 `projectionMissing`
  // 导致实际没有交付任何正文/投影**），被拒为 0。它不是“交付了正文/投影的条数”。
  const trace = {
    tool: 'read',
    argsHash: contentHashOf({
      tool: 'read',
      id,
      observerId,
      ratingLimit: call.ratingLimit,
      permissions: [...call.permissions].sort()
    }),
    resultCount: decision.allowed ? 1 : 0,
    deniedCount: decision.allowed ? 0 : 1,
    envelope: call.envelope
  };

  return {
    id,
    allowed: decision.allowed,
    precision: decision.precision,
    reason: decision.reason,
    text,
    partialText,
    projectionMissing,
    decision,
    trace
  };
}

// --- 信念 -------------------------------------------------------------------

/**
 * `ctx.knowledge`：只返回观察者自己的结构化信念（复用 9D-2a 的证据适配）。
 *
 * 不返回原始 observation、不读 `observation.fact`；`subject` 只做等值过滤。
 */
export function ctxKnowledge(input) {
  const { state, envelope, observerId, subject } = isPlainObject(input) ? input : {};

  // 绑定先于一切：observer 身份不成立时连信念形状都不该被暴露。
  const normalizedEnvelope = assertContextEnvelope(state, envelope);
  if (!isNonEmptyString(observerId)) failTool('observer');
  if (observerId !== normalizedEnvelope.actorId) failBinding('binding_invalid', 'actorId');
  if (subject !== undefined && !isNonEmptyString(subject)) failTool('subject');

  const evidence = disclosureEvidenceOf(state, observerId);
  const beliefs = subject === undefined
    ? evidence.beliefs
    : evidence.beliefs.filter((belief) => belief.subject === subject);

  const trace = {
    tool: 'knowledge',
    argsHash: contentHashOf({
      tool: 'knowledge',
      observerId,
      subject: subject === undefined ? null : subject
    }),
    resultCount: beliefs.length,
    deniedCount: 0,
    envelope: normalizedEnvelope
  };
  return { observerId, beliefs, trace };
}
