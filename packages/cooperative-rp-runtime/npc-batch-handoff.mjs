import { copy, fail, keys, text } from './protocol.mjs';
import { actorNonliving, dueWorldNodes } from './world-nodes.mjs';
import { activeJourney } from './actor-journeys.mjs';

const tenths = value => Math.round(value * 10);
const quantityValid = value => typeof value === 'number' && value >= 0.1 &&
  Number.isSafeInteger(tenths(value)) && tenths(value) / 10 === value;
const sameRef = (a, b) => a.taskId === b.taskId && a.attemptIndex === b.attemptIndex;
export const HANDOFF_RULE = 'NPC已持有的场景有限食水交给玩家另用handoff:{offerId,quantity,fromActorId,toActorId,attemptRef:{taskId,attemptIndex}}。仅单独实际交接，effects/stateChanges/completedScheduleIds为空，不带scene或其他专项；宿主生成唯一observed后果0。玩家本轮明确接收的act原话与本人本轮实际给出的attempt都须核准，双方当前同地在场且活着，不用同一步移动凑条件；不从原来源再扣。逐后果采用核对须引用准确attemptRef及给出者实际取得该批次的source和原文，不能用另一尝试、承诺或候选代签。未采用不交付；新回执仅给双方本次数量，不泄露赠者余量或旧私见库存。';

export const HANDOFF_ADOPTION_RULE = '当前待采用ruling.handoff须另核玩家本轮明确接收的完整act原话、双方当前实际同地在场且活着，以及给出NPC本轮原resolved proposal的真实给出attempt，不以请求、speech、wait、旧承诺或候选代签。adoptionReviews该裁决唯一effectIndex:0的attemptRefs必须含handoff.attemptRef的准确taskId/attemptIndex；resourceSourceIds和resourceEvidence在此专项不能都空，必须引用给出方该offerId在resources.acquisitions中实际取得的既有event sourceId，并给包含具体物件名和实际取得动作的逐字引文。当前carriedSupplies仅证明实有量，不替代取得来源；缺改变结论的原文按原query读取，不能把别人同名资源、候选或另一attempt代入。按实有批次、量、期限、原单位和双方现况判定，不从原桶再扣、不泄露旧私见库存。成立才按原plan给完整逐后果核对并publish，缺证或范围错误则保原拒绝/修订通路，不由宿主自动补review。';

export function validateHandoffExclusivity(value) {
  if (value !== null && typeof value === 'object' && Object.hasOwn(value, 'handoff') &&
      ['scene', 'playerDecision', 'purchase', 'consume', 'transfer', 'encounter', 'dangerAssessment', 'worldSight', 'lookup', 'journey']
        .some(key => Object.hasOwn(value, key)))
    fail('RULING_INVALID', 'handoff须单独裁决，不能与scene、playerDecision或其他专项结算共存');
}

function sourceIds(state, order) {
  return (state.resources.acquisitions ?? []).filter(row => row.method === 'scene' &&
    row.offerId === order.offerId && row.acquiredBy === order.fromActorId && row.quantity > 0 &&
    state.records.some(record => record.id === row.sourceId && record.kind === 'event' && record.knownBy.includes(order.fromActorId)))
    .map(row => row.sourceId);
}

function checkHeld(state, order, time, endTime, code) {
  const reject = message => fail(code, message, { kind: 'handoff_unavailable' });
  const { fromActorId, toActorId, batch, quantity } = order;
  const from = state.actors[fromActorId], to = state.actors[toActorId];
  if (!from?.locationId || from.locationId !== to?.locationId || !state.present.includes(fromActorId) ||
      actorNonliving(state, fromActorId) || actorNonliving(state, toActorId) || activeJourney(state, fromActorId) ||
      activeJourney(state, toActorId) || state.sceneDanger?.death)
    reject('交接双方须按当前实际人物位置同地、在场且活着，不用旧实体位置或本步移动凑条件');
  const held = state.resources.actorCarried?.[fromActorId]?.find(row => row.offerId === order.offerId);
  const target = state.resources.carried.find(row => row.offerId === order.offerId);
  if (!held || !quantityValid(held.quantity) || tenths(held.quantity) < tenths(quantity) ||
      held.itemId !== batch.itemId || held.expiresAtMinute !== batch.expiresAtMinute ||
      held.expiresAtMinute !== undefined && held.expiresAtMinute <= Math.max(time, endTime) ||
      target && (target.itemId !== held.itemId || target.expiresAtMinute !== held.expiresAtMinute ||
        !Number.isSafeInteger(tenths(target.quantity) + tenths(quantity))) || !sourceIds(state, order).length)
    reject('给出方须实际持有足量有效的同一场景批次，原取得来源和批次元数据须仍成立');
}

