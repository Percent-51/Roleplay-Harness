import { copy, fail, keys, text } from '../protocol.mjs';
import { createStoryClock } from '../story-clock.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';

const DIMS = ['德', '智', '体', '美', '劳'];
const invalid = message => fail('YUNYANG_ITINERARY_INVALID', message);
export const ITINERARY_RULE = 'due只给本轮可合理处理的行程牵引候选，不证明已经察觉、接受、出发或完成。'
  + '按本人身体、安全、承诺和边界作实际判断，可以改道、延后、拒绝、中止或只做一部分。'
  + '实际后果由原attempt、裁决和采用记录；不知玩家、手机、成本或幕后，不用台词签成果。';
const eventSchema = { type: 'object', properties: {
  category: { type: 'string', enum: DIMS }, tier: { type: 'string', enum: ['low', 'medium', 'high'] },
  title: { type: 'string' }, summary: { type: 'string' }, location: { type: 'string' },
  steps: { type: 'array', items: { type: 'string' } }, affinity: { type: 'integer' },
  cost: { type: 'object', properties: { actionPoints: { type: 'integer' }, wealth: { type: 'integer' } },
    required: ['actionPoints', 'wealth'], additionalProperties: false },
  gains: { type: 'object', properties: Object.fromEntries(DIMS.map(dim => [dim, { type: 'integer' }])), additionalProperties: false },
}, required: ['category', 'tier', 'title', 'summary', 'cost', 'affinity', 'gains'], additionalProperties: false };

