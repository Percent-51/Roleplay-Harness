import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { circleSight } from './experience.mjs';
import { requireLwn } from './work.mjs';

const field = { type: 'string', minLength: 1 };
const transfers = ['start', 'start_held', 'take', 'replace', 'put_down', 'pick_up', 'accept', 'give_back', 'pass', 'receive', 'use'];
const placement = { type: 'object', additionalProperties: false, required: ['at', 'excerpt'],
  properties: { at: field, excerpt: field } };
const item = { type: 'object', additionalProperties: false, required: ['at', 'move', 'amount', 'excerpt'],
  properties: { at: field, move: { ...field, enum: transfers }, amount: field, excerpt: field,
    holder: { ...field, enum: ['player', 'actor'] }, placement } };

// Only the addressed person's side of an exchange is relevant. No direct
// contact (undefined) differs from a missing required receipt (null).
export function deliveryTo(sources, id, { input, story, signed }) {
  if (id === 'player') return;
  let delivery;
  for (const [index, s] of sources.entries()) {
    const speech = s.origin === 'input' && s.kind === 'speech' && s.address?.includes(id);
    if (!speech && !(s.origin === 'input' && s.kind === 'action' || s.origin === 'story' && s.kind === 'observation')) continue;
    if (s.author !== 'player' || s.remote || s.atOrigin || s.inTransit || s.public
      || !s.receivers.includes(id) || s.circle && !s.address?.includes(id)) continue;
    const excerpt = (s.origin === 'input' ? input : story).slice(s.start, s.end);
    if (signed && !signed.some(row => row.actorId === id && row.perceptions?.some(p => p.author === 'player'
      && p.kind === s.kind && p.relation === (speech ? 'heard' : 'observed') && p.excerpt === excerpt && !p.via))) return null;
    if (speech) {
      delivery = { ...delivery, spoken: excerpt };
      // The addressee received the full line. The split audience identifies
      // a gesture inside it, not an additional receipt from a bystander.
      const sight = s.circle && circleSight(sources, index);
      if (sight) {
        const { origin, start, end } = sight;
        delivery.gesture = { origin, start, end, excerpt: excerpt.slice(start - s.start, end - s.start) };
      }
    } else delivery = { excerpt, origin: s.origin, start: s.start, end: s.end };
  }
  return delivery;
}

export function countedView({ from, subject, through, unit, result }, locationId) {
  const { at, total, left, held, spent, deposits = [] } = result;
  const placed = deposits.reduce((sum, item) => sum + item.amount, 0);
  const nearby = deposits.filter(row => row.locationId === locationId).map(({ at, excerpt, amount }) => ({ at, excerpt, amount }));
  const source = result.locationId === undefined ? { startedInHand: true } : { here: result.locationId === locationId };
  return { from, subject, through, at, status: 'counted', unit, total, left, ...source,
    held, withOthers: total - left - held - spent - placed, spent, ...(placed && { placed, nearby }) };
}

// Each movement is grounded in one signed passage. A hand-to-hand
// transfer needs both, and the receiving actor must have seen the first.
function receipt(page, { at, move, amount, excerpt, holder, placement }, preceding) {
  if (!page || page.reportOnly || !page.locationId || !transfers.includes(move)
    || !Number.isSafeInteger(amount) || amount <= 0 || at !== page.n
    || typeof excerpt !== 'string' || !excerpt.trim() || !excerpt.isWellFormed()) return;
  const start = page.story.indexOf(excerpt);
  if (start < 0 || start !== page.story.lastIndexOf(excerpt)) return;
  const part = page.parts.find(p => p.text.includes(excerpt));
  if (!part) return;
  const offer = part.delivery?.gesture ?? part.delivery;
  if (move === 'accept' && !offer?.excerpt) return;
  if (move === 'give_back' && part.delivery === null) return;
  if (move === 'receive') {
    if (preceding?.move !== 'pass' || preceding.at !== at || preceding.amount !== amount
      || part.author === 'player' || preceding.author === part.author) return;
    const offer = page.parts.find(p => p.author === preceding.author && p.text.includes(preceding.excerpt));
    if (!offer?.shownTo?.includes(part.author)) return;
  }
  const step = { at, revision: page.revision, start, excerpt, move, amount, author: part.author, locationId: page.locationId };
  if (move === 'start_held') {
    // The reading can identify the side, not choose the owner. A narrator
    // describing somebody else's pocket cannot sign on their behalf.
    if (holder !== (part.author === 'player' ? 'player' : 'actor')) return;
    step.holder = holder;
  } else if (holder !== undefined) return;
  if (move === 'pick_up') {
    if (!Number.isSafeInteger(placement?.at) || placement.at < 1 || placement.at > at
      || typeof placement.excerpt !== 'string' || !placement.excerpt.trim() || !placement.excerpt.isWellFormed()) return;
    step.placement = { at: placement.at, excerpt: placement.excerpt };
  } else if (placement !== undefined) return;
  if (move === 'accept') {
    const { origin, start, end } = offer;
    step.contact = { origin, start, end };
  }
  return step;
}

