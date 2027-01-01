import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';

const categories = ['hair', 'makeup', 'outfit', 'accessory', 'shoes', 'inner'];
const FORMAT = 'yunyang-independent-wardrobe@1';
export const WARDROBE_RULE = '原App第一层使所选衣装实际改变，不代表本人同意、亲近或知道幕后。'
  + '本人按当前衣装与实际处境自然回应，不重复演上一次变化，不逐类列清单；后来实际更换可写wardrobe.actual。'
  + '未登记开场穿着仍按实际世界合理描写，原目录只限手机选项，不限制普通穿搭。';
const invalid = message => fail('YUNYANG_WARDROBE_INVALID', message);
function minute(value) { if (!Number.isSafeInteger(value) || value < 0) invalid('衣装时间须来自原世界分钟'); }
export function validateWardrobeMaterial(value) {
  keys(value, ['format', 'source', 'categories'], 'wardrobeMaterial');
  if (value.format !== FORMAT || !Array.isArray(value.categories) || value.categories.length !== categories.length) invalid('缺原六类衣橱');
  const seen = new Set();
  for (const row of value.categories) {
    keys(row, ['id', 'label', 'items'], 'wardrobeCategory');text(row.label, 'wardrobe.label');
    if (!categories.includes(row.id) || seen.has(row.id) || !Array.isArray(row.items) || !row.items.length || new Set(row.items).size !== row.items.length) invalid('衣装分类或选项无效');
    row.items.forEach(item => text(item, 'wardrobe.item'));seen.add(row.id);
  }
  return copy(value);
}
export async function importWardrobeMaterial({ gameRoot, loadModule = url => import(url.href) }) {
  const root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const source = await loadModule(pathToFileURL(join(root, 'ui/data/gameplay.js')));
  if (!source.WARDROBE || Object.keys(source.WARDROBE).length !== categories.length) invalid('缺原WARDROBE导出');
  return validateWardrobeMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', module: 'ui/data/gameplay.js' },
    categories: Object.entries(source.WARDROBE).map(([id, row]) => ({ id, label: row.label, items: copy(row.items) })) });
}
function checkState(state) {
  const value = state.wardrobe;
  if (!value || value.heroineId !== state.heroineId || !value.current || !value.playerKnown) invalid('须为本人同版衣装账');
  return value;
}
function changedValues(current, patch) {
  return Object.fromEntries(Object.entries(patch).filter(([id, value]) => current[id]?.value !== value));
}
function applyChanges(state, changes, { requestId, worldTime, origin, sourceIds = [], playerKnows }) {
  const next = copy(state), value = next.wardrobe;
  for (const [id, item] of Object.entries(changes)) {
    value.current[id] = { value: item, worldTime, origin, ...(requestId === undefined ? {} : { requestId }), sourceIds: copy(sourceIds) };
    if (playerKnows) value.playerKnown[id] = { value: item, worldTime };
  }
  value.lastChange = { worldTime, origin, categories: Object.keys(changes) };
  return next;
}
export function applyWardrobeSelection(state, args, context) {
  const value = checkState(state);keys(args, ['selection'], 'wardrobe.apply');keys(args.selection, categories, 'wardrobe.selection');
  minute(context?.worldTime);
  const selected = {};
  for (const [id, item] of Object.entries(args.selection)) {
    const category = value.material.categories.find(row => row.id === id);
    if (!category?.items.includes(item)) invalid('不是原衣橱选项');
    if (!item.startsWith('保持')) selected[id] = item;
  }
  const changes = changedValues(value.current, selected);
  if (!Object.keys(changes).length) return { status: 'rejected', code: 'WARDROBE_UNCHANGED', result: { wardrobeChanged: false } };
  return { status: 'candidate', state: applyChanges(state, changes, { worldTime: context.worldTime, origin: 'phone', playerKnows: true }),
    result: { wardrobeChanged: true, changes, sourceIdentity: 'unknown_to_heroine' } };
}
export function applyActualWardrobe(state, args, evidence) {
  const value = checkState(state);keys(args, ['patch'], 'wardrobe.actual');keys(args.patch, categories, 'wardrobe.patch');
  for (const item of Object.values(args.patch)) text(item, 'wardrobe.actual.item');
  minute(evidence.worldTime);text(evidence.requestId, 'wardrobe.requestId');
  const actorId = `heroine-${state.heroineId.toLowerCase()}`;
  if (evidence.actorId !== actorId || !Array.isArray(evidence.sourceIds) || !evidence.sourceIds.length || !Array.isArray(evidence.records) ||
      evidence.sourceIds.some(id => !evidence.records.some(row => row.id === id && ['event', 'state'].includes(row.kind) &&
        row.entityIds?.includes(actorId) && row.knownBy?.includes(actorId) && Number.isSafeInteger(row.time) && row.time <= evidence.worldTime)))
    fail('WORK_UPDATE_SOURCE_INVALID', '衣装更新须本人本轮实际采用的事件或状态，不以说过代换好');
  const changes = changedValues(value.current, args.patch);
  if (!Object.keys(changes).length) return { status: 'rejected', code: 'WARDROBE_UNCHANGED', result: { wardrobeChanged: false } };
  const playerKnows = evidence.records.every(row => row.knownBy?.includes('player'));
  return { status: 'candidate', state: applyChanges(state, changes, { requestId: evidence.requestId, worldTime: evidence.worldTime,
    origin: 'ordinary', sourceIds: evidence.sourceIds, playerKnows }), result: { wardrobeChanged: true } };
}
export function prepareWardrobePrograms({ row, material: input }) {
  const material = validateWardrobeMaterial(input), heroineId = row.heroine.id, actorId = `heroine-${heroineId.toLowerCase()}`;
  const action = { id: 'wardrobe.apply', title: '应用所选衣装', description: WARDROBE_RULE,
    inputSchema: { type: 'object', properties: { selection: { type: 'object', properties: Object.fromEntries(material.categories.map(row =>
      [row.id, { type: 'string', enum: row.items }])), additionalProperties: false } }, required: ['selection'], additionalProperties: false } };
  const update = { id: 'wardrobe.actual', description: '只在本人本轮实际更换发型/衣装等时写partial patch，引用已采用event/state。打算、台词、作者素材与旧记录不代已完成；普通描述不用商城选项。',
    sourceKinds: ['event', 'state'], inputSchema: { type: 'object', properties: { patch: { type: 'object', properties:
      Object.fromEntries(categories.map(id => [id, { type: 'string' }])), additionalProperties: false } }, required: ['patch'], additionalProperties: false } };
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `yunyang-wardrobe-${heroineId.toLowerCase()}`, version: '1',
    updates: [update], actors: { [actorId]: ['wardrobe.actual'] }, implementations: { 'wardrobe.actual': applyActualWardrobe } });
  return { initial: { wardrobe: { heroineId, material, current: {}, playerKnown: {}, lastChange: null } }, action, adoptedPrograms,
    apply: applyWardrobeSelection,
    read(state, { forActor = false } = {}) {
      const value = checkState(state);
      if (forActor) return { current: Object.fromEntries(Object.entries(value.current).map(([id, item]) => [id, item.value])),
        lastChange: copy(value.lastChange), rule: WARDROBE_RULE };
      return { known: copy(value.playerKnown), meaning: '手机操作确认或玩家实际获知的穿搭，不把未见的新变化当现状。', categories: copy(value.material.categories) };
    },
    project(receipt, { world }) {
      if (receipt.status === 'rejected') return [{ text: '本次所选衣装保持原状。', entityIds: ['player', 'player-phone'], knownBy: ['player'], readerVisible: true }];
      if (world.actors[actorId]?.locationId !== world.locationId) fail('YUNYANG_WARDROBE_LOCATION_UNSUPPORTED', '此入口只在本人近旁应用，不借手机泄露远处现场');
      const chosen = Object.entries(receipt.result.changes).map(([id, item]) => `${material.categories.find(row => row.id === id).label}：${item}`).join('；');
      return [{ text: `手机已应用所选衣装：${chosen}。`, entityIds: ['player', 'player-phone'], knownBy: ['player'], readerVisible: true },
        { text: `${row.heroine.name}感受到衣装突然改变：${chosen}。原因与幕后未知。`, entityIds: [actorId], knownBy: [actorId], readerVisible: false }];
    } };
}