// Same adopted tool/transaction and state as gifts/tasks; no scheduler or model dependency.
export function prepareItineraryProgress({ content, heroineId, date, openingTime, normalizePool, effectiveEvent, slots }) {
  const row = content.characters.find(row => row.heroine.id === heroineId), actorId = `heroine-${heroineId.toLowerCase()}`;
  if (!row || typeof normalizePool !== 'function' || typeof effectiveEvent !== 'function' || !Array.isArray(slots) || !slots.length)
    invalid('须有原人物、受信目录算法和原时段');
  const clock = createStoryClock({ date, time: openingTime, worldMinute: 0 });
  const origin = Date.parse(`${date}T${openingTime}:00Z`);
  let previous = -1, dayOffset = 0;const seen = new Set();
  const periods = slots.map(slot => {
    text(slot.id, 'itinerary.slot.id');text(slot.label, 'itinerary.slot.label');
    if (seen.has(slot.id) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) invalid('时段身份或时刻无效');
    seen.add(slot.id);const [h, m] = slot.time.split(':').map(Number), minute = h * 60 + m;
    if (minute < previous) dayOffset++;previous = minute;
    return { id: slot.id, label: slot.label, time: slot.time, dayOffset };
  });
  const atSlot = (poolDate, slot) => (Date.parse(`${poolDate}T00:00:00Z`) - origin) / 60000
    + slot.dayOffset * 1440 + Number(slot.time.slice(0, 2)) * 60 + Number(slot.time.slice(3));
  const current = (state, worldTime) => ({ ...clock.at(worldTime), needsPool: state.itineraryDate !== clock.at(worldTime).date });
  const effective = (state, event) => effectiveEvent({ heroine_id: heroineId, dims: copy(state.dims) }, copy(event));
  function actualTime(evidence) {
    if (evidence.actorId !== actorId || !Number.isSafeInteger(evidence.worldTime) || evidence.worldTime < 0 || !evidence.records?.length ||
        evidence.records.some(record => !['event', 'state'].includes(record.kind) || !record.knownBy?.includes(actorId) ||
          !record.entityIds?.includes(actorId) || !Number.isSafeInteger(record.time) || record.time < 0 || record.time > evidence.worldTime))
      fail('WORK_UPDATE_SOURCE_INVALID', '行程只接受本人实际可读结果及其剧情时间');
    return Math.max(...evidence.records.map(record => record.time));
  }
  const updates = [{ id: 'itinerary.plan', sourceKinds: ['event', 'state'],
    description: 'itinerary-senses.needsPool时，在正常回合按本人底子和实际局面提出5—15项当天可做的行程候选。'
      + '不是已完成或九段生活表；每类每档至多一项，参考recent避重复，成本收益给名义值由原程序规整。引用本轮本人实际event/state，不指定日期、ID或余额。',
    inputSchema: { type: 'object', properties: { events: { type: 'array', items: eventSchema } }, required: ['events'], additionalProperties: false } },
  { id: 'itinerary.resolve', sourceKinds: ['event', 'state'],
    description: '只对due原orderId引用本轮本人实际成果。completed:true仅目录活动确实完成；实际拒绝、中止或部分完成且不再继续给false，不领完整奖励。'
      + '仍延后想继续则不关闭；时间经过、排入、台词或标题出现都不签完成，不报收益或最终余额。',
    inputSchema: { type: 'object', properties: { orderId: { type: 'integer' }, completed: { type: 'boolean' } },
      required: ['orderId', 'completed'], additionalProperties: false } }];
  function plan(state, args, evidence) {
    actualTime(evidence);keys(args, ['events'], 'itineraryPlan');const now = current(state, evidence.worldTime);
    if (!now.needsPool) return { status: 'rejected', code: 'ITINERARY_POOL_ALREADY_CURRENT', result: { installed: false } };
    if (state.itineraryDate && now.date < state.itineraryDate) invalid('不能退回旧目录日');
    if (!Array.isArray(args.events) || args.events.length < 5 || args.events.length > 15) invalid('须提出5—15项当天候选');
    const history = state.itineraryDate ? [...copy(state.itineraryHistory), { date: state.itineraryDate, pool: state.itineraryPool.map(e => e.title) }].slice(-7) : [];
    const events = normalizePool(copy(args.events), { heroine_id: heroineId, current_date: now.date, dims: copy(state.dims), daily: { history } });
    if (!events || events.length < 5) invalid('原目录规整失败，不补模板或已完成记录');
    return { status: 'candidate', state: { ...copy(state), itineraryDate: now.date, itineraryPool: copy(events), itineraryHistory: history },
      result: { installed: true, date: now.date, eventCount: events.length } };
  }
  function queue(state, args) {
    keys(args, ['eventId', 'slotId'], 'itineraryQueue');
    const event = state.itineraryPool.find(e => e.id === args.eventId), slot = periods.find(s => s.id === args.slotId);
    if (!event || !slot) invalid('须选当前已采用目录和原时段');
    const dueWorldTime = atSlot(state.itineraryDate, slot), resolved = effective(state, event);
    const reject = code => ({ status: 'rejected', code, result: { itineraryQueued: false, title: event.title } });
    if (state.itineraryOrders.some(order => order.event.id === event.id || order.date === state.itineraryDate && order.slotId === slot.id))
      return reject('ITINERARY_ALREADY_QUEUED');
    if (resolved.lock && !resolved.lock.ok) return reject('ITINERARY_DIM_LOCKED');
    if (state.actionPoints < event.cost.actionPoints || state.wealth < event.cost.wealth) return reject('ITINERARY_BALANCE_SHORT');
    const order = { id: state.itineraryOrders.length + 1, date: state.itineraryDate, slotId: slot.id, dueWorldTime,
      event: copy(event), status: 'pending' };
    return { status: 'candidate', state: { ...copy(state), actionPoints: state.actionPoints - event.cost.actionPoints,
      wealth: state.wealth - event.cost.wealth, itineraryOrders: [...copy(state.itineraryOrders), order] },
      result: { itineraryQueued: true, orderId: order.id, title: event.title, date: state.itineraryDate, dueWorldTime, cost: copy(event.cost) } };
  }
  function resolve(state, args, evidence) {
    keys(args, ['orderId', 'completed'], 'itineraryResolve');const at = actualTime(evidence);
    const order = state.itineraryOrders.find(order => order.id === args.orderId);
    if (!order) invalid('无此已排意向');
    if (order.status !== 'pending') return { status: 'rejected', code: 'ITINERARY_ALREADY_RESOLVED', result: { settled: false } };
    if (at < order.dueWorldTime) invalid('实际结果尚未到预约时段');
    const reward = effective(state, order.event), dims = copy(state.dims), gains = {};
    if (args.completed) for (const dim of DIMS) {
      const amount = reward.gains[dim] ?? 0;gains[dim] = Math.min(100, dims[dim] + amount) - dims[dim];dims[dim] += gains[dim];
    }
    const affinityDelta = args.completed ? Math.min(100, state.affinity + reward.affinity) - state.affinity : 0;
    const closed = { ...copy(order), status: args.completed ? 'completed' : 'closed', resolvedWorldTime: at,
      requestId: evidence.requestId, sourceIds: copy(evidence.sourceIds), gains, affinityDelta };
    return { status: 'candidate', state: { ...copy(state), dims, affinity: state.affinity + affinityDelta,
      itineraryOrders: state.itineraryOrders.map(entry => entry.id === order.id ? closed : copy(entry)) },
      result: { settled: true, orderId: order.id, completed: args.completed, gains, affinityDelta } };
  }
  return { initial: { itineraryStoryClock: clock.binding, itineraryDate: null,
      itineraryPool: [], itineraryHistory: [], itineraryOrders: [] },
    action: { id: 'itinerary.queue', title: '把所选行程排入未来时段', interaction: 'program-only',
      description: '只保存玩家的行程意向并扣原目录成本，不预付收益、不替人物接受、行动或等待。',
      inputSchema: { type: 'object', properties: { eventId: { type: 'string' }, slotId: { type: 'string', enum: periods.map(slot => slot.id) } },
        required: ['eventId', 'slotId'], additionalProperties: false } }, queue,
    project(receipt, { world, state }) {
      const result = receipt.result, now = current(state, world.time);
      if (now.needsPool) invalid('旧日目录不能新增预约');
      if (receipt.status === 'candidate' && result.dueWorldTime <= world.time) invalid('不能排入已经过去或当前的时段');
      return [{ text: result.itineraryQueued ? `手机已将「${result.title}」排入未来时段，扣除本次意向成本；她尚未因此接受、出发或完成，收益未结算。` :
        `本次未排入「${result.title}」：${receipt.code}，没有扣费或发奖。`, entityIds: ['player', 'player-phone'], knownBy: ['player'], readerVisible: true }];
    },
    adoptedPrograms: createAdoptedWorkPrograms({ id: `yunyang-itinerary-${heroineId.toLowerCase()}`, version: '1', updates,
      actors: { [actorId]: updates.map(u => u.id) }, implementations: { 'itinerary.plan': plan, 'itinerary.resolve': resolve } }),
    read(state, context, { forActor = false } = {}) {
      const now = current(state, context.worldTime);
      if (forActor) return { date: now.date, time: now.time, needsPool: now.needsPool,
        recent: state.itineraryHistory.map(row => ({ date: row.date, titles: copy(row.pool) })),
        due: state.itineraryOrders.filter(order => order.status === 'pending' && order.dueWorldTime <= context.worldTime)
          .map(order => ({ orderId: order.id, title: order.event.title, summary: order.event.summary, steps: copy(order.event.steps) })), rule: ITINERARY_RULE };
      return { date: now.date, time: now.time, needsPool: now.needsPool, wealth: state.wealth, actionPoints: state.actionPoints,
        affinity: state.affinity, dims: copy(state.dims), events: now.needsPool ? [] : state.itineraryPool.map(event => effective(state, event)),
        slots: now.needsPool ? [] : periods.filter(slot => atSlot(state.itineraryDate, slot) > context.worldTime).map(slot =>
          ({ ...copy(slot), worldTime: atSlot(state.itineraryDate, slot) })),
        orders: state.itineraryOrders.map(({ sourceIds, requestId, ...order }) => copy(order)) };
    } };
}
