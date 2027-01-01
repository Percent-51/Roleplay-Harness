import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createSessionStore, lanternInnPack, availableActions } from '../../packages/agent-tavern-runtime/index.mjs';

export const workRoot = process.env.RPH_TEST_OUTPUT ?? fileURLToPath(new URL('./.work/', import.meta.url));
mkdirSync(workRoot, { recursive: true });
export function fixture(pack = lanternInnPack, options = {}) {
  const directory = mkdtempSync(path.join(workRoot, 'case-'));
  const store = createSessionStore({ directory, pack, ...options });
  const session = store.create({ sessionId: 'night', workspaceId: 'test', branchId: 'main' });
  return { directory, store, session };
}
export const options = [ { label: '问灯', input: '我问这盏灯等的是谁。' }, { label: '看信', input: '我仔细辨认信封上的邮戳。' } ];

/** Read either the native AT JSON payload or ST's natural dialogue plus labelled context. */
export function promptContext(request, selected) {
  const messages = request.messages;
  const scene = messages.find(row => row.kind === 'writer-context' || row.content.startsWith('<currentChapter>'));
  // Native cache layout sends history as real user/assistant pairs, outside the JSON tail.
  const native = value => {
    if (!value?.authoritativeState || value.recentTurns) return value;
    const recentTurns = messages.flatMap((row, index) => row.role === 'assistant' && row.historyTurnId
      ? [{ input: messages[index - 1].content, text: row.content }] : []);
    return { ...value, recentTurns };
  };
  if (selected?.content?.trimStart().startsWith('{') && !(scene && selected.role === 'user')) return native(JSON.parse(selected.content));
  if (!scene) {
    for (const row of messages) {
      try { const value = JSON.parse(row.content); if (value?.authoritativeState) return native(value); } catch { }
    }
    throw new Error('请求缺少可读取的主笔场景上下文');
  }
  const context = {};
  for (const match of scene.content.matchAll(/<([\w]+)>\n([\s\S]*?)\n<\/\1>/gu)) {
    try { context[match[1]] = JSON.parse(match[2]); }
    catch { context[match[1]] = match[2]; }
  }
  context.input = messages.findLast(row => row.role === 'user')?.content;
  context.instructions = scene.content.replace(/<([\w]+)>\n([\s\S]*?)\n<\/\1>/gu, '').split('\n').filter(Boolean);
  context.recentTurns = messages.flatMap((row, index) => row.historyTurnId ? [{ input: messages[index - 1]?.content, text: row.content }] : []);
  if (context.contextSelection?.historyTotal === 0) context.opening = messages.find(row => row.id === 'opening')?.content;
  return context;
}
export const result = (stateDelta = {}, advance = false) => ({ stateDelta, options: structuredClone(options), advance });
export function deferred() {
  let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
export function writer(text = '她轻轻扶住灯笼。', reason = 'stop') {
  return async function* () { yield { type: 'delta', text }; yield { type: 'finish', finishReason: reason, usage: { output_tokens: 10 } }; };
}
export function append(store, input = '我进门。', text = '她递来一杯热茶。') {
  return store.appendTurn('night', { input, text }, store.fence('night'));
}
export function settled(store, delta = {}, advance = false) {
  const session = append(store);
  // Original lantern fixtures continue to exercise exact label/input compatibility.
  // Imported cards now select their own author-owned action IDs, not lantern prose.
  const settlement = store.pack.id === lanternInnPack.id || !store.pack.actionCatalog ? result(delta, advance) :
    { stateDelta: delta, optionIds: availableActions(store.pack, session.state).slice(0, 2).map(row => row.actionId), advanceOutline: advance };
  return store.applySettlement('night', session.turns.at(-1).id, settlement, store.fence('night'));
}
// Minimal original binary fixtures, constructed from public PNG and ZIP container fields.
function crc(bytes) {
  let value = ~0;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 8; bit; bit--) value = value & 1 ? value >>> 1 ^ 0xedb88320 : value >>> 1;
  }
  return (~value) >>> 0;
}
export function pngCard(card) {
  function chunk(name, data) {
    const head = Buffer.alloc(4), tail = Buffer.alloc(4), body = Buffer.concat([Buffer.from(name), data]);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc(body)); return Buffer.concat([head, body, tail]);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('tEXt', Buffer.from('chara\0' + Buffer.from(JSON.stringify(card)).toString('base64'))),
    chunk('IDAT', deflateSync(Buffer.from([0, 120, 85, 50, 255]))), chunk('IEND', Buffer.alloc(0))]);
}
export function charxCard(card) {
  const name = Buffer.from('card.json'), data = Buffer.from(JSON.stringify(card)), checksum = crc(data);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), tail = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(checksum, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  tail.writeUInt32LE(0x06054b50); tail.writeUInt16LE(1, 8); tail.writeUInt16LE(1, 10);
  tail.writeUInt32LE(central.length + name.length, 12); tail.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, tail]);
}
export const card = { spec: 'chara_card_v3', data: { name: '江闻雨', description: '渡口的修伞人。说话慢，记得每位客人的伞。', personality: '认真、克制',
  scenario: '雨夜渡口', first_mes: '你带来的伞，少了一根伞骨。', alternate_greetings: ['雨快停了。'],
  variables: { coins: 2, umbrella: false },
  character_book: { entries: [{ id: 1, content: '伞铺在渡口石桥旁。', comment: '伞铺', keys: ['伞铺'], enabled: true }] },
  regex_scripts: [{ id: 'weather', findRegex: '/雨声/g', replaceString: '<strong>雨声</strong>', placement: [2] }] } };
