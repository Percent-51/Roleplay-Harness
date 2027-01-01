import { playerHistory, projectSources } from './experience.mjs';
import { fitsContent } from './continuity.mjs';
import { performanceGap } from './outside.mjs';
import { requireLwn } from './work.mjs';

const ids = { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true };

// Both lists describe this scene, not the whole work. Try the full view
// first. When it doesn't fit, keep the adjoining page and offer a lookup
// over the same authorised names. A hit never establishes arrival.
export function fitSceneDirectory(ports, branch, packet, context, tool, search, canSearch) {
  const { budget, work, store } = ports;
  const { contacts, inputText, arrivalOptions } = context;
  const base = { ...context, material: [], examples: [] };
  const fresh = branch.state.turn === (work.lifeStart ?? 0);
  if (fresh) base.history = [work.openingFor('player', branch.state.present)].filter(Boolean);
  else {
    const [last] = store.readRecentTurns({ branchId: branch.branchId, limit: 1 });
    if (last && !last.hiddenFromContext) base.history = [playerHistory(last)];
  }
  if (!search && fitsContent(packet, JSON.stringify(base), budget)) return;
  const names = [];
  function add(list, key, match) {
    for (const [i, row] of list.entries()) {
      if (match && !row.name.includes(match)) continue;
      const priority = match ? 0 : inputText.includes(row.name) ? 1 : 2;
      names.push({ row, key, i, priority });
    }
  }
  const contactSearch = search?.name === 'find_contacts' ? search.query : undefined;
  const placeSearch = search?.name === 'find_place' ? search.query : undefined;
  add(contacts, 'contacts', contactSearch);
  add(arrivalOptions, 'arrivalOptions', placeSearch);
  names.sort((a, b) => a.priority - b.priority || a.i - b.i);
  if (canSearch) {
    packet.tools = [...packet.tools];
    const query = { type: 'string', minLength: 1 };
    if (contacts.length) packet.tools.push(tool('find_contacts', 'partialContacts 表明名单未列全。可按名字的连续片段查找本场人物一次；同名不猜。', { query }));
    if (arrivalOptions.length) packet.tools.push(tool('find_place', 'partialRoutes 表明路口没列全。按名称的连续片段查眼前可以去的地方，不代表动身或抵达。', { query }));
  }
  function directory(n) {
    const page = { contacts: [], arrivalOptions: [], contactSearch, placeSearch };
    for (const { key, row } of names.slice(0, n)) page[key].push(row);
    if (page.contacts.length < contacts.length) page.partialContacts = true;
    if (page.arrivalOptions.length < arrivalOptions.length) page.partialRoutes = true;
    return page;
  }
  const fits = n => fitsContent(packet, JSON.stringify({ ...base, ...directory(n) }), budget);
  if (!fresh && !fits(Math.min(names.length, 1))) base.history = [];
  let low = 0, high = names.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  Object.assign(context, directory(low));
}
export function addressTool(tool, canSee = false) {
  const field = { type: 'string', minLength: 1 };
  return tool('address', '当面听见的话或看见的动作。speakers 交给本人反应，listeners 只看见或听见，不需回应。原作人物用 contacts 的 id；即兴人物用 guest:本人接话的楼号。excerpt 只摘他们都能感知的唯一原文，不含心声或私话。只告知可用空 speakers。'
    + (canSee ? '也可交一同看见的动作。若旁人只看到动作、没听见谈话，在 excerpt 内另摘动作原文 sight，listeners 将只看到它。' : ''),
  { speakers: ids, listeners: ids, excerpt: field, ...(canSee && { sight: field }) }, ['speakers', 'excerpt']);
}

const response = '先考虑自己说完是否仍在场。仍在场：大家听到用 say_aloud，只对玩家直接写。确已独自离场：当众告别用 leave_aloud，只给玩家的告别用 leave_scene。'
  + '无可见回应才用 silence。别替别人决定、披露心声或代演下一位。';
const instruction = '你是 self。current 是这一圈人当面听到的原话和在你之前公开的回应，不证明内容属实。你只演自己，可拒绝。' + response;
const together = '你是 self。current 是这圈人当面看见的动作、听到的话和在你之前公开的回应，不证明内容属实。你只演自己，可拒绝。' + response;
const respond = '你是 self。current 里的现场是你刚刚亲自看见或听到的部分，不是你说过的话。只按实际感知与自己的处境反应。听人朗读不等于亲历内容。' + response;
const goodbye = '你是 self。current 是对方临行时你在原地看见的动作或听见的话，未说出口的事不当对白。只写自己当下的反应，可以答应、拒绝、另有打算，或用 silence 不作声。'
  + '不代他人行动，不知道对方后来去了哪里。要让当面这一圈人也听见才用 say_aloud。';

