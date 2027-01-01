/**
 * 统一记忆「见过的人物」名录（三引擎共用，严禁写入 personal/）。
 *
 * 直接复用 packages/memory-service/v2/archive.mjs 既有 `kind: 'entity_registry'`：
 * - 五维 scope（含 branchId）天然分支隔离；
 * - 通过 sourceId + validSourceIds 享受原生的回退/删楼吊销能力；
 * - 零常驻 Token（按需查阅，不注入系统提示前缀）；
 * - 严格剥离 secretAgenda、private/world_only dossier 等私密字段，防泄密。
 */

const FORBIDDEN_PRIVATE_KEYS = new Set([
  'secretAgenda',
  'secrets',
  'privateDossier',
  'privateNotes',
  'hiddenMotivation',
  'worldOnly',
]);

function normalizeStringList(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const out = [];
  for (const item of values) {
    const s = typeof item === 'string' ? item.trim() : '';
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

// Public fields can still contain pasted private dossier clauses; do not expose those clauses.
function publicText(value) {
  if (typeof value !== 'string') return '';
  return value.split(/(?<=[。！？；;])|[\r\n｜|]+/u)
    .filter(part => !/秘密|隐藏|隐瞒|未公开|未揭示|害怕.*认出|secret(?:Agenda|s)?|hiddenMotivation|privateDossier|privateNotes|world[_ ]?only/i.test(part))
    .join('').trim();
}

/**
 * 仅提取可对玩家公开的人物名录字段，严格剥离任何幕后私心或未解锁私密档案。
 */
export function sanitizePublicPersonRecord(person = {}) {
  if (!person || typeof person !== 'object' || Array.isArray(person)) {
    throw Object.assign(new Error('人物名录记录必须是对象'), { code: 'PEOPLE_ROSTER_INPUT' });
  }
  const entityId = String(person.entityId ?? person.id ?? '').trim();
  const name = String(person.name ?? person.title ?? '').trim();
  if (!entityId) throw Object.assign(new Error('人物名录记录缺少 entityId / id'), { code: 'PEOPLE_ROSTER_INPUT' });
  if (!name) throw Object.assign(new Error(`人物名录记录 ${entityId} 缺少 name`), { code: 'PEOPLE_ROSTER_INPUT' });

  const aliases = normalizeStringList(person.aliases);
  const stageLabel = publicText(person.stageLabel);
  const roleLabel = publicText(person.role || person.publicRole);
  const appearance = publicText(person.appearance);
  const publicImpression = publicText(person.publicImpression || person.summary);

  // 若调用方传入 dossier 列表，仅允许 layer === 'public' 的公开片段进入名录
  const publicDossierSnippets = Array.isArray(person.dossier)
    ? person.dossier
      .filter(row => row && typeof row === 'object' && row.layer === 'public' && typeof row.text === 'string' && row.text.trim())
      .map(row => publicText(row.text)).filter(Boolean)
      .slice(0, 2)
    : [];

  const parts = [];
  if (roleLabel) parts.push(`身份：${roleLabel}`);
  if (stageLabel) parts.push(`阶段：${stageLabel}`);
  if (aliases.length) parts.push(`称呼/别名：${aliases.join('、')}`);
  if (appearance) parts.push(appearance);
  if (publicImpression) parts.push(publicImpression);
  if (publicDossierSnippets.length) parts.push(publicDossierSnippets.join('；'));

  const text = parts.join('｜').trim() || `${name}（已在本局见过）`;
  const sourceId = String(person.sourceId ?? person.firstMetSourceId ?? person.ref?.sourceId ?? `met:${entityId}`).trim();
  const sourceMessageId = String(person.sourceMessageId ?? sourceId).trim();
  const revision = person.revision ?? person.ref?.revision ?? 0;

  // 防御性自检：确保产物不包含调用方意外塞入的私密键字段原值
  for (const key of FORBIDDEN_PRIVATE_KEYS) {
    if (key in person) {
      // 字段本身不会被复制到输出；这里仅作文档边界明示
    }
  }

  return {
    entityId,
    name,
    aliases,
    stageLabel,
    text,
    sourceId,
    sourceMessageId,
    revision,
  };
}

/**
 * 将当前分支已见过的人物同步到统一记忆 archive（复用 kind: 'entity_registry'，不写入 personal/）。
 */
export function syncPeopleMetRoster(archive, people = [], { cycle = 1 } = {}) {
  if (!archive || typeof archive.sync !== 'function') {
    throw Object.assign(new Error('syncPeopleMetRoster 需要有效的 memory archive 实例'), { code: 'PEOPLE_ROSTER_ARCHIVE' });
  }
  const safeCycle = Number.isSafeInteger(cycle) && cycle >= 1 ? cycle : 1;
  const deduped = new Map();
  for (const raw of Array.isArray(people) ? people : []) {
    if (!raw || typeof raw !== 'object') continue;
    const clean = sanitizePublicPersonRecord(raw);
    const binding = Object.fromEntries(['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId', 'roomId', 'ref']
      .filter(key => raw[key] !== undefined).map(key => [key, raw[key]]));
    deduped.set(clean.entityId, { ...clean, binding });
  }
  const entries = [...deduped.values()].map(item => ({
    ...item.binding,
    id: `people-met:${safeCycle}:${item.entityId}`,
    kind: 'entity_registry',
    title: item.name,
    text: item.text,
    originalText: item.text,
    summary: item.text.slice(0, 160),
    sourceId: item.sourceId,
    sourceMessageId: item.sourceMessageId,
    revision: item.revision,
    knownBy: ['player'],
    cycle: safeCycle,
    contextRole: 'actor',
    entityId: item.entityId,
  }));
  if (!entries.length) return { synced: 0, entries: [] };
  const receipt = archive.sync(entries);
  return { synced: entries.length, entries, receipt };
}

/**
 * 读取当前分支「见过的人物」名录（复用 archive.list({ kind: 'entity_registry' })，支持 validSourceIds 回退吊销）。
 */
export function listPeopleMetRoster(archive, { query, validSourceIds, cycle, limit = 100, offset = 0 } = {}) {
  if (!archive || typeof archive.list !== 'function') {
    throw Object.assign(new Error('listPeopleMetRoster 需要有效的 memory archive 实例'), { code: 'PEOPLE_ROSTER_ARCHIVE' });
  }
  const listed = archive.list({
    kind: 'entity_registry',
    activeOnly: true,
    sourceIds: validSourceIds,
    ...(typeof query === 'string' && query.trim() ? { query: query.trim() } : {}),
    ...(cycle !== undefined ? { cycle } : {}),
    limit,
    offset,
  });
  const items = listed.items;
  return {
    scope: listed?.scope ?? null,
    cycle: listed?.cycle ?? cycle ?? 1,
    total: listed.total,
    hasMore: Boolean(listed?.hasMore),
    items: items.map(row => ({
      id: row.id,
      entityId: row.entityId ?? null,
      name: row.title,
      summary: row.summary ?? row.text,
      text: row.text,
      sourceId: row.sourceId ?? null,
      revision: row.revision ?? 0,
      cycle: row.cycle ?? 1,
    })),
  };
}
