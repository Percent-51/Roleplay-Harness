import { copy, fail, keys, list, text } from './protocol.mjs';
import { buildAccessIndex, canReadSource } from '../rp-memory-reference/observer-view.mjs';

const tenths = quantity => Math.round(quantity * 10);
const validQuantity = (quantity, positive = false) => typeof quantity === 'number' &&
  Number.isSafeInteger(tenths(quantity)) && quantity >= (positive ? 0.1 : 0) && tenths(quantity) / 10 === quantity;
const sourceKey = row => JSON.stringify([row.sourceEntityId, row.itemId]);
export const SCENE_SUPPLIES_RULE = '实际发现的有限食水可随原scene登记。新来源scene.supplies:[{id,sourceEntityId,ruleId,stock,quantity,effectIndex,expiresAtMinute?}]，id为新scene-ID，sourceEntityId为现场独立容器，ruleId取types，stock与quantity按其原单位到0.1；quantity只记本次实际取得，观察为0。食品给本世有效期。已有来源只给{id,quantity,effectIndex}，不重报存量、效期或换容器刷新。每项引用包含容器及现场的observed后果；按原话、可取条件和本人许可裁实际取量，不以看见、求助或目录代取得。同次发现并实际取物可以成立，程序生成定量回执；未核适用性只描述待核，不建可用批次。商店原offer和普通他人物品不变成免费来源。NPC本人正量取得另给acquiredBy:actorId与attemptRef:{taskId,attemptIndex}，仅引用本轮实际消费的本人attempt，不带玩家行动。逐后果采用审查须引用同一指针；本人持有不等于吃喝、转移或另一人同意。';

function supplyAccess(state) {
  const observations = [], tellings = [];
  // 与Materials._rebuild使用同一原关系规则；belief不扩大授权，因此无需重建其标签。
  for (const record of state.records) for (const observerId of record.knownBy) {
    const sourceRef = { sourceId: record.id };
    if (record.kind === 'told') tellings.push({ recipientId: observerId, tellerId: record.speakerId ?? 'world',
      statementSourceRef: sourceRef, tellingId: `${record.id}:${observerId}`, clock: record.time });
    else observations.push({ observerId, sourceRef, observationId: `${record.id}:${observerId}`, clock: record.time });
  }
  for (const row of state.acquisitions ?? []) observations.push({ observerId: row.actorId,
    sourceRef: { sourceId: row.sourceId }, observationId: row.id, clock: row.time });
  return buildAccessIndex({ observations, tellings, beliefs: [] });
}

export function sceneSupplyView(work, state, observer) {
  const policy = work.resourcePurchases;
  if (!policy?.consumption) return;
  const locationId = observer ? observer.current.locationId : state.locationId;
  const known = observer && new Set(observer.entities.map(row => row.id));
  const access = supplyAccess(state), actorId = observer?.id ?? work.play.playerEntityId;
  const canReadSupply = row => [row.sourceId, ...(row.observationSourceIds ?? [])].some(id => canReadSource(access, actorId, id));
  return { types: policy.consumption.uses.map(rule => ({ ruleId: rule.id, unit: rule.unit, slot: rule.slot,
      name: policy.offers.find(row => row.itemId === rule.itemId).name })),
    available: (state.scene?.supplies ?? []).filter(row => state.entities[row.sourceEntityId]?.locationId === locationId && (!known || known.has(row.sourceEntityId)) && canReadSupply(row))
      .map(row => ({ id: row.id, sourceEntityId: row.sourceEntityId, name: row.name, unit: row.unit,
        remaining: state.resources.remaining[row.id], expired: row.expiresAtMinute !== undefined && row.expiresAtMinute <= state.time })),
    instructions: SCENE_SUPPLIES_RULE };
}

