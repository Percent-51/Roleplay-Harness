import { actorNonliving } from './world-nodes.mjs';

// gifts 仅声明作品开场已提供的有限赠物，不从普通人物台词创建免费库存。
export function validateGifts(work, { fields, array, string, entity, invalid }) {
  const gifts = work.resourcePurchases?.gifts;
  if (gifts === undefined) return;
  const ids = new Set(work.resourcePurchases.offers.map(row => row.id));
  const names = new Set();
  for (const [i, gift] of array(gifts, 'work.resourcePurchases.gifts').entries()) {
    const path = `work.resourcePurchases.gifts[${i}]`;
    fields(gift, ['id', 'itemId', 'name', 'unit', 'stock', 'fromActorId'], path);
    for (const key of ['id', 'itemId', 'name', 'unit']) string(gift[key], `${path}.${key}`);
    entity(gift.itemId, 'object', `${path}.itemId`);
    entity(gift.fromActorId, 'person', `${path}.fromActorId`);
    if (!work.characters.some(row => row.id === gift.fromActorId) || ids.has(gift.id) || names.has(gift.name) ||
        !Number.isSafeInteger(gift.stock) || gift.stock < 1)
      invalid(path, '赠物须有已有给出角色、独立批次和唯一名称、有限正整数存量');
    ids.add(gift.id); names.add(gift.name);
  }
}

export function giftAcceptance(work, input, gift) {
  // 只读本轮玩家原话；别人给物、旧事和口头请求不能代替玩家实际接收。
  for (const sentence of input.text.split(/[。！？!?\n]/u)) {
    if (/如果|假如|要是|打算|准备|考虑|想要|说过|记得|曾经|听[^。！？]*说|你说|他说|她说|不接|不收|不拿|先不|(?:没|没有|未)(?:接|收|拿|放)/u.test(sentence)) continue;
    for (const clause of sentence.split(/[，,；;]/u)) {
      const action = /我(?:把)?([^。！？]*?)(?:接过|接下|收下|拿过|收进|收入|放进)/u.exec(clause);
      if (!clause.includes(gift.name) || !action || /不|没|未|想|问|说|听|能|可以|愿意/u.test(action[1]) ||
          /[“”「」『』"]/u.test(clause)) continue;
      const prefix = clause.slice(0, clause.indexOf(gift.name));
      const count = /([\d一二两三四五六七八九十]+)\s*(?:瓶|份|袋|包|个)\s*$/u.exec(prefix)?.[1];
      const quantity = count === undefined ? 1 : /^\d+$/u.test(count) ? Number(count) :
        ({ 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 })[count];
      if (Number.isSafeInteger(quantity) && quantity > 0) return { quantity, quote: clause.trim() };
    }
  }
}

export function settleGifts({ work, materials, input, receipts }) {
  const state = materials.state, player = work.play.playerEntityId;
  for (const gift of work.resourcePurchases?.gifts ?? []) {
    const acceptance = giftAcceptance(work, input, gift);
    if (!acceptance) continue;
    const { quantity, quote } = acceptance, giver = state.actors[gift.fromActorId];
    if (!giver || giver.locationId !== state.locationId || !state.present.includes(gift.fromActorId) ||
        actorNonliving(state, gift.fromActorId) || actorNonliving(state, player) || state.sceneDanger?.death ||
        !(state.resources.remaining[gift.id] >= quantity)) continue;
    state.resources.remaining[gift.id] -= quantity;
    const batch = state.resources.carried.find(row => row.offerId === gift.id);
    if (batch) batch.quantity += quantity;
    else state.resources.carried.push({ offerId: gift.id, itemId: gift.itemId, quantity });
    const name = work.entities.find(row => row.id === gift.fromActorId).name;
    const record = materials.add({ kind: 'event', text: `${name}提供的${quantity}${gift.unit}「${gift.name}」由你接收并随身携带；尚未吃喝。`,
      entityIds: [player, gift.fromActorId, state.locationId], sourceIds: [], knownBy: [player, gift.fromActorId],
      public: false, readerVisible: true });
    const receipt = { sourceId: record.id, time: state.time, offerId: gift.id, itemId: gift.itemId, quantity,
      remaining: state.resources.remaining[gift.id], method: 'gift', fromActorId: gift.fromActorId, quote };
    (state.resources.acquisitions ??= []).push(receipt);
    receipts.push({ kind: 'gift', ...receipt });
  }
}
