import { fitsContent } from './continuity.mjs';
import { extract, projectSources } from './experience.mjs';
import { omitUnconfirmedStories } from './scene-continuity.mjs';
import { uniqueExcerpt } from './theatre-guest.mjs';

const reach = '若正在用双方已有条件的手段隔地联系，用 reach。只想联系、只有名字、不通、转述或捏造渠道都不算。'
  + 'lastContact 是上次隔地交接，不证明现在仍通。不要把联络判成当面或赴约。';

// Use an actual two-way exchange. A previous call, unacknowledged note or
// one-way message is not evidence that they can both write to one another.
export function exchangedTexts(link) {
  return link.previous?.mode === 'text' && link.last.turn.trace.lwn.sources[0].origin === 'input'
    && link.shared.some(p => p.author === 'player' && p.via === 'text')
    && link.shared.some(p => p.kind === 'performance');
}

export function offerMessage(packet, content, budget, tool) {
  const system = packet.system + '没来，也可以自己决定是否沿上次的文字渠道发一条消息。只凭自己的事决定，不知道谁在等、对方现在在哪儿或收不收得到。';
  const send = tool('send_message', '没到场，自己这边确实能发、也想主动联系时，只写发给对方的原话。不代读，不加动作或旁白。',
    { performance: { type: 'string', minLength: 1 } });
  const tools = [...packet.tools, send];
  if (fitsContent({ ...packet, system, tools }, content, budget)) Object.assign(packet, { system, tools });
}

// The same beat that would otherwise describe the wait checks the near
// side. It sees only the player's originals, never the proposed message.
export function checkInbox(page, view, tool, pause) {
  return pause({
    details: { earlier: page.earlier, speaker: page.speaker, material: view.material, partialSource: view.partialSource,
      history: view.history, recalledHistory: view.recalledHistory },
    instruction: 'earlier 是双方上次实际往来的文字。只看玩家这边，眼下同一途径的新消息能直接收到吗？确实可以才用 receive。'
      + '不能、不确定或还需玩家自己操作，只写眼前景物。别猜对方做了什么，也不编消息。',
    tools: [tool('receive', '玩家这边现在收得到上次同一渠道的文字。', {})],
    arrival: reply => reply.name === 'receive' ? reply : undefined,
  });
}

// A person's own visible errand is another reason to look, not authority
// to bring them to the player. Do not displace a normal appointment.
export function offerOwnStep(packet, content, budget, tool) {
  const system = packet.system + '不一定约好才会遇见。若刚好到了本人上次明确去生活做事的地方，可在这次认人时用 ownStep。'
    + '只从 earlier 本人那段逐字指出他自己的去向。没看清、好几个去处、只是愿望或听说都不算。';
  const ownStep = { type: 'string', minLength: 1, description: '没有相约时，摘本人上次当面说过或做出来的明确去向。' };
  const tools = packet.tools.map(t => t.name === 'at_stop' || t.name === 'expect'
    ? tool(t.name, t.description, { ...t.parameters.properties, ownStep }, t.parameters.required) : t);
  if (fitsContent({ ...packet, system, tools }, content, budget)) Object.assign(packet, { system, tools });
}

export const delayedWalk = '双方临行时确实约好这一程要一起走，眼下已到能当面交接的时候，才用 go_along 让本人确认是否赶上。'
  + '普通告别、打算、邀而未约、等待、仅仅喊名字或想起某人都不算。';

// This is another answer to the existing question about a former speaker,
// not a contact directory. Only the player's own visible material can help
// establish a channel. The recipient never receives this packet.
export function contactOptions({ budget }, request, page, view, appointment, tool, looking = false) {
  const tools = [];
  let system = 'earlier 是和同一人实际交接的言行。只辨认 offered 要怎么交，不创作。若有署名 speaker，只核这位本人，不是同页的其他人。';
  if (looking) {
    system = '玩家没把这句话说给对方。只看双方此前实际交流的 earlier 和眼前情况。当时所见不是谁说过的话。双方确实约好在这个地方见，时机也对，才用 expect 请对方自己决定是否露面。否则只答未确认。';
  } else if (appointment?.joining) {
    system += delayedWalk;
    tools.push(tool('go_along', '核这趟约好同行的人后来是否已赶上。不是派他来。', {}));
  } else if (appointment) {
    system += appointment.onRoad ? '仅当同路人这一次确实跟上，或本来就和玩家停在刚才交谈的那一处，正在当面接触时才用 at_stop。隔门、走散、只是喊他过来都不算。'
      : '双方确实约好了在同一处见，place 和时机都合乎约定才可核到场。当面互动用 at_stop；还在等他、看他来没来，用 expect，不传这句话。';
    tools.push(tool('at_stop', appointment.landing ? '玩家刚到 place，另一方另行赴约，当面能感知 offered。'
      : appointment.onRoad ? '同路人确实跟到眼前，能感知 offered。'
      : '玩家留在 place，另一方赴双方原有的约来到这里。玩家回去找人不是此项。', {}));
  }
  const atSite = appointment && !appointment.onRoad && !appointment.joining;
  if (atSite) tools.push(tool('expect', '约定已到时候，留给本人选择是否露面。', {}));
  if (!looking && !appointment?.landing) {
    system += reach + '认不准只答未确认。';
    tools.push(tool('reach', 'voice 语音、text 文字。words 只摘 offered 中实际传达的连续原文。间接问话也原样摘，不改写成对白。去掉拨号、心声、旁人或地点旁白。只拨出尚未说话时用 voice 不填 words。',
      { mode: { type: 'string', enum: ['voice', 'text'] }, words: { type: 'string', minLength: 1 } }, ['mode']));
  }
  const packet = { role: 'player', signal: request.signal, maxTokens: budget.maxTokens, system, tools };
  const terms = { ...page, material: view.material, partialSource: view.partialSource };
  const pages = structuredClone({ history: view.history, recalledHistory: view.recalledHistory });
  omitUnconfirmedStories(pages);
  const content = JSON.stringify({ ...terms, ...pages });
  const text = fitsContent(packet, content, budget) ? content : JSON.stringify(terms);
  if (!fitsContent(packet, text, budget)) return;
  if (atSite && !page.lastContact) offerOwnStep(packet, text, budget, tool);
  return { ...packet, messages: [{ role: 'user', content: text }] };
}