export function prepareHandoff(work, state, task, result, playerText, proposalTasks) {
  keys(result.handoff, ['offerId', 'quantity', 'fromActorId', 'toActorId', 'attemptRef'], 'handoff');
  const row = result.handoff, reject = message => fail('RULING_INVALID', message);
  text(row.offerId, 'handoff.offerId');
  const quote = task.playerScope?.quote, start = typeof quote === 'string' ? playerText.indexOf(quote) : -1;
  if (!work.resourcePurchases?.consumption || row.toActorId !== work.play.playerEntityId ||
      !work.characters.some(actor => actor.id === row.fromActorId) || row.fromActorId === row.toActorId ||
      task.includePlayerAction !== true || task.phase !== undefined || task.playerScope?.kind !== 'act' ||
      !quote?.trim() || start < 0 || playerText.indexOf(quote, start + 1) !== -1 ||
      task.actingEntityIds.length !== 2 || !task.actingEntityIds.includes(row.fromActorId) ||
      !task.actingEntityIds.includes(row.toActorId) || !quantityValid(row.quantity) ||
      result.effects.length || result.stateChanges.length || result.completedScheduleIds.length ||
      ['scene', 'playerDecision', 'purchase', 'consume', 'transfer', 'encounter', 'dangerAssessment', 'worldSight', 'lookup', 'journey']
        .some(key => result[key] !== undefined))
    reject('handoff须是玩家明确接收与本人给出的单独实际交接，原单位正量步长0.1；宿主生成后果');
  keys(row.attemptRef, ['taskId', 'attemptIndex'], 'handoff.attemptRef');
  const ref = row.attemptRef, proposal = proposalTasks.find(item => item.id === ref.taskId);
  const attempt = proposal?.result?.attempts?.[ref.attemptIndex];
  if (!task.proposalTaskIds.includes(ref.taskId) || proposal?.kind !== 'actor' || proposal.actorId !== row.fromActorId ||
      proposal.status !== 'resolved' || proposal.result?.kind !== 'proposal' || !Number.isSafeInteger(ref.attemptIndex) ||
      ref.attemptIndex < 0 || !attempt?.description?.trim() || !attempt.targetIds?.includes(row.toActorId))
    reject('handoff须引用本轮给出方原resolved proposal中目标为玩家的实际非空attempt');
  const definition = state.scene?.supplies?.find(item => item.id === row.offerId);
  const held = state.resources?.actorCarried?.[row.fromActorId]?.find(item => item.offerId === row.offerId);
  if (!definition || !held || definition.itemId !== held.itemId || definition.expiresAtMinute !== held.expiresAtMinute)
    reject('handoff只交给出方已经取得的场景有限食水批次，不把商店或候选来源当实有');
  const order = { kind: 'npc-batch-handoff', ...copy(row), batch: copy(held), start, end: start + quote.length,
    attemptRefs: [copy(ref)], locationId: state.actors[row.fromActorId]?.locationId };
  const endTime = task.baseTime + result.advanceMinutes;
  if (!Number.isSafeInteger(endTime)) reject('handoff实际完成时点须为安全整数');
  checkHeld(state, order, task.baseTime, endTime, 'RULING_INVALID');
  if (dueWorldNodes(work, { ...state, worldChanges: state.worldChanges ?? [] }, endTime)
    .some(node => node.changes.some(change => [row.fromActorId, row.toActorId].includes(change.actorId))))
    reject('交接完成时给出方须仍在原世界活人状态');
  result.effects.push({ text: `${work.entities.find(item => item.id === row.fromActorId).name}实际交给你${row.quantity}${definition.unit}「${definition.name}」，你接收后随身携带；尚未吃喝。`,
    channel: 'observed', readerVisible: true, entityIds: [row.fromActorId, row.toActorId, order.locationId],
    observers: [row.fromActorId, row.toActorId] });
  return order;
}

export function checkHandoffAdoption(order, state, task, time, prior) {
  if (task.baseTime !== time || prior.some(scope => order.start < scope.end && scope.start < order.end) ||
      prior.some(scope => scope.attemptRefs?.some(ref => sameRef(order.attemptRef, ref))))
    fail('PLAN_INVALID', '交接玩家原话与本人attempt只在本次当前时点采用一次，不与场景取得或另一裁决复用', { kind: 'handoff_reused' });
  if (state.actors[order.fromActorId]?.locationId !== order.locationId)
    fail('PLAN_INVALID', '交接候选原实际地点已经变化，须从最新人物位置重新裁决');
  checkHeld(state, order, time, task.baseTime + task.result.advanceMinutes, 'PLAN_INVALID');
}

export function checkHandoffReview(order, check, state) {
  return check.attemptRefs.some(ref => sameRef(order.attemptRef, ref)) &&
    sourceIds(state, order).some(id => check.resourceSourceIds.includes(id));
}

export function applyHandoff(resources, order) {
  const rows = resources.actorCarried[order.fromActorId], source = rows.find(row => row.offerId === order.offerId);
  const target = resources.carried.find(row => row.offerId === order.offerId), amount = tenths(order.quantity);
  source.quantity = (tenths(source.quantity) - amount) / 10;
  if (!source.quantity) rows.splice(rows.indexOf(source), 1);
  if (target) target.quantity = (tenths(target.quantity) + amount) / 10;
  else resources.carried.push({ offerId: source.offerId, itemId: source.itemId, quantity: order.quantity,
    ...(source.expiresAtMinute === undefined ? {} : { expiresAtMinute: source.expiresAtMinute }) });
}

export function recordHandoff(resources, order, { requestId, sourceId, time }) {
  (resources.handoffs ??= []).push({ requestId, sourceId, time, offerId: order.offerId, itemId: order.batch.itemId,
    quantity: order.quantity, fromActorId: order.fromActorId, toActorId: order.toActorId,
    attemptRef: copy(order.attemptRef), ...(order.batch.expiresAtMinute === undefined ? {} : { expiresAtMinute: order.batch.expiresAtMinute }) });
}
