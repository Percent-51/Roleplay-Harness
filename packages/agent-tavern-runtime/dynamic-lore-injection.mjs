import { failure, object } from './protocol.mjs';
import { liveWorldbookEntry, staticWorldbookEntry } from './prompt-material.mjs';

// Reference: flizzywine / dsh-tavern contributors, foreground-worldbook.js and
// worldbook-context-delta.js (AGPL-3.0). AT replays complete rendered frames.
export function validateDynamicLoreInjection(receipts) {
  const ids = new Set();
  if (!Array.isArray(receipts)) throw failure('SAVE_INVALID', '动态设定注入回执需要数组');
  for (const row of receipts) {
    if (!object(row) || Object.keys(row).some(key => !['id', 'title', 'text', 'role', 'version', 'withdrawn'].includes(key)) ||
      row.version !== undefined && typeof row.version !== 'string' ||
      row.withdrawn !== undefined && (row.withdrawn !== true || row.role !== 'system') ||
      !['id', 'title', 'text'].every(key => typeof row[key] === 'string' && row[key].trim()) ||
      !['system', 'assistant', 'user'].includes(row.role) || ids.has(row.id))
      throw failure('SAVE_INVALID', '动态设定回执需要唯一ID、原标题、完整正文与消息角色');
    ids.add(row.id);
  }
}

const idsOf = row => row.worldbookEntryIds ?? (row.worldbookEntryId ? [row.worldbookEntryId] : []);
const renderedText = entry => entry.renderedContent ?? entry.content;
const workshopText = entry => `[${entry.title || 'Entry'}]\n${renderedText(entry)}`;

/** Restore the original frame once, never the later turns that merely referenced it. */
export function projectDynamicLore(request, { loreContext, entries, omitHistoryOnly = false }) {
  const { corpus, history, version } = loreContext;
  const { originals, byId, invocationAnchors } = corpus;
  const current = new Map((entries ?? []).map(entry => [entry.id, entry])), anchors = new Map(), before = new Map();
  const tail = request.messages.find(row => row.kind === 'writer-context' || row.content.startsWith('{"currentChapter":'));
  for (const message of request.messages) {
    const turnId = message.historyTurnId ?? message.id?.replace(/:player$/u, '');
    if (turnId && !anchors.has(turnId)) anchors.set(turnId, message);
  }
  const prior = new Map(), active = new Set(), removed = new Set(), receipts = [], reused = [];
  const chains = new Map(), omitted = new Set();
  let withdrawnBodies = 0;
  const append = (anchor, receipt, historical = false) => {
    if (!before.has(anchor)) before.set(anchor, []);
    const frames = before.get(anchor);
    const start = frames.length;
    if (!receipt.withdrawn && prior.has(receipt.id)) frames.push({ role: 'system', kind: 'worldbook-update',
      content: `动态设定「${receipt.title}」已更新，以下正文取代此前版本。` });
    frames.push({ role: receipt.role, content: receipt.text,
      ...(receipt.withdrawn ? { kind: 'worldbook-withdrawn' } : { kind: 'worldbook-history', worldbookEntryId: receipt.id }) });
    if (receipt.withdrawn) prior.delete(receipt.id);
    else prior.set(receipt.id, receipt);
    // A withdrawal in this request is not yet committed. Only close chains
    // within the verified history, and never discard dialogue-role frames.
    if (!historical) return;
    if (!chains.has(receipt.id)) chains.set(receipt.id, []);
    const chain = chains.get(receipt.id);
    for (let i = start; i < frames.length; i++) chain.push(frames[i]);
    if (!receipt.withdrawn) return;
    chains.delete(receipt.id);
    if (chain.every(frame => frame.role === 'system')) {
      for (const frame of chain) {
        if (frame.kind === 'worldbook-history') withdrawnBodies++;
        if (omitHistoryOnly) omitted.add(frame);
      }
    }
  };
  for (const turn of history) {
    for (const receipt of turn.dynamicLoreInjection ?? []) {
      // Old frames can contain a stale current-state reference or an example with its own anchor.
      if (invocationAnchors?.has(receipt.id)) continue;
      if (!byId.has(receipt.id) || receipt.version !== version(receipt.id) || receipt.withdrawn && !prior.has(receipt.id)) continue;
      append(anchors.get(turn.id) ?? tail, receipt, true);
    }
  }
  const layers = request.settingContext?.injectionLayers;
  if (layers && withdrawnBodies) {
    if (omitHistoryOnly) layers.omittedWithdrawnHistoryBodyCount = withdrawnBodies;
    else layers.withdrawnHistoryBodyCount = withdrawnBodies;
  }
  for (const message of request.messages) {
    const ids = idsOf(message);
    if (!ids.length || message.cacheStatic) continue;
    const kept = [];
    for (const id of ids) {
      const entry = current.get(id), original = originals.get(id) ?? entry;
      if (!entry || !byId.has(id) || liveWorldbookEntry(original, corpus) || staticWorldbookEntry(original)) {
        kept.push(id);
        continue;
      }
      if (!renderedText(entry)?.trim()) continue;
      active.add(id);
      const previous = prior.get(id), title = byId.get(id).title;
      const text = message.worldbookEntryIds ? workshopText(entry) : renderedText(entry);
      if (previous?.text === text && previous.role === message.role && previous.title === title) reused.push({ id, title });
      else receipts.push({ id, title, text, role: message.role, version: version(id) });
    }
    if (!kept.length) removed.add(message);
    else if (kept.length !== ids.length) {
      // AT groups only the changing workshop entries here. Rebuild by insertion ID, never by matching rendered text.
      message.worldbookEntryIds = kept;
      message.content = kept.map(id => workshopText(current.get(id))).join('\n\n');
    }
  }
  for (const [id, previous] of prior) if (!active.has(id)) receipts.push({ id, title: previous.title,
    role: 'system', text: `动态设定「${previous.title}」已撤回，此前内容不再生效。`, withdrawn: true, version: previous.version });
  for (const receipt of receipts) append(tail, receipt);
  if (before.size || removed.size) {
    const messages = [], indexes = new Map();
    for (const message of request.messages) {
      for (const frame of before.get(message) ?? []) if (!omitted.has(frame)) messages.push(frame);
      if (!removed.has(message)) messages.push(message);
    }
    for (const frame of before.get(undefined) ?? []) if (!omitted.has(frame)) messages.push(frame);
    for (const [index, message] of messages.entries()) for (const id of idsOf(message)) indexes.set(id, index);
    for (const row of [...(request.worldbookTrace ?? []), ...(request.settingInjectionTrace ?? [])]) {
      if (row.messageIndex != null) row.messageIndex = indexes.get(row.entryId) ?? null;
    }
    request.messages = messages;
  }
  if (reused.length) request.messages.push({ role: 'system', content: JSON.stringify({ recentWorldbook: reused }) });
  if (receipts.length) request.dynamicLoreInjection = receipts;
  request.dynamicLoreTrace = reused.map(row => ({ entryId: row.id, disposition: 'recent-deduplicated' }));
  return request;
}