// A shelf can hold several shares of a single lot. Only the order and
// unique passage of the deposit identify one share, not its description.
const portion = ({ at, excerpt }) => at + ':' + excerpt;

function apply(before, { from, subject, unit }, moves) {
  let current = before && { ...before };
  const custody = new Map(before?.custody);
  const deposits = new Map(before?.deposits?.map(row => [portion(row), row]));
  let last;
  for (const step of moves) {
    const { at, start, excerpt, move, amount, author, locationId } = step;
    if (last && (at < last.at || at === last.at && start < last.start + last.excerpt.length)) return;
    if (last?.move === 'pass' && move !== 'receive') return;
    const giver = last?.author;
    last = step;
    const player = author === 'player';
    if (!current) {
      if (at !== from || !excerpt.includes(subject) || !excerpt.includes(unit)) return;
      const origin = { status: 'counted', at, origin: excerpt, total: amount, spent: 0 };
      if (move === 'start' && player) {
        current = { ...origin, locationId, left: amount, held: 0 };
      } else if (move === 'start_held') {
        // The first count was already in hand. There is no bin at the
        // site of that encounter to take from or put anything back into.
        current = { ...origin, left: 0, held: player ? amount : 0 };
        if (!player) custody.set(author, amount);
      } else return;
      continue;
    }
    const owner = player ? current.held : custody.get(author) ?? 0;
    let next;
    switch (move) {
      case 'take':
        if (current.locationId !== locationId || amount > current.left) return;
        current.left -= amount;
        next = owner + amount;
        break;
      case 'replace':
        if (current.locationId !== locationId || amount > owner) return;
        current.left += amount;
        next = owner - amount;
        break;
      case 'put_down':
        if (amount > owner || deposits.has(portion(step))) return;
        deposits.set(portion(step), { at, excerpt, locationId, amount });
        next = owner - amount;
        break;
      case 'pick_up': {
        const key = portion(step.placement);
        const row = deposits.get(key);
        if (!row || row.locationId !== locationId || amount > row.amount) return;
        if (amount === row.amount) deposits.delete(key);
        else deposits.set(key, { ...row, amount: row.amount - amount });
        next = owner + amount;
        break;
      }
      case 'accept':
        if (player || amount > current.held) return;
        current.held -= amount;
        next = owner + amount;
        break;
      case 'give_back':
        if (player || amount > owner) return;
        current.held += amount;
        next = owner - amount;
        break;
      case 'pass':
        if (player || amount > owner) return;
        continue;
      case 'receive': {
        // receipt() already matched the two quantities and signatures.
        const remaining = custody.get(giver) - amount;
        if (remaining) custody.set(giver, remaining);
        else custody.delete(giver);
        next = owner + amount;
        break;
      }
      case 'use':
        if (amount > owner) return;
        current.spent += amount;
        next = owner - amount;
        break;
      default: return;
    }
    current.at = at;
    if (player) current.held = next;
    else if (next) custody.set(author, next);
    else custody.delete(author);
  }
  if (!current || last?.move === 'pass') return;
  if (deposits.size) current.deposits = [...deposits.values()];
  else delete current.deposits;
  return { ...current, custody: [...custody] };
}

