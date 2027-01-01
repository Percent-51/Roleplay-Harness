import { STANDPOINT_METRICS, STANDPOINT_TAGS } from './relations.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';
import { validateModerationDeclaration } from './moderation.mjs';
import { publicationDeclaration } from '../publication-guard/index.mjs';
import { validateCommitProposalsDeclaration } from './commit-proposals.mjs';
import { validateSubjects } from './subjects.mjs';

/** 作品包契约：只补缺省值，不改写作者文本；返回与输入无共享引用的 JSON 数据。 */
export const SOCIAL_CHAT_PACK_SCHEMA = 'social-chat-pack/v1';
const MAX_JSON_BYTES = 10 * 1024 * 1024;
const invalid = message => Object.assign(new Error(message), { code: 'SOCIAL_CHAT_PACK_INVALID' });
const object = (value, path) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${path} 必须是对象`);
  return value;
};
const string = (value, path, nonempty = false) => {
  if (typeof value !== 'string' || (nonempty && !value.trim())) throw invalid(`${path} 必须是${nonempty ? '非空' : ''}字符串`);
  return value;
};
const array = (value, path) => {
  if (!Array.isArray(value)) throw invalid(`${path} 必须是数组`);
  return value;
};
const choice = (value, values, path) => {
  if (!values.includes(value)) throw invalid(`${path} 必须是 ${values.join(' / ')}`);
};
const finite = (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(`${path} 必须是有限数值`);
};
const optionalStrings = (value, keys, path) => {
  for (const key of keys) if (value[key] !== undefined) string(value[key], `${path}.${key}`);
};
const strings = (value, path) => array(value, path).map((item, i) => string(item, `${path}[${i}]`, true));
const unique = (values, path) => {
  if (new Set(values).size !== values.length) throw invalid(`${path} 不允许重复 ID`);
};
const iso = (value, path) => {
  string(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw invalid(`${path} 必须是 ISO 时间`);
};

// JSON 往返不应悄悄丢掉函数、undefined、非有限数值或循环引用。
function copyJson(value) {
  const ancestors = new Set();
  function inspect(item, path) {
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number') return finite(item, path);
    if (typeof item !== 'object') throw invalid(`${path} 不是 JSON 数据`);
    if (ancestors.has(item)) throw invalid(`${path} 包含循环引用`);
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))
      throw invalid(`${path} 必须是普通 JSON 对象`);
    ancestors.add(item);
    for (const [key, child] of Object.entries(item)) inspect(child, `${path}.${key}`);
    ancestors.delete(item);
  }
  inspect(value, 'pack');
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) throw invalid('作品包 JSON 超过 10 MiB 上限');
  return JSON.parse(text);
}

export function normalizeSocialChatPack(rawPack) {
  object(rawPack, 'pack');
  const pack = copyJson(rawPack);
  if (pack.schemaVersion !== SOCIAL_CHAT_PACK_SCHEMA) throw invalid(`schemaVersion 必须是 ${SOCIAL_CHAT_PACK_SCHEMA}`);
  string(pack.id, 'id', true);
  workRecallLexicon(pack.id, pack.memoryRecall);
  string(pack.title, 'title', true);
  string(pack.worldSummary, 'worldSummary');
  optionalStrings(pack, ['tagline', 'genre', 'language', 'openingHook'], 'pack');
  pack.language ??= 'zh-CN';
  pack.groupRules = strings(pack.groupRules ?? [], 'groupRules');
  object(pack.player, 'player');
  pack.player.id ??= 'player';
  string(pack.player.id, 'player.id', true);
  string(pack.player.name, 'player.name', true);
  optionalStrings(pack.player, ['avatar', 'persona', 'roleInWorld'], 'player');
  array(pack.characters, 'characters');
  const defaults = { verbosity: 'balanced', bubbleStyle: 'mixed', emojiRate: 'low', recallRate: 0.05,
    dmTendency: 0.25, replySpeed: 'normal' };
  for (const [i, char] of pack.characters.entries()) {
    const path = `characters[${i}]`;
    object(char, path);
    for (const key of ['id', 'name', 'bio', 'persona', 'speechStyle']) string(char[key], `${path}.${key}`, ['id', 'name'].includes(key));
    optionalStrings(char, ['nickname', 'avatar'], path);
    if (char.habits !== undefined) object(char.habits, `${path}.habits`);
    char.habits = { ...defaults, ...char.habits };
    choice(char.habits.verbosity, ['chatty', 'balanced', 'terse', 'lurker'], `${path}.habits.verbosity`);
    choice(char.habits.bubbleStyle, ['single', 'burst', 'mixed'], `${path}.habits.bubbleStyle`);
    choice(char.habits.emojiRate, ['none', 'low', 'medium', 'high'], `${path}.habits.emojiRate`);
    choice(char.habits.replySpeed, ['instant', 'normal', 'delayed'], `${path}.habits.replySpeed`);
    optionalStrings(char.habits, ['activeHours'], `${path}.habits`);
    for (const key of ['recallRate', 'dmTendency']) {
      finite(char.habits[key], `${path}.habits.${key}`);
      if (char.habits[key] < 0 || char.habits[key] > 1) throw invalid(`${path}.habits.${key} 必须在 0..1`);
    }
    if (char.tags !== undefined) strings(char.tags, `${path}.tags`);
    if (char.attentionKeywords !== undefined) strings(char.attentionKeywords, `${path}.attentionKeywords`);
  }
  const actorIds = [pack.player.id, ...pack.characters.map(char => char.id)];
  unique(actorIds, 'player/characters');
  validateSubjects(pack.subjects, pack.characters.map(char => char.id), message => { throw invalid(message); });
  const actors = new Set(actorIds);
  const references = (ids, path) => {
    strings(ids, path);
    unique(ids, path);
    for (const id of ids) if (!actors.has(id)) throw invalid(`${path} 引用了不存在的成员 ${id}`);
  };
  for (const char of pack.characters) {
    if (char.initialStandpoints !== undefined) {
      object(char.initialStandpoints, `${char.id}.initialStandpoints`);
      for (const [targetId, row] of Object.entries(char.initialStandpoints)) {
        if (!actors.has(targetId) || targetId === char.id) throw invalid('initialStandpoints目标必须是另一有效人物');
        object(row, `${char.id}.${targetId}.standpoint`);
        for (const key of STANDPOINT_METRICS) {
          finite(row[key], `standpoint.${key}`);
          if (Math.abs(row[key]) > 100) throw invalid('initialStandpoints数值限-100..100');
        }
        strings(row.tags, 'standpoint.tags');
        if (row.tags.some(tag => !STANDPOINT_TAGS.includes(tag))) throw invalid('initialStandpoints标签无效');
        string(row.reason, 'standpoint.reason', true);
        if (row.reason.length > 512) throw invalid('initialStandpoints.reason过长');
      }
    }
    if (char.initialRelationships === undefined) continue;
    object(char.initialRelationships, `${char.id}.initialRelationships`);
    for (const [targetId, relation] of Object.entries(char.initialRelationships)) {
      if (!actors.has(targetId)) throw invalid(`${char.id}.initialRelationships 引用了不存在的成员 ${targetId}`);
      object(relation, `${char.id}.initialRelationships.${targetId}`);
      for (const key of ['affinity', 'trust']) if (relation[key] !== undefined) finite(relation[key], `${char.id}.${targetId}.${key}`);
      optionalStrings(relation, ['note'], `${char.id}.${targetId}`);
    }
  }
  array(pack.rooms, 'rooms');
  for (const [i, room] of pack.rooms.entries()) {
    const path = `rooms[${i}]`;
    object(room, path);
    string(room.id, `${path}.id`, true);
    string(room.name, `${path}.name`, true);
    choice(room.kind, ['group', 'dm', 'feed'], `${path}.kind`);
    if (room.atmosphere !== undefined) choice(room.atmosphere, ['calm', 'lively', 'tense'], `${path}.atmosphere`);
    references(room.memberIds, `${path}.memberIds`);
    validateModerationDeclaration(room, message => { throw invalid(`${path}: ${message}`); });
    if (room.kind === 'dm' && room.memberIds.length !== 2) throw invalid(`${path} 私聊必须有两位成员`);
    optionalStrings(room, ['topic', 'description', 'pinnedNotice'], path);
    for (const key of ['mutedByDefault', 'allowMoments']) if (room[key] !== undefined && typeof room[key] !== 'boolean')
      throw invalid(`${path}.${key} 必须是 boolean`);
    if (room.customWidgets !== undefined) {
      for (const widget of array(room.customWidgets, `${path}.customWidgets`)) {
        object(widget, `${path}.customWidgets`);
        for (const key of ['id', 'type', 'title']) string(widget[key], `${path}.customWidgets.${key}`, true);
        if (widget.config !== undefined) object(widget.config, `${path}.customWidgets.config`);
      }
      unique(room.customWidgets.map(widget => widget.id), `${path}.customWidgets`);
    }
  }
  unique(pack.rooms.map(room => room.id), 'rooms');
  for (const char of pack.characters) {
    if (pack.rooms.some(room => room.kind === 'dm' && room.memberIds.length === 2
      && room.memberIds.includes(pack.player.id) && room.memberIds.includes(char.id))) continue;
    const id = `dm:${char.id}`;
    if (pack.rooms.some(room => room.id === id)) throw invalid(`自动私聊 ID ${id} 已被其他房间占用`);
    pack.rooms.push({ id, kind: 'dm', name: char.nickname || char.name, memberIds: [pack.player.id, char.id] });
  }
  if (!pack.rooms.some(room => room.memberIds.includes(pack.player.id))) throw invalid('至少需要一个玩家可以进入的房间');
  pack.initialMessages ??= [];
  const roomMap = new Map(pack.rooms.map(room => [room.id, room]));
  if (pack.chatterTopics !== undefined) {
    const topics = array(pack.chatterTopics, 'chatterTopics');
    const textsByRoom = new Map();
    for (const [i, topic] of topics.entries()) {
      const path = `chatterTopics[${i}]`;
      object(topic, path);
      for (const key of ['id', 'roomId', 'text']) string(topic[key], `${path}.${key}`, true);
      if (roomMap.get(topic.roomId)?.kind !== 'group') throw invalid(`${path}.roomId 必须引用现有群聊`);
      if (topic.tags !== undefined) strings(topic.tags, `${path}.tags`);
      if (topic.scheduledAt !== undefined) iso(topic.scheduledAt, `${path}.scheduledAt`);
      const texts = textsByRoom.get(topic.roomId) ?? new Set();
      if (texts.has(topic.text.trim())) throw invalid(`${path}.text 与同群话题重复`);
      texts.add(topic.text.trim()); textsByRoom.set(topic.roomId, texts);
    }
    unique(topics.map(topic => topic.id), 'chatterTopics');
  }
  if (pack.idleProgress !== undefined) {
    object(pack.idleProgress, 'idleProgress');
    if (!pack.chatterTopics?.length) throw invalid('idleProgress 必须同时声明非空 chatterTopics');
    for (const [key, value] of Object.entries(pack.idleProgress)) {
      if (!['afterMinutes', 'intervalMinutes', 'maxRounds', 'afterTurns'].includes(key)) throw invalid(`idleProgress.${key} 未定义`);
      if (!Number.isSafeInteger(value) || value < 1 || key === 'maxRounds' && value > 3 || key === 'intervalMinutes' && value < 10)
        throw invalid(`idleProgress.${key} 必须是正整数，maxRounds 最大3，intervalMinutes 至少10`);
    }
  }
  const messageIds = new Set();
  for (const [i, message] of array(pack.initialMessages, 'initialMessages').entries()) {
    const path = `initialMessages[${i}]`;
    object(message, path);
    for (const key of ['roomId', 'senderId', 'text']) string(message[key], `${path}.${key}`, key !== 'text');
    const room = roomMap.get(message.roomId);
    if (!room) throw invalid(`${path} 引用了不存在的房间 ${message.roomId}`);
    choice(message.kind ?? 'text', ['text', 'system', 'moment', 'widget'], `${path}.kind`);
    if (message.kind !== 'system' && !room.memberIds.includes(message.senderId)
      && !(room.kind === 'feed' && !room.memberIds.length && actors.has(message.senderId))) throw invalid(`${path} 发送者不在房间中`);
    if (message.id !== undefined) {
      string(message.id, `${path}.id`, true);
      if (messageIds.has(message.id)) throw invalid(`${path}.id 重复`);
      messageIds.add(message.id);
    }
    if (message.timestamp !== undefined) iso(message.timestamp, `${path}.timestamp`);
    if (message.replyToId !== undefined && message.replyToId !== null) string(message.replyToId, `${path}.replyToId`, true);
    if (message.recalled !== undefined && typeof message.recalled !== 'boolean') throw invalid(`${path}.recalled 必须是 boolean`);
    if (message.widgetPayload != null) object(message.widgetPayload, `${path}.widgetPayload`);
  }
  pack.variableDefs ??= [];
  for (const def of array(pack.variableDefs, 'variableDefs')) {
    object(def, 'variableDefs');
    string(def.key, 'variableDefs.key', true);
    string(def.label, `variableDefs.${def.key}.label`, true);
    choice(def.kind, ['number', 'string', 'boolean'], `variableDefs.${def.key}.kind`);
    for (const key of ['min', 'max']) if (def[key] !== undefined) {
      finite(def[key], `variableDefs.${def.key}.${key}`);
      if (def.kind !== 'number') throw invalid(`variableDefs.${def.key} 只有 number 可以设置范围`);
    }
    if (def.min !== undefined && def.max !== undefined && def.min > def.max) throw invalid(`variableDefs.${def.key} min 不得大于 max`);
    if (def.visibleToPlayer !== undefined && typeof def.visibleToPlayer !== 'boolean') throw invalid(`variableDefs.${def.key}.visibleToPlayer 必须是 boolean`);
    if (def.countdown !== undefined) {
      if (def.kind !== 'number') throw invalid(`variableDefs.${def.key} 倒计时必须是 number`);
      object(def.countdown, `variableDefs.${def.key}.countdown`);
      iso(def.countdown.deadline, `variableDefs.${def.key}.countdown.deadline`);
      choice(def.countdown.unit, ['minutes', 'days'], `variableDefs.${def.key}.countdown.unit`);
    }
  }
  unique(pack.variableDefs.map(def => def.key), 'variableDefs');
  pack.initialVariables ??= {};
  object(pack.initialVariables, 'initialVariables');
  for (const [key, value] of Object.entries(pack.initialVariables)) {
    if (!['number', 'string', 'boolean'].includes(typeof value)) throw invalid(`initialVariables.${key} 必须是 number/string/boolean`);
    const def = pack.variableDefs.find(def => def.key === key);
    if (def && typeof value !== def.kind) throw invalid(`initialVariables.${key} 必须是 ${def.kind}`);
  }
  pack.initialLore ??= [];
  for (const lore of array(pack.initialLore, 'initialLore')) {
    object(lore, 'initialLore');
    for (const key of ['id', 'title', 'content']) string(lore[key], `initialLore.${key}`, key !== 'content');
    optionalStrings(lore, ['summary'], 'initialLore');
    if (lore.visibleTo !== 'all') references(lore.visibleTo, `initialLore.${lore.id}.visibleTo`);
  }
  unique(pack.initialLore.map(lore => lore.id), 'initialLore');
  validateCommitProposalsDeclaration(pack, message => { throw invalid(message); });
  publicationDeclaration(pack);
  return pack;
}

export function validateSocialChatPack(rawPack) {
  try { return { ok: true, errors: [], warnings: [], pack: normalizeSocialChatPack(rawPack) }; }
  catch (error) { return { ok: false, errors: [error.message], warnings: [] }; }
}

export function exportPackToJson(pack) {
  const text = JSON.stringify(normalizeSocialChatPack(pack), null, 2);
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) throw invalid('作品包 JSON 超过 10 MiB 上限');
  return text;
}

export function importPackFromJson(jsonText) {
  string(jsonText, 'jsonText');
  if (Buffer.byteLength(jsonText, 'utf8') > MAX_JSON_BYTES) throw invalid('作品包 JSON 超过 10 MiB 上限');
  let raw;
  try { raw = JSON.parse(jsonText); }
  catch (cause) { throw Object.assign(invalid(`作品包 JSON 解析失败：${cause.message}`), { cause }); }
  return normalizeSocialChatPack(raw);
}