export function prepareSceneSupplies(work, state, task, result, candidateWork, code, proposalTasks) {
  const rows = list(result.scene.supplies ?? [], 'scene.supplies');
  if (!rows.length) return [];
  const reject = message => fail(code, message);
  const policy = work.resourcePurchases;
  if (!policy?.consumption || !state.resources) reject('定量食水沿本作已存在的食水用途，不生成新身体算法');
  const definitions = state.scene?.supplies ?? [];
  const seen = new Set(), sources = new Set(definitions.map(sourceKey));
  const newTotals = new Map();
  const end = task.baseTime + result.advanceMinutes;
  const actualLocation = id => result.stateChanges?.find(row => (row.entityId ?? row.actorId) === id && row.locationId !== undefined)?.locationId ??
    state.actors[id]?.locationId ?? state.entities[id]?.locationId ?? result.scene.entities?.find(row => row.id === id)?.locationId;
  return rows.map(row => {
    const known = definitions.find(item => item.id === row.id);
    keys(row, known ? ['id', 'quantity', 'effectIndex', 'acquiredBy', 'attemptRef'] :
      ['id', 'sourceEntityId', 'ruleId', 'stock', 'quantity', 'effectIndex', 'expiresAtMinute', 'acquiredBy', 'attemptRef'], 'scene.supply');
    const npc = row.acquiredBy !== undefined || row.attemptRef !== undefined;
    if (npc) validateNpcSupplyAttempt(work, task, row, proposalTasks, code);
    if (seen.has(row.id) || typeof row.id !== 'string' || !/^scene-[a-z0-9][a-z0-9._-]*$/.test(row.id)) reject('本次供给ID须唯一且为scene-稳定ID');
    seen.add(row.id);
    let definition = known;
    if (!known) {
      if (candidateWork.entities.some(entity => entity.id === row.id) || policy.offers.some(offer => offer.id === row.id))
        reject('新食水来源不覆盖实体或原供货批次');
      const rule = policy.consumption.uses.find(rule => rule.id === row.ruleId);
      const template = rule && policy.offers.find(offer => offer.itemId === rule.itemId);
      if (!rule || !template || !validQuantity(row.stock, true)) reject('新来源须引用已有用途和有限正存量');
      const total = (newTotals.get(rule.itemId) ?? [...policy.offers, ...definitions].filter(item => item.itemId === rule.itemId)
        .reduce((sum, item) => sum + tenths(item.stock), 0)) + tenths(row.stock);
      if (!Number.isSafeInteger(total * rule.recoveryPerTenth)) reject('有限总量及补充当量须能精确记账');
      newTotals.set(rule.itemId, total);
      text(row.sourceEntityId, 'scene.supply.sourceEntityId');
      if (candidateWork.entities.find(entity => entity.id === row.sourceEntityId)?.kind !== 'object') reject('供给来源须为实际独立物件或容器');
      definition = { id: row.id, sourceEntityId: row.sourceEntityId, itemId: rule.itemId, name: template.name,
        unit: rule.unit, stock: row.stock, ...(row.expiresAtMinute === undefined ? {} : { expiresAtMinute: row.expiresAtMinute }) };
      if (sources.has(sourceKey(definition))) reject('同一容器中的同类供给已成立，不用新ID刷新库存');
      sources.add(sourceKey(definition));
      if (row.expiresAtMinute !== undefined && (!Number.isSafeInteger(row.expiresAtMinute) || row.expiresAtMinute <= 0) ||
          rule.slot === 'hunger' && row.expiresAtMinute === undefined) reject('食品须有明确本世有效期，已有期限不重写');
    }
    const remaining = known ? state.resources.remaining[row.id] : row.stock;
    if (!validQuantity(row.quantity) || !validQuantity(remaining) || tenths(row.quantity) > tenths(remaining)) reject('实际取得量须在有限余量内，按原单位精确至0.1');
    if (row.quantity > 0 && (!npc && (!task.includePlayerAction || task.playerScope?.kind !== 'act' ||
        task.actingEntityIds.length !== 1 || task.actingEntityIds[0] !== work.play.playerEntityId) ||
        definition.expiresAtMinute !== undefined && definition.expiresAtMinute <= end))
      reject('取得食水须是玩家实际行动，不能从等待、旁人行动或过期批次入账');
    const effect = result.effects?.[row.effectIndex], locationId = actualLocation(definition.sourceEntityId);
    if (!Number.isSafeInteger(row.effectIndex) || !effect || effect.channel !== 'observed' || effect.speakerId !== undefined ||
        candidateWork.entities.find(entity => entity.id === locationId)?.kind !== 'place' ||
        !effect.entityIds?.includes(definition.sourceEntityId) || !effect.entityIds.includes(locationId) ||
        !effect.observers?.some(id => (npc ? id === row.acquiredBy : task.actingEntityIds.includes(id)) && actualLocation(id) === locationId))
      reject('有限食水须有行动者本次实际现场观察，容器或目录不证明远程取得');
    return { definition: copy(definition), isNew: !known, quantity: row.quantity, remaining,
      effectIndex: row.effectIndex, ...(npc ? { acquiredBy: row.acquiredBy, attemptRef: copy(row.attemptRef),
        acquirerName: candidateWork.entities.find(entity => entity.id === row.acquiredBy).name } : {}) };
  });
}

export function validateNpcSupplyAttempt(work, task, row, proposalTasks, code = 'SCENE_INVALID') {
  const reject = message => fail(code, message);
  if (!(row.quantity > 0) || !work.characters.some(actor => actor.id === row.acquiredBy) ||
      task.includePlayerAction !== false || task.actingEntityIds.length !== 1 || task.actingEntityIds[0] !== row.acquiredBy)
    reject('NPC正量取得须明确唯一实际本人，不混用玩家或其他人物的行动');
  keys(row.attemptRef, ['taskId', 'attemptIndex'], 'scene.supply.attemptRef');
  const ref = row.attemptRef;
  const proposal = Array.isArray(proposalTasks) && proposalTasks.find(candidate => candidate.id === ref.taskId);
  if (!task.proposalTaskIds.includes(ref.taskId) || proposal?.kind !== 'actor' || proposal.actorId !== row.acquiredBy ||
      proposal.status !== 'resolved' || proposal.result?.kind !== 'proposal' ||
      !Number.isSafeInteger(ref.attemptIndex) || ref.attemptIndex < 0 ||
      !proposal.result.attempts?.[ref.attemptIndex]?.description?.trim())
    reject('NPC取得须引用本轮原实际proposal task/result中消费的本人非空attempt');
}