// When establishing a new link, do not ask the recipient to decide whether
// to listen by showing them the very words they may never receive.
export async function speakAcross({ work, budget }, branch, request, part, choice, link, id, person, { write, tool, selectOnly }) {
  const { mode } = choice;
  let { words } = choice;
  const signal = words === undefined;
  const { inputText } = request;
  const offered = part.args.excerpt;
  if (!['text', 'voice'].includes(mode) || !uniqueExcerpt(inputText, offered)) return;
  // The channel and recipient were selected, but the writer composed a
  // quotation. Narrow only the original proposal, before anyone receives it.
  if (part.args.via && words?.trim() && words.isWellFormed() && !inputText.includes(words)) {
    const content = JSON.stringify({ inputText, offered, mode });
    const packet = { role: 'player', signal: request.signal, maxTokens: budget.maxTokens,
      system: '还没有发出。只看 inputText，玩家在 offered 里实际要向对方传达什么？间接叙述也照原文摘，不增删改写，不夹带心声、操作、旁人或其他事情。没有明确内容或分不清就答未确认。',
      tools: [tool('reach', '只取 offered 里面实际要传达的连续原文。', { words: { type: 'string', minLength: 1 } })],
      messages: [{ role: 'user', content }] };
    if (!fitsContent(packet, content, budget)) return;
    const selected = await selectOnly(packet);
    if (selected?.name !== 'reach') return;
    words = selected.args.words;
  }
  if (signal ? mode !== 'voice' : !uniqueExcerpt(inputText, words) || !offered.includes(words)) return;
  const { old, reference, from, previous, last } = link;
  const origin = { ...old.origin, present: [id] };
  const options = { origin, traveller: person, distant: true, departed: reference.departed };
  const self = { id, name: work.nameOf(id) };
  const details = { self, ...(person && { firstMeeting: person.firstMeeting }) };
  const channel = mode === 'voice' ? '语音' : '文字';
  // Adjacent turns can still be separated by a night in this world.
  const continuing = !request.passage && previous && (previous.mode === 'signal' ? 'voice' : previous.mode) === mode
    && reference.direct === branch.state.turn && last.turn.trace.lwn.sources[0].origin === 'input' && last.turn.narrativeText.trim();
  if (!signal && !continuing) {
    const choice = await write(id, '你是 self。只凭自己的生活、作品条件和对方与你的实际经历判断。'
      + '假如对方想用' + channel + '联系你，双方是否确有这种途径、现在可用、你也会接收？三个都成立才用 receive。'
      + '仅认识不算有途径，不愿接或不确定就写自己的近况。不与对方说话。',
    [tool('receive', '我现在可以而且愿意接收对方的' + channel + '。', {})],
    { ...details, current: link.shared }, { ...options, whereabouts: true, exchange: link });
    if (choice.name !== 'receive') {
      // The offered excerpt can be just the words. Keep the player's own
      // preceding context separate from the proposal and the listener's life.
      const beforeWords = inputText.slice(0, inputText.indexOf(words));
      if (beforeWords.trim()) return { name: 'unreceived', beforeWords };
      return;
    }
  }
  const input = { ...extract(inputText, { excerpt: words ?? offered, kind: signal ? 'action' : 'speech' }, [id]),
    locationId: from, public: false, remote: { ...reference, mode: signal ? 'signal' : mode } };
  const current = projectSources([input], id, inputText, '', work);
  const reply = await write(id, '你是 self。和对方并未见面。'
    + (reference.departed ? '你已经离开上次的现场，只按自己的去向和生活接话。' : 'place 是你这一侧的地方。')
    + (signal ? '按自己的经历决定，双方确有这个途径、此刻通得上而且你愿意接才答。对方还没说话。'
      : '你只收到了 current 的' + channel + '，不在对方现场。')
    + '能有自己的事、拒绝或改主意。只写对方实际能' + (mode === 'voice' ? '听到的声音和你的话' : '读到的你的回信')
    + '，不写动作旁白、私下处境或对方的反应。没接通或不答用 silence。答应赴约不等于已经到场。',
  [tool('silence', '不给对方回话。', {})], { ...details, current }, { ...options, atHome: input });
  if (signal && reply.name === 'silence') return;
  request.verifyReturn();
  return { name: 'distance', id, input, text: reply.name === 'silence' ? '' : reply.text };
}
