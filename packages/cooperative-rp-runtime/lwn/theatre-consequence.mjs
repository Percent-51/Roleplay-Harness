import { fitsContent } from './continuity.mjs';
import { restartAtAnchor } from './current-life.mjs';
import { playerHistorySearch } from './player-memory.mjs';
import { performAtScene } from './theatre-calendar.mjs';
import { printedEnvelope } from './theatre-prose.mjs';
import { requireLwn } from './work.mjs';

const words = { type: 'string', minLength: 1 };
export function canReturn(work, state) {
  // A restriction on bringing someone back isn't immunity from death.
  return !!work.calendar?.returnPoint && state.turn > (work.lifeStart ?? 0);
}

export function dangerTool(tool) {
  return tool('face_danger', '最近一幕正文已出现具体致命处境，玩家眼下的行动可能真的没能活下来。只在此刻交给因果判断，不抄写结局。普通受挫、威胁、预言、梦和讲述都不用。', {});
}

// Do not shrink the writer's window in order to offer a reference into it.
export function offerEarlierEvents(packet, budget) {
  const danger = packet.tools.find(t => t.name === 'face_danger');
  if (!danger) return;
  const content = packet.messages[0].content;
  const { history, recalledHistory } = JSON.parse(content);
  if (history.length < 2 && !recalledHistory?.length) return;
  const from = { type: 'string', description: '若旧伤、装备或准备影响这次行动，可填本世 history 或 recalledHistory 中经过开始的楼号。自称持有不算。' };
  const scene = { type: 'string', description: '现场危急，中间只有当面求助和人物应答时，填求助前的危急现场楼号。from 只能更早。' };
  for (const properties of [{ from, scene }, { from }]) {
    const extended = { ...danger, parameters: { ...danger.parameters, properties } };
    const tools = packet.tools.map(t => t === danger ? extended : t);
    if (!fitsContent({ ...packet, tools }, content, budget)) continue;
    packet.tools = tools;
    return extended;
  }
}

// A person can take something elsewhere or give it back before the accident.
// Never copy just the old acquisition, or use a missing page as a receipt.
function earlierEvents({ archive, budget }, packet, visible, start, end, publishedOnly = false) {
  if (!start || start >= end) return;
  const message = packet.messages[0];
  const pages = [];
  const view = JSON.parse(message.content);
  const system = view.earlier ? packet.system : packet.system
    + 'earlier 是玩家在遇险前的连续经历。核实此前的准备、伤势和后来变化。交到手不等于还在，输入、转述和猜测都不能替代实际发生的事。旧事不是这次的死因，不替旁人补听。';
  view.earlier = [];
  // A recalled page can be well outside the writer's continuous window.
  // Grow up to the available room rather than reading an entire long game.
  let content, checkAt = 1;
  for (let n = start; n < end; n++) {
    const page = archive.inspectionPage(n);
    if (!page) return;
    const seen = visible.get(String(n));
    if (seen) requireLwn(page.row.input === seen.input && page.row.story === seen.story, 'LWN_STALE_SOURCE');
    const { story, via, unconfirmed } = page.row;
    if (publishedOnly && (!story?.trim() || via || unconfirmed)) return;
    // The player's copy does not stand in for the person who handed
    // something over. Re-use the signatures already read with the page.
    requireLwn(page.performances.every(part => part.author === 'player' || part.own || !part.text.trim()), 'LWN_STALE_SOURCE');
    pages.push(page);
    view.earlier.push(publishedOnly ? { turnNumber: n, story } : page.row);
    if (pages.length < checkAt && n + 1 < end) continue;
    content = JSON.stringify(view);
    if (!fitsContent({ ...packet, system }, content, budget)) return;
    checkAt *= 2;
  }
  for (const page of pages) page.bind();
  return { ...packet, system, messages: [{ ...message, content }] };
}

// The independent reader knows what the player is trying, but may not
// know which page to ask for. Search only the writer's actual view. A
// word can identify a page, never prove possession or settle the danger.
function personalHistory(events, visible, end) {
  const first = events.work.lifeStart ?? 0;
  const candidates = [...visible.values()].filter(row => row.turnNumber > first && row.turnNumber < end
    && !row.unconfirmed && !row.via && row.story?.trim()).sort((a, b) => a.turnNumber - b.turnNumber);
  if (!candidates.length) return;
  const search = { ...playerHistorySearch, description: '手中物、伤势或准备缺少依据，可按原词查本世亲历，多个词用空格分开。'
    + '可从见过的原词核对后续变化，不查人物心事，不重查完整的经过。' };
  return packet => {
    const { hereBefore, earlier } = JSON.parse(packet.messages[0].content);
    const known = new Map(hereBefore?.map(row => [row.turnNumber, row.scene]));
    for (const row of earlier ?? []) known.set(row.turnNumber, row.story);
    const lastGap = candidates.findLast(row => known.get(row.turnNumber) !== row.story);
    if (!lastGap) return;
    const offer = { ...packet, tools: [...packet.tools, search] };
    if (!fitsContent(offer, offer.messages[0].content, events.budget)) return;
    function read(query) {
      if (!query.isWellFormed() || !query.trim()) return;
      // These words are already in the writer's window. An exact lookup
      // for one character needs no bigram posting or semantic inference.
      const words = query.trim().toLowerCase().split(/\s+/u);
      // An item named in a known scene may be taken back in a private
      // reply that only calls it “it”. Read from the name through the gap.
      const match = candidates.find(row => {
        if (row.turnNumber > lastGap.turnNumber) return false;
        const story = row.story.toLowerCase();
        return words.some(word => story.includes(word));
      });
      if (!match) return;
      // Keep an already supplied lead-in. Each further request must add
      // a new, earlier original; a gap cannot yield a partial verdict.
      const start = Math.min(match.turnNumber, earlier?.[0]?.turnNumber ?? end);
      return earlierEvents(events, packet, visible, start, end, true);
    }
    return { offer, read };
  };
}