export function adoptSceneSupplies(state, rows) {
  if (!rows.length) return;
  state.scene.supplies ??= [];
  for (const row of rows) {
    const { definition, quantity, isNew } = row;
    if (isNew) { state.scene.supplies.push(copy(definition)); state.resources.remaining[definition.id] = definition.stock; }
    if (!quantity) continue;
    state.resources.remaining[definition.id] = (tenths(state.resources.remaining[definition.id]) - tenths(quantity)) / 10;
    const carried = row.acquiredBy === undefined ? state.resources.carried :
      ((state.resources.actorCarried ??= {})[row.acquiredBy] ??= []);
    const held = carried.find(batch => batch.offerId === definition.id);
    if (held) held.quantity = (tenths(held.quantity) + tenths(quantity)) / 10;
    else carried.push({ offerId: definition.id, itemId: definition.itemId, quantity,
      ...(definition.expiresAtMinute === undefined ? {} : { expiresAtMinute: definition.expiresAtMinute }) });
  }
}

export function sceneSupplyScope(task, inputText, time, prior, code = 'PLAN_INVALID') {
  if (!task.result.scene.supplies?.some(row => row.quantity > 0)) return;
  const positive = task.result.scene.supplies.filter(row => row.quantity > 0);
  const npc = positive.filter(row => row.acquiredBy !== undefined);
  if (npc.length) {
    if (npc.length !== positive.length || task.baseTime + task.result.advanceMinutes > time)
      fail(code, 'NPC食水取得须在本次实际时间窗口内，不混入玩家取得');
    const refs = [...new Map(npc.map(row => [JSON.stringify(row.attemptRef), row.attemptRef])).values()];
    if (prior.some(scope => ['npc-scene-supply','npc-batch-handoff'].includes(scope.kind) && scope.attemptRefs.some(ref =>
      refs.some(current => current.taskId === ref.taskId && current.attemptIndex === ref.attemptIndex))))
      fail(code, '同一本人attempt的食水取得授权不得在另一个裁决重复采用');
    return { kind: 'npc-scene-supply', taskId: task.id, actorId: npc[0].acquiredBy, attemptRefs: copy(refs), at: time };
  }
  const quote = task.playerScope?.quote, start = typeof quote === 'string' ? inputText.indexOf(quote) : -1;
  const end = start + (quote?.length ?? 0);
  if (!quote?.trim() || start < 0 || inputText.indexOf(quote, start + 1) !== -1 || task.baseTime !== time ||
      prior.some(row => start < row.end && row.start < end))
    fail(code, '食水取得须使用本次实际玩家原话与当前时点，不叠用同一授权');
  return { start, end, at: time };
}

export function sceneSupplyReceipts(result, rows, priorRows) {
  // 此后缀由本函数在候选准备时生成；采用时据原同一资源账重算，不改模型原正文。
  if (priorRows) for (const effectIndex of new Set(priorRows.filter(row => row.quantity).map(row => row.effectIndex))) {
    const suffix = priorRows.filter(row => row.quantity && row.effectIndex === effectIndex).map(row => row.receiptText).join('');
    const effect = result.effects[effectIndex];
    if (!suffix || !effect.text.endsWith(suffix)) fail('PLAN_INVALID', '食水生成回执须保原候选后缀，采用时按同一原账刷新');
    effect.text = effect.text.slice(0, -suffix.length);
  }
  for (const row of rows) if (row.quantity) {
    row.receiptText = `\n${row.acquiredBy === undefined ? '你' : row.acquirerName}取得${row.quantity}${row.definition.unit}「${row.definition.name}」，该来源剩余${(tenths(row.remaining) - tenths(row.quantity)) / 10}${row.definition.unit}；尚未吃喝。`;
    result.effects[row.effectIndex].text += row.receiptText;
  }
}

export function recordSceneSupplies(state, rows, effectIndex, record) {
  for (const row of rows) if (row.effectIndex === effectIndex) {
    const definition = state.scene.supplies.find(item => item.id === row.definition.id);
    if (row.isNew) Object.assign(definition, { sourceId: record.id, at: record.time });
    definition.observationSourceIds ??= [];
    if (!definition.observationSourceIds.includes(record.id)) definition.observationSourceIds.push(record.id);
    if (row.quantity) {
      state.resources.acquisitions ??= [];
      state.resources.acquisitions.push({ sourceId: record.id, time: record.time, offerId: row.definition.id, quantity: row.quantity,
        remaining: (tenths(row.remaining) - tenths(row.quantity)) / 10, method: 'scene',
        ...(row.acquiredBy === undefined ? {} : { acquiredBy: row.acquiredBy, attemptRef: copy(row.attemptRef) }) });
    }
  }
}
