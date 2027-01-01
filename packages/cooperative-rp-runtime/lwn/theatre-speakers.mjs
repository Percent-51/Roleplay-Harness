import { fitsContent } from './continuity.mjs';
import { historyExcerpt } from './history-page.mjs';
import { makeRoom } from './memory.mjs';
import { requireLwn } from './work.mjs';

// One reader, one performance. The original authors stay here, not in the
// prompt. A candidate page can still be displaced or fail to fit on lookup.
export function speakerPages({ work, budget }, viewer, currentTurn) {
  const preview = work.experiment === 'preview';
  const heard = new Map();
  const sites = new Map();
  const strangers = new Set();
  const exchanges = new Map();
  const whispers = new Map();

  // The location comes from this listener's signed exchange, before the
  // player moves. A page not retained in the final packet cannot link voices.
  function receipt({ turnNumber, revision, trace, narrativeText }) {
    if (!preview) return;
    const { sources } = trace.lwn;
    const source = sources.find(s => s.circle && s.kind === 'performance'
      && s.author !== viewer && !s.remote && s.receivers.includes(viewer));
    if (source) {
      sites.set(turnNumber, source.locationId);
      exchanges.set(turnNumber, { revision, sources, narrativeText });
    }
    const reply = sources.find(s => s.author === viewer && s.whisper !== undefined && s.inReplyTo);
    if (reply) whispers.set(turnNumber, { reply, gesture: narrativeText.slice(reply.start, reply.end) });
  }

  function project(perceptions, turnNumber) {
    const past = turnNumber !== undefined;
    let changed = false;
    const unknown = [];
    for (const [index, item] of perceptions.entries()) {
      if (item.author === viewer || item.ownSide) continue;
      if (item.author === 'player') {
        if (preview && past && item.shared && !item.addressedToMe) {
          delete item.shared;
          item.在旁 = true;
          changed = true;
        } else if (preview && historyExcerpt(item, 'observed', 'observation') !== undefined) {
          item.author = '现场';
          changed = true;
        }
        continue;
      }
      const label = work.relay.label(viewer, item.author);
      if (preview && !label && item.shared && !item.via) {
        const words = historyExcerpt(item, 'observed', 'performance');
        if (words !== undefined) unknown.push({ index, author: item.author, words });
      }
      item.author = label ?? '对面的人';
      changed = true;
    }
    if (unknown.length) {
      heard.set(turnNumber, unknown);
      for (const item of unknown) strangers.add(item.author);
    }
    return changed;
  }

  function current(perceptions, site) {
    const copy = perceptions.map(item => ({ ...item }));
    project(copy);
    if (heard.has(undefined)) sites.set(undefined, site);
    return copy;
  }

  function page(row) {
    return project(row.perceptions ?? [], row.turnNumber);
  }

  function history(packet, content, direct, guest) {
    // Guest receipts are signed with the real authors, not the names shown
    // to a listener. This also applies when deciding whether to catch up.
    guest?.bind(content);
    const body = JSON.parse(content);
    let changed = false;
    for (const row of [...body.history, ...(body.recalledHistory ?? [])]) {
      if (page(row)) changed = true;
    }
    if (!changed) return content;
    function fit(history) {
      const candidate = JSON.stringify({ ...body, history });
      if (!fitsContent(packet, candidate, budget)) return false;
      content = candidate;
      return true;
    }
    requireLwn(fit(body.history) || makeRoom(body.history, direct, fit), 'LWN_BUDGET');
    return content;
  }

  // Only link adjacent, actually delivered performances. A missing page,
  // a private exchange or a voice on the phone cannot bridge two meetings.
  function distinguishVoices(packet) {
    if (strangers.size < 2) return packet;
    const body = JSON.parse(packet.messages[0].content);
    const pages = [...body.history, ...(body.recalledHistory ?? []), ...(body.reading?.history ?? [])];
    if (heard.has(undefined)) pages.push({ perceptions: body.current });
    const turn = row => row.turnNumber ?? currentTurn;
    pages.sort((a, b) => turn(a) - turn(b));
    let lastTurn, lastSite, next = 0;
    let previous = new Map();
    for (const row of pages) {
      const site = sites.get(row.turnNumber);
      if (!site || site !== lastSite || turn(row) !== lastTurn + 1) previous.clear();
      const voices = new Map();
      for (const { index, author, words } of heard.get(row.turnNumber) ?? []) {
        const item = row.perceptions[index];
        if (item?.author !== '对面的人' || historyExcerpt(item, 'observed', 'performance') !== words) continue;
        const voice = previous.get(author) ?? { items: [] };
        voices.set(author, voice);
        const wordsOnly = row.perceptions[index + 1];
        const sameVoice = wordsOnly?.author === '对面的人' && historyExcerpt(wordsOnly, 'heard', 'whisper') !== undefined;
        for (const part of sameVoice ? [item, wordsOnly] : [item]) {
          if (voice.mark) part.author = voice.mark;
          else voice.items.push(part);
        }
      }
      const neighbours = new Set([...previous.values(), ...voices.values()]);
      previous = voices;
      lastSite = site;
      lastTurn = turn(row);
      if (!voices.size || neighbours.size < 2) continue;
      for (const voice of neighbours) {
        if (voice.mark) continue;
        do voice.mark = '同席·' + ++next;
        while (work.relay.resolve(viewer, voice.mark) !== undefined || voice.mark === body.self?.name || voice.mark === viewer);
        for (const item of voice.items) item.author = voice.mark;
      }
    }
    if (!next) return packet;
    const content = JSON.stringify(body);
    const system = packet.system + '同席·数字只在眼前这些连续片段中帮你分清说话的人，不是称呼，不写进表演或私记。';
    const offer = { ...packet, system, messages: [{ ...packet.messages[0], content }] };
    if (fitsContent(offer, content, budget)) return offer;
    if (fitsContent(packet, content, budget)) return { ...packet, messages: offer.messages };
    return packet;
  }

  function distinguish(packet) {
    const labelled = distinguishVoices(packet);
    if (!whispers.size) return labelled;
    const body = JSON.parse(labelled.messages[0].content);
    const pages = new Map([...body.history, ...(body.recalledHistory ?? []), ...(body.reading?.history ?? [])]
      .map(row => [row.turnNumber, row]));
    let changed = false;
    for (const row of pages.values()) {
      const own = whispers.get(row.turnNumber);
      if (!own) continue;
      // inReplyTo indexes signed sources, not the listener's projected rows.
      // Resolve it there first, then match only words still on this page.
      const { reply, gesture } = own;
      const ref = reply.inReplyTo;
      const original = exchanges.get(ref.turnNumber);
      const line = original?.sources[ref.index];
      if (!line || original.revision !== ref.revision || line.author !== reply.receivers[1]) continue;
      const words = original.narrativeText.slice(line.start, line.end);
      const prior = pages.get(ref.turnNumber);
      const match = prior?.perceptions.filter(p => p.shared && !p.via && historyExcerpt(p, 'observed', 'performance') === words);
      if (match?.length !== 1 || match[0].author === '对面的人') continue;
      const index = row.perceptions.findIndex(p => p.author === viewer && historyExcerpt(p, 'own', 'performance') === gesture);
      if (index < 0) continue;
      const whisper = row.perceptions[index + 1];
      if (whisper?.author !== viewer || historyExcerpt(whisper, 'own', 'whisper') !== reply.whisper) continue;
      whisper.低声回应 = match[0].author;
      changed = true;
    }
    if (!changed) return labelled;
    const content = JSON.stringify(body);
    if (!fitsContent(labelled, content, budget)) return labelled;
    return { ...labelled, messages: [{ ...labelled.messages[0], content }] };
  }

  return { current, history, page, receipt, distinguish };
}
