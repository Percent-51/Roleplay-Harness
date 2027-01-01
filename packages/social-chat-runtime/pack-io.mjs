import { normalizeSocialChatPack } from './pack.mjs';
import { createCardContainer } from '../compatibility/card-container.mjs';

/** 分享入口严格校验，但返回作者原始JSON结构，不能以归一化替代无损往返。 */
const bad = (message, cause) => Object.assign(new Error(message), { code: 'SOCIAL_CHAT_PACK_INVALID', ...(cause ? { cause } : {}) });
const forbidden = new RegExp('r' + 'p[-_ ]?' + 'hub', 'iu');
const maxBytes = 10 * 1024 * 1024;
function inspect(value, depth = 0, path = 'pack', ancestors = new Set()) {
  if (depth > 32) throw bad(`${path} 超过32层嵌套`);
  if (typeof value === 'string') {
    if (Buffer.byteLength(value, 'utf8') > 64 * 1024) throw bad(`${path} 超过64KiB单字段上限`);
    if (forbidden.test(value)) throw bad(`${path} 包含违禁平台标识`);
    return;
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || ancestors.has(value)) throw bad(`${path} 不是可分享的JSON数据`);
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw bad(`${path} 必须为普通JSON对象`);
  ancestors.add(value);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) throw bad(`${path} 不允许稀疏数组或额外数组属性`);
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw bad(`${path} 包含不安全字段键`);
    inspect(key, depth + 1, `${path}.key`, ancestors);
    inspect(item, depth + 1, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}

function checked(raw) {
  inspect(raw);
  const text = JSON.stringify(raw);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw bad('作品JSON超过10MiB');
  const pack = JSON.parse(text), normalized = normalizeSocialChatPack(pack);
  const rooms = new Map(normalized.rooms.map(room => [room.id, room]));
  const actors = new Set([normalized.player.id, ...normalized.characters.map(row => row.id)]);
  const messages = new Map((pack.initialMessages ?? []).filter(row => row.id).map(row => [row.id, row]));
  for (const message of pack.initialMessages ?? []) {
    const room = rooms.get(message.roomId);
    const member = id => actors.has(id) && (!room.memberIds.length && room.kind === 'feed' || room.memberIds.includes(id));
    if (message.visibleTo != null && (!Array.isArray(message.visibleTo)
      || new Set(message.visibleTo).size !== message.visibleTo.length
      || message.visibleTo.some(id => !member(id))
      || !message.visibleTo.includes(message.senderId))) throw bad('开场消息受众引用无效');
    if (message.replyToId != null) {
      const source = messages.get(message.replyToId);
      if (!source || source.roomId !== message.roomId || Array.isArray(source.visibleTo) && !source.visibleTo.includes(message.senderId))
        throw bad('开场回复引用缺失、跨房间或不可见');
    }
    for (const key of ['comments', 'reactions']) if (message.widgetPayload?.[key] != null && !Array.isArray(message.widgetPayload[key])) throw bad(`开场动态${key}必须为数组`);
    for (const row of message.widgetPayload?.comments ?? []) {
      if (!row || typeof row !== 'object') throw bad('开场动态评论结构无效');
      const author = row.authorId ?? row.senderId;
      if (!member(author) || typeof row.text !== 'string') throw bad('开场动态评论成员引用无效');
    }
    for (const row of message.widgetPayload?.reactions ?? []) if (!row || !member(row.actorId)) throw bad('开场动态点赞成员引用无效');
  }
  return pack;
}

function parseJson(rawJson) {
  if (Buffer.byteLength(rawJson, 'utf8') > maxBytes) throw bad('作品JSON超过10MiB');
  try { return JSON.parse(rawJson); } catch (cause) { throw bad(`作品JSON解析失败：${cause.message}`, cause); }
}
function serialize(pack) {
  const text = JSON.stringify(pack, null, 2);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw bad('作品JSON超过10MiB');
  return text;
}
const cardContainer = createCardContainer({ validate: checked, json: { parse: parseJson, serialize } });

export function exportSocialPackJson(pack, { unifiedContainer = false } = {}) {
  if (unifiedContainer) return cardContainer.write(pack);
  const text = JSON.stringify(checked(pack), null, 2);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw bad('作品JSON超过10MiB');
  return text;
}

export function importSocialPackJson(rawJson, { unifiedContainer = false } = {}) {
  if (typeof rawJson !== 'string') throw bad('rawJson必须为JSON字符串');
  if (unifiedContainer) return cardContainer.read(rawJson).card;
  if (Buffer.byteLength(rawJson, 'utf8') > maxBytes) throw bad('作品JSON超过10MiB');
  let raw;
  try { raw = JSON.parse(rawJson); } catch (cause) { throw bad(`作品JSON解析失败：${cause.message}`, cause); }
  return checked(raw);
}