// Store only this check's changes and a link to the last changing check.
// Forks keep page positions, not the parent's turn IDs. No updates are
// applied while reading old checks; reconstruct every balance from evidence.
export function verifiedStock(check, n, located, visit) {
  const chunks = [];
  let part = check;
  while (true) {
    if (!part || part.from !== check.from || part.subject !== check.subject || part.unit !== check.unit
      || part.revision !== check.revision || ![n - 1, n].includes(part.through)
      || !Array.isArray(part.moves) || chunks.length && !part.moves.length) return false;
    chunks.push(part);
    const { previous } = part;
    if (!previous) break;
    if (!Number.isSafeInteger(previous.at) || previous.at <= check.from || previous.at >= n) return false;
    n = previous.at;
    const origin = located(n);
    if (!origin || origin.revision !== previous.revision) return false;
    const matches = origin.checks.filter(c => c.from === check.from && c.subject === check.subject);
    if (matches.length !== 1) return false;
    part = matches[0];
  }
  let through = check.from - 1, balance;
  for (const chunk of chunks.reverse()) {
    for (const [i, step] of chunk.moves.entries()) {
      if (!Number.isSafeInteger(step?.at) || step.at <= through || step.at > chunk.through
        || !isDeepStrictEqual(receipt(located(step.at), step, chunk.moves[i - 1]), step)) return false;
    }
    balance = apply(balance, check, chunk.moves);
    if (!balance || !isDeepStrictEqual(balance, chunk.result)) return false;
    through = chunk.through;
  }
  if (visit) for (const { moves } of chunks) {
    for (const [i, step] of moves.entries()) visit(step, moves[i + 1]);
  }
  return true;
}

const account = '只清点 subject 在 from 首次点清的同一批整件。按时间顺序逐次读取 history 里真正发生的动作。'
  + 'start 仅用于玩家在原处清点的全批，不等于取得。若本人第一次数清的是手中已有的新一批，用 start_held，'
  + '仅此动作另填 holder：玩家自己填 player，其他人亲手数自己拿着的填 actor。旁白代述、重数旧物不算。'
  + 'take 署名人从原处取走，replace 把自己手里的放回原处。startedInHand 没有原处可取还。use 用掉自己的。'
  + 'put_down 把自己持有的一份另放，pick_up 在当地实际拿起这一份。只有 pick_up 要填 placement：放下时的楼号 at 和原段 excerpt，'
  + '从 prior.nearby、placements 或本次读取的 put_down 指认。另放不算原处退回、交人或被人看见。'
  + 'accept 当事人亲自接过玩家交来的一份，give_back 持有人亲手给玩家且玩家已拿到。仅递出、替玩家决定收下不算。'
  + '两位当事人之间直接交接且已经接下，先列原持有人递来的 pass，再列接收人的 receive，同页同量。没接下不列。'
  + '一动一段，摘完整连续原文，保留条件和否定。at 是动作楼号，amount 是本次变化量，按 unit 换写成正整数十进制数字。'
  + '不抄总余量来代替变化量，不猜数量或经手人。不把有人想要、说过、许诺、仅递出、听说、messageOnly、unconfirmed 当成拿到。'
  + '同名难辨、单位不明、补货或转交方式无法表示、无法确认时答未确认，不交工具。';

function readMoves(raw, start, end, read) {
  const moves = [];
  for (const proposal of raw) {
    const at = Number(proposal.at), amount = Number(proposal.amount);
    if (!Number.isSafeInteger(at) || String(at) !== proposal.at || at < start || at > end
      || String(amount) !== proposal.amount) return;
    const { placement } = proposal;
    const placedAt = Number(placement?.at);
    if (placement !== undefined && String(placedAt) !== placement?.at) return;
    const step = receipt(read(at), { ...proposal, at, amount,
      ...(placement && { placement: { at: placedAt, excerpt: placement.excerpt } }) }, moves.at(-1));
    if (!step) return;
    moves.push(step);
  }
  return moves;
}

// Different choices of punctuation around a quotation are harmless. A
// different amount, actor or action on the same page is not corroboration.
function corroborate(first, other) {
  if (first.length !== other?.length) return;
  const agreed = [];
  const references = new Map();
  for (const [i, row] of first.entries()) {
    const next = other[i];
    if (next.at !== row.at || next.author !== row.author || next.amount !== row.amount || next.move !== row.move) return;
    let chosen;
    if (next.excerpt.includes(row.excerpt)) chosen = next;
    else if (row.excerpt.includes(next.excerpt)) chosen = row;
    else return;
    // A later pickup in this very reading must cite the same deposit,
    // even if the two readers included different surrounding punctuation.
    if (row.move === 'put_down') {
      const ref = { at: chosen.at, excerpt: chosen.excerpt };
      references.set(portion(row), ref);
      references.set(portion(next), ref);
    } else if (row.move === 'pick_up') {
      const left = references.get(portion(row.placement)) ?? row.placement;
      const right = references.get(portion(next.placement)) ?? next.placement;
      if (!isDeepStrictEqual(left, right)) return;
      chosen = { ...chosen, placement: left };
    }
    agreed.push(chosen);
  }
  return agreed;
}