// The circle is a single explicit audience, not the population of a location.
// Never index their words as material for a future arrival at this site.
export async function sharedScene({ work }, request, sources, input, { speakers, listeners = [], sight, origin, viewpoint, witnessed, spoken }, write, tool, journey) {
  const state = origin ?? request.contact.nextState;
  const { locationId, present } = state;
  const receivers = [...speakers, ...listeners];
  const here = new Set(present);
  if (!receivers.length || new Set(receivers).size !== receivers.length
    || !receivers.every(id => request.guestCircle?.has(id)
      || (here.has(id) && state.actors[id]?.locationId === locationId && work.nameOf(id)))) return;
  const audience = sight ? speakers : receivers;
  // Like a direct handoff, the excerpt may be an action, words or both.
  // A spoken exchange on the road, or a second group that only saw a
  // gesture, still needs a distinct speech receipt.
  const encounter = work.experiment === 'preview' && !journey && !sight;
  const kind = witnessed ? 'observation' : encounter ? 'action' : 'speech';
  sources.push({ ...input, kind, circle: true, receivers: audience, address: speakers });
  if (spoken) sources.push({ ...spoken, origin: 'input', kind: 'speech', author: 'player', locationId,
    circle: true, public: false, receivers: audience, address: speakers });
  if (sight) sources.push({ ...sight, circle: true, receivers: listeners, address: [] });
  const role = spoken ? '你是 self。先看到 observation 里已经发生的事，随后听见 speech 的原话。话里的说法未必是真的。按自己的处境反应，可拒绝。' + response
    : witnessed ? respond : origin ? goodbye : encounter ? together : instruction;
  return playCircle(work, request, sources, write, tool, { locationId, speakers, audience, role,
    text: witnessed ?? '', origin, journey, viewpoint, observationOnly: !!witnessed && !spoken });
}

// A follow-up has a new speaker and its own audience. The player's
// earlier, private handoff is still present in sources, never readdressed.
export function answerSpeaker(work, request, sources, text, write, tool) {
  const { address: speakers, receivers: audience, locationId } = sources.at(-1);
  const role = '你是 self。current 是对方刚才当面给你看的言行，不证明内容属实。你自己决定，可拒绝。' + response;
  return playCircle(work, request, sources, write, tool, { locationId, speakers, audience, role, text });
}

async function playCircle(work, request, sources, write, tool,
  { locationId, speakers, audience, role, text, origin, journey, viewpoint, observationOnly }) {
  const missing = [];
  const script = { performance: { type: 'string', minLength: 1 } };
  const tools = [tool('silence', '没有可见回应。', {}),
    tool('say_aloud', '当众回应，结束时仍在接触范围内。', script)];
  if (!origin) tools.push(
    tool('leave_aloud', '当众回应并实际离开。只写这圈人眼前的言行，不写走远后的事。', script),
    tool('leave_scene', '只给玩家的回应，并实际离开。仅计划或等候不算。', script));
  let listening = audience;
  for (const id of speakers) {
    const current = projectSources(sources, id, request.inputText, text, work);
    if (work.experiment !== 'preview') for (const item of current) {
      if (item.author === 'player' && item.kind === 'observation') item.author = '现场';
      else if (item.author !== 'player' && item.author !== id) item.author = work.relay.label(id, item.author) ?? '对面的人';
    }
    const visitor = request.guestCircle?.get(id);
    const moving = journey?.started;
    const direction = moving ? '你是 self。current 是你亲自听到的。只决定你自己是否同路，跟上才用同行工具，留下或拒绝直接写自己的言行。' : role;
    const details = { self: { id, name: work.nameOf(id) }, current, ...(visitor && { firstMeeting: visitor.firstMeeting }) };
    const looking = viewpoint && !moving && viewpoint(id);
    const reply = await write(id, direction + (visitor ? 'firstMeeting 是初遇时你的亲历。' : ''),
      moving ? tools.filter(t => t.name === 'silence') : tools, details,
      { journey, company: moving, origin, onlySpeaker: !observationOnly && speakers.length === 1, looking });
    if (reply.name === 'silence') continue;
    const leaves = reply.name === 'leave_aloud' || reply.name === 'leave_scene';
    const aloud = reply.name === 'say_aloud' || reply.name === 'leave_aloud';
    const moves = journey && reply.name === journey.step;
    const performance = aloud || leaves || moves ? reply.args.performance : reply.text;
    if (reply.unusable || !performance?.trim() || !performance.isWellFormed()) {
      missing.push(id);
      continue;
    }
    if (leaves) {
      journey = undefined;
      const circle = aloud ? 'aloud' : 'private';
      const exit = request.contact.leave({ text, sources, actorId: id, circle, meeting: visitor?.meeting }, performance, reply.args, true);
      sources.push(exit.sources.at(-1));
      text = exit.text;
      listening = listening.filter(who => who !== id);
      continue;
    }
    text += performanceGap(text, performance);
    const start = text.length;
    text += performance;
    sources.push({ origin: 'story', kind: 'performance', author: id, locationId, start, end: text.length,
      public: false, ...(aloud && { circle: true }), ...(moves && { transition: 'accompany' }), receivers: aloud ? listening : [id],
      ...(reply.notes?.selfNote && { selfNote: reply.notes.selfNote }),
      ...(reply.notes?.nextMove && { nextMove: reply.notes.nextMove }),
      ...(reply.notes?.notBefore && { notBefore: reply.notes.notBefore }),
      ...(reply.notes?.readEntry !== undefined && { readEntry: reply.notes.readEntry }),
      ...(reply.notes?.readPages && { readPages: reply.notes.readPages }) });
  }
  if (missing.length) {
    requireLwn(text, 'LWN_DELIVERY');
    request.missingReplies = missing;
  }
  journey?.finish(sources);
  return { text, sources, status: text ? 'completed' : 'silent' };
}