// Independent of the first writer's draft. A claim in the new input is not
// itself evidence, and the earlier danger is not proof of the outcome.
export async function faceDanger(events, branch, part, actions) {
  const { work, budget, traces } = events;
  const { tool } = actions;
  const front = part.frontView;
  const view = JSON.parse(front.messages[0].content);
  const visible = new Map([...view.history, ...(view.recalledHistory ?? [])].map(row => [String(row.turnNumber), row]));
  const intervening = [];
  const requested = part.args.scene;
  let prior = visible.get(String(branch.state.turn));
  while (prior && (requested === undefined ? prior.story === '' : String(prior.turnNumber) !== requested)) {
    if (prior.turnNumber <= (work.lifeStart ?? 0) || prior.via || prior.unconfirmed) return;
    intervening.push(prior);
    prior = visible.get(String(prior.turnNumber - 1));
  }
  if (!prior?.story?.trim() || prior.turnNumber <= (work.lifeStart ?? 0) || prior.unconfirmed || prior.via) return;
  const evidence = traces.dangerSource(prior, intervening.reverse(), requested !== undefined);
  if (!evidence) return;
  const { sceneRevisions, ...danger } = evidence;
  const here = { place: view.place, clock: view.clock, sceneNow: view.sceneNow, situation: view.situation,
    ...danger, action: view.inputText };
  const content = JSON.stringify(here);
  let packet = { role: 'player', signal: front.signal, maxTokens: budget.maxTokens,
    system: '上一幕 previous 是玩家见到的事实和听到的话，传言、梦境和假设不是事实。action 是当下的选择，不是已成功或已死亡的证明。'
      + (view.sceneNow ? 'sceneNow 是此地此刻的公开现场。旧页上的情况可能已经改变，不凭现场条件断定玩家已脱险或旁人已知情。' : '')
      + (danger.responses ? 'responses 是现场之后依次发生的当面接触。delivered 是交出去的原话或动作，story 是当事人可见的回应，空白为未答。区分声称、尝试和已经发生的改变，先看危险是否已解除。'
        : danger.unanswered ? 'unanswered 是其后玩家没有得到回应的全部输入，按顺序判断做了什么。没人回答不等于危险还在，也不能证明已经获救。' : '')
      + 'previousSource 为 participant 时包含当事人的表演。分清实际发生的动作和他声称发生的事，不能凭一句话判人生死。'
      + '当地条件不是已到手的物资或援助。仍可能活着就写这一步真实的处境，可受伤、失败、获救或仍在险中。不换场，不替任何人做下一步选择。'
      + '只有上一幕已有真实致命危险，结合当前情况已经不可挽回地死亡，才用 life_ends。不要解释判断。',
    messages: [{ role: 'user', content }], tools: [tool('life_ends',
      '玩家本人已经在此处死亡。cause 逐字摘 previous 中真实危险，不摘议论；ending 只写当事人失去知觉前实际经历的最后一幕。',
      { cause: words, ending: words })] };
  if (!fitsContent(packet, content, budget)) return;
  const { local, placeDescription, journeyOrigin } = view;
  if (local || placeDescription || journeyOrigin) {
    const located = JSON.stringify({ ...here, local, placeDescription, journeyOrigin });
    if (fitsContent(packet, located, budget)) packet.messages[0].content = located;
  }
  const site = traces.groundHere(packet, branch.state.locationId, prior.turnNumber);
  if (part.args.from !== undefined) {
    packet = earlierEvents(events, packet, visible, visible.get(part.args.from)?.turnNumber, prior.turnNumber);
    if (!packet) return;
  } else site.consult = personalHistory(events, visible, prior.turnNumber);
  const chosen = await performAtScene(events, branch.state, packet, view, actions, site);
  if (chosen.name === 'publish_seen') return chosen;
  if (!chosen.name) return chosen.text?.trim() ? { text: chosen.text } : undefined;
  const { cause, ending } = chosen.args;
  if (chosen.text.trim() || !cause.trim() || !cause.isWellFormed() || !danger.previous.includes(cause)
    || !ending.trim() || !ending.isWellFormed() || printedEnvelope(ending)) return;
  const returning = restartAtAnchor(work, branch, { cause, ending, previous: prior.turnNumber,
    ...(sceneRevisions && { sceneRevisions }), ...(danger.responses && { withResponses: true }) });
  return { returning, text: ending + '\n\n' + work.calendar.returnPoint.awakening };
}