// Check both directions against what the holder actually saw or heard.
// Do not send the rest of the player's input or the proposed movement.
function exchanges(moves, read) {
  const contacts = new Map();
  for (const { at, move, excerpt } of moves) {
    if (move !== 'accept' && move !== 'give_back') continue;
    const part = read(at).parts.find(p => p.text.includes(excerpt));
    if (!part.delivery) continue;
    if (!contacts.has(at)) contacts.set(at, []);
    const { excerpt: action, gesture, spoken } = part.delivery;
    const delivered = move === 'accept' && gesture ? gesture.excerpt : action;
    contacts.get(at).push({ delivered, spoken, reply: part.text });
  }
  return contacts;
}

// Only a declared stocktake may use this view. The ordinary writer and
// participants never receive the arbiter's rule or the other holders' IDs.
export function stockReader({ work, budget }, signal, tool, selectOnly) {
  const packet = { role: 'player', signal, maxTokens: budget.maxTokens,
    system: work.stocktake + '\n' + account,
    tools: [tool('account_lot', '列出实际变动 moves。明确没有变动只交空参数。',
      { moves: { type: 'array', minItems: 1, items: item } }, [])] };
  function offer(body, instruction) {
    const content = JSON.stringify(body);
    const request = { ...packet, system: packet.system + instruction };
    if (fitsContent(request, content, budget)) return { ...request, messages: [{ role: 'user', content }] };
  }
  async function inspect(request, read, history) {
    const from = history[0].turnNumber, end = history.at(-1).turnNumber;
    const choice = await selectOnly(request);
    if (choice?.name === 'account_lot') return readMoves(choice.args.moves ?? [], from, end, read);
  }
  function prepare(check, history, locationId, read) {
    const { from, subject, unit, result } = check;
    const identity = { from, subject, unit };
    const prior = result && countedView(check, locationId);
    // A look back can span different rooms. The endpoint needn't be the
    // place of a pickup. Supply the old citations, not a proposed transfer.
    const deposits = history.length === 1 ? prior?.nearby : result?.deposits;
    const placements = deposits?.length ? deposits.map(({ at, excerpt }) => ({ at: String(at), excerpt })) : undefined;
    const first = offer({ ...identity, prior, ...(history.length > 1 && { placements }), history }, '从这段的起点读到最后一页。prior 是此前已经核实的结果。');
    if (!first) return;
    return async () => {
      const proposal = await inspect(first, read, history);
      if (!proposal) return;
      let moves = proposal;
      if (proposal.length) {
        // Check conservation before asking anyone to corroborate an
        // impossible transfer. A second view sees no proposed numbers.
        if (!apply(result, check, proposal)) return;
        const cited = new Set(proposal.map(p => p.at));
        const contacts = exchanges(proposal, read);
        const pages = history.filter(p => cited.has(p.turnNumber)).map(page => {
          const exchanges = contacts.get(page.turnNumber);
          return exchanges ? { ...page, exchanges } : page;
        });
        const second = offer({ ...identity, placements, history: pages }, '只列这些原页明确发生的变化。不推断缺页，不推算存量。'
          + (contacts.size ? '交接对照本人收到的言行 delivered、另听到的原话 spoken 和本人的 reply。只询问、没递出、物或数量不合不算接走。'
            + '对方给玩家时，不凭 reply 代玩家改口或接下。明确拒收或交割存疑不确认；确实放回玩家随身处不要求口头同意。' : ''));
        if (!second) return;
        const again = await inspect(second, n => cited.has(n) && read(n), pages);
        if (!again || !apply(result, check, again)) return;
        moves = corroborate(proposal, again);
        if (!moves) return;
      }
      const next = apply(result, check, moves);
      if (!next) return;
      check.result = next;
      check.through = history.at(-1).turnNumber;
      check.moves.push(...moves);
      return true;
    };
  }
  return prepare;
}
