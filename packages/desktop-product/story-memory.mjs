import { randomUUID, hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { hideProtocolBlocksOnly } from '../compatibility/play-display-regex.mjs';
import { buildHistorySummaryRequest, assertSummaryFinish } from '../agent-tavern-runtime/history-compaction.mjs';
import { canProjectHistory } from '../agent-tavern-runtime/history-proof.mjs';
import { memorySourceLabels } from '../agent-tavern-runtime/memory-source-labels.mjs';

const proof = value => hash('sha256', JSON.stringify(value), 'base64url');
const reject = (code = 'MEMORY_INPUT') => { throw hostError(code, '记忆操作无效或来源已改变，请刷新当前存档'); };
const valid = value => typeof value === 'string' && !!value.trim();
const storyKinds = { sources: 'story_diary', entities: 'entity_registry', relationships: 'relationship_impression', notes: 'player_note' };
const clean = text => hideProtocolBlocksOnly(text).trim();
const at = row => row.scope.runtimeId === 'agent-tavern';
const setting = row => row.archive.storyMeta('settings') ?? {};
const revision = row => proof([row.bindingId, row.storyState().revision, row.archive.readGeneration()]);
function capabilities(row) {
  const settings = setting(row), enabled = at(row) || settings.recall === true;
  return { contractVersion: 'rph-memory@1', bindingId: row.bindingId, snapshotRevision: revision(row),
    memoryCapabilities: { collections: ['journal', 'entities', 'relationships', 'notes', 'sources'],
      recall: { mode: at(row) ? 'automatic' : 'optional', enabled, canConfigure: !at(row), canInspect: false },
      preferences: { canConfigure: !at(row), enabled: at(row) ? row.readPlayPreference?.() === true : settings.preferences === true },
      summary: { manual: !!row.summarize, automatic: !!row.summarize && at(row) && settings.automatic === true,
        canConfigure: !!row.summarize && at(row), mayUseModel: !!row.summarize },
      actions: ['search','openSource','createNote','editNote','undoEdit','pinDisplay', ...(enabled ? ['pinRecall','suppressRecall','restore'] : [])] } };
}

function stMemorySources(binding, scope, base, messages) {
  const key = memoryV2ScopeKey(scope), active = new Set(base.messages.map(m => m.id));
  const eligible = new Map();
  for (const [id,stamp] of binding.cursor.proofs) if (active.has(id)) eligible.set(proof([key,id,stamp]),id);
  const blocks = [];
  for (const note of binding.archive.storyRows('player_note').reverse()) {
    if (note.status !== 'normal' || !note.recallPinned || note.noteSource && !eligible.has(note.noteSource.ref)) continue;
    blocks.push({ note, text: '玩家手记（非权威）：' + note.text });
    if (blocks.length === 16) break;
  }
  const retained = new Set(messages.map(m => m.id));
  for (const volume of (binding.archive.storyMeta('volumes') ?? []).reverse()) {
    if (blocks.length >= 16) break;
    if (volume.refs.every(ref => eligible.has(ref) && !retained.has(eligible.get(ref))))
      blocks.push({ volume, text: '前情回顾（非权威）：' + volume.text });
  }
  return blocks;
}

export function stMemoryBlocks(binding, scope, base, messages) {
  return stMemorySources(binding, scope, base, messages).map(part => part.text);
}

// Only the parts actually fitted into this prompt confer a dependency. Neither
// the source records nor the guard are part of the serializable ST request.
export function stMemorySlot(binding, scope, base, messages, readPreferences, readers) {
  const { archive, cursor } = binding;
  const options = archive.storyMeta('settings');
  if (!options?.recall && !options?.preferences) return;
  return () => {
    const settings = archive.storyMeta('settings');
    const parts = settings.recall ? stMemorySources(binding, scope, base, messages) : [];
    if (settings.preferences) {
      const entry = readPreferences?.(messages, scope);
      const preference = typeof entry === 'string' ? { text: entry, current: () => readPreferences(messages, scope) === entry } : entry;
      if (preference?.text) parts.push({ preference, text: preference.text });
    }
    return { blocks: parts.map(p => p.text), retain(indices) {
      const used = indices.map(index => parts[index]);
      const notes = used.filter(p => p.note).map(p => p.note);
      const volumes = used.filter(p => p.volume).map(p => p.volume);
      const preference = used.find(p => p.preference)?.preference;
      const controller = new AbortController(), revision = cursor.revision;
      let closed = false;
      function current() {
        if (binding.owner !== scope || binding.cursor !== cursor || cursor.revision !== revision) return false;
        const allowed = archive.storyMeta('settings');
        if (preference && (!allowed?.preferences || !preference.current())) return false;
        if ((notes.length || volumes.length) && !allowed?.recall) return false;
        if (notes.length) {
          const rows = archive.storyRows('player_note', notes.map(note => note.id));
          const byId = new Map(rows.map(note => [note.id, note]));
          for (const prior of notes) {
            const now = byId.get(prior.id);
            if (!now?.recallPinned || now.status !== 'normal' || now.text !== prior.text ||
                now.noteSource?.ref !== prior.noteSource?.ref) return false;
          }
        }
        if (volumes.length) {
          const available = archive.storyMeta('volumes') ?? [];
          if (!volumes.every(prior => available.some(v => isDeepStrictEqual(v, prior)))) return false;
        }
        return true;
      }
      function recheck() {
        if (controller.signal.aborted) return;
        try { if (!closed && current()) return; } catch { /* An unreadable source cannot authorize a send. */ }
        controller.abort(hostError('MEMORY_CONTEXT_STALE', '本轮引用的记忆已变更或无法核实，请先检查原存档和手记。'));
      }
      const reader = { workId: scope.workId, recheck };
      const unsubscribe = preference?.observe?.(recheck);
      readers.add(reader);
      return { signal: controller.signal,
        assertMemoryAccess() { recheck(); controller.signal.throwIfAborted(); },
        close() { closed = true; readers.delete(reader); unsubscribe?.(); } };
    } };
  };
}

function sources(row) {
  const state = row.storyState(), byId = new Map(), byRef = new Map();
  if (state.branchId !== undefined && state.branchId !== row.scope.branchId) reject('PLAY_ARCHIVE_RETIRED');
  const turns = state.turns && new Map(state.turns.map((turn, i) => [turn.id, { turn, i }]));
  for (const raw of row.archive.storyRows('story_diary')) {
    const id = raw.sourceId;
    if (raw.id !== 'turn:' + id || raw.origin !== 'source') continue;
    const match = turns?.get(id), stamp = turns ? match?.turn.revision : state.proofs.get(id);
    if (stamp == null) continue;
    const ref = proof([row.bindingKey, id, stamp]);
    const source = { ref, label: match ? '第' + (match.i + 1) + '楼' : raw.title, state: 'available', precision: 'turn' };
    const data = { id, source, raw, turn: match?.turn, position: match?.i ?? state.pairs.get(id)?.assistant,
      // ST aiText is the projected diary before player edits. originalText is for provenance only.
      get text() { return match ? '玩家：' + match.turn.input + '\n正文：' + clean(match.turn.text) : clean(raw.aiText); } };
    byId.set(id, data); byRef.set(ref, data);
  }
  return { state, byId, byRef, ordered: [...byId.values()].sort((a,b) => a.position - b.position) };
}

function publicSummary(summary) {
  const sections = summary?.sections;
  if (!Array.isArray(sections) || sections.length !== 6 || !sections.every(s => typeof s === 'string')) return '';
  // Only narrative sections. Never expose inventory/state, debug objects or the model's private work area.
  const visible = sections.map(s => clean(s)).map(s => !/[{}]|<\/?(?:think|analysis|debug|state|tool_call)\b|(?:stateDelta|stat_data|pendingArchive|UpdateVariable)/iu.test(s) ? s : '');
  const text = [0,1,2,4,5].map(i => visible[i]).filter(Boolean).join('\n');
  return text && { text, entities:visible[1], relationships:visible[2], unresolved:visible[4] };
}
function validVolumes(row, view) {
  const volumes = row.archive.storyMeta('volumes') ?? [];
  const checkpoint = row.preparedHistory?.() ?? view.state.historyCheckpoints?.findLast(c => canProjectHistory(view.state, c));
  for (const part of checkpoint?.summary?.volumes ?? []) {
    const refs = part.sourceTurnIds.map(id => view.byId.get(id)?.source.ref);
    const projection = publicSummary(part.summary);
    if (projection && refs.every(Boolean)) volumes.push({ refs, ...projection });
  }
  return volumes.filter(v => v.refs.length && v.refs.every(ref => view.byRef.has(ref)));
}
// A summary can cite its source messages in parentheses. Story identifiers, mixed
// prose and citations we cannot resolve to this volume must remain verbatim.
const messageUuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function withoutVolumeCitations(text, ids) {
  if (!text || !ids.size) return text;
  return text.replace(/（([^（）\r\n]+)）|\(([^()\r\n]+)\)/g, (whole, wide, narrow) =>
    (wide ?? narrow).split(/[、，,]/).every(id => ids.has(id.trim())) ? '' : whole).trim();
}
function journals(row, view, collection = 'journal') {
  const volumes = validVolumes(row, view);
  const result = new Map();
  for (const volume of volumes) {
    const { refs } = volume;
    const ids = new Set(refs.map(ref => view.byRef.get(ref).id).filter(id => messageUuid.test(id)));
    const text = withoutVolumeCitations(collection === 'journal' ? volume.text : volume[collection], ids);
    if (!text) continue;
    const unresolved = withoutVolumeCitations(volume.unresolved, ids);
    const first = view.byRef.get(refs[0]), last = view.byRef.get(refs.at(-1));
    const ref = proof(refs), label = first.source.label + ' 至 ' + last.source.label;
    const entryRole = collection === 'journal' ? 'stage-summary' : collection === 'entities' ? 'experience' : 'relation-arc';
    result.set(ref, { id: 'volume:' + collection + ':' + ref, domain: 'story', collection, entryRole,
      attribution: { certainty:'interpretation' }, ...(unresolved && { unresolved }),
      title: label, displayText: text, origin: 'derived', status: 'active', revision: proof([ref,text]),
      sources: [{ ref, label, state: 'available', precision: 'range' }], controls: { actions: ['openSource'] },
      range: { from: first.source.ref, to: last.source.ref } });
  }
  return [...result.values()];
}

function markSameTitles(items) {
  const groups = new Map();
  for (const item of items) {
    if (item.entryRole !== 'experience' || item.subjectRefs?.length || item.range || !item.sources.length || !valid(item.title)) continue;
    if (!groups.has(item.title)) groups.set(item.title, []);
    groups.get(item.title).push(item);
  }
  for (const group of groups.values()) if (group.length > 1) {
    group.forEach((item, index) => { item.sameTitle = { position: index + 1, total: group.length }; });
  }
}

function itemOf(raw, collection, view, enabled) {
  const note = collection === 'notes', source = view.byId.get(raw.sourceId);
  const evidence = [];
  if (note && raw.noteSource) {
    const { ref, label } = raw.noteSource;
    evidence.push(view.byRef.get(ref)?.source ?? { ref, label, state: 'changed', precision: 'turn' });
  } else if (source) {
    const quote = raw.quote ?? (raw.id.startsWith('excerpt:') ? raw.text : null);
    const side = raw.sourceMessageId === raw.sourceId + ':player' ? source.turn?.input : clean(source.turn?.text ?? '');
    evidence.push(quote && side?.includes(quote) ? { ...source.source, quote, precision: 'fragment' } : source.source);
  }
  const suppressed = raw.status === 'suppressed';
  const actions = ['pinDisplay', ...(note ? ['editNote'] : []), ...(evidence.some(s => s.state === 'available') ? ['openSource'] : []),
    ...(enabled && (note || view.state.turns) ? [
      ...(!note || evidence[0]?.state !== 'changed' ? ['pinRecall'] : []), suppressed ? 'restore' : 'suppressRecall'] : [])];
  const entryRole = note ? 'player-note' : collection === 'sources' ? 'raw-turn' : collection === 'relationships' ? 'relation-arc' : source ? 'experience' : 'profile';
  const profile = entryRole === 'profile';
  const displayText = collection === 'sources' ? source.text : note ? raw.text : clean(profile ? raw.displayText ?? raw.text : raw.text);
  return { id: raw.id, revision: proof([raw.id,raw.revision,raw.title,displayText,raw.status,raw.pinned,raw.displayPinned,raw.recallPinned]),
    domain: 'story', collection, entryRole, title: raw.title, displayText, origin: note ? 'user' : raw.interpretation ? 'derived' : 'source',
    ...(profile && raw.displayRole === 'work-profile' && { displayRole: raw.displayRole }),
    status: suppressed ? 'suppressed' : 'active', sources: evidence,
    controls: { actions, displayPinned: raw.displayPinned === true, recallPinned: note ? (raw.recallPinned ?? !!view.state.turns) : raw.pinned, recallSuppressed: suppressed },
    ...(typeof raw.entityId === 'string' && !raw.entityId.startsWith('st-speaker:') && { subjectRefs: [raw.entityId] }),
    ...(raw.sourceMessageId && source && !note && { attribution: { certainty: raw.interpretation ? 'interpretation' : 'source',
      ...(raw.sourceMessageId !== raw.sourceId && { perspective: raw.sourceMessageId.endsWith(':player') ? 'player' : 'assistant' }) } }),
    ...(collection === 'sources' && { sourceLabels: memorySourceLabels(displayText) }) };
}
// A job belongs to a live archive, not to a page. Normal appends keep its dependency proof valid.
const jobs = new WeakMap();
let active = 0;
function summarize(row, view, automatic = false) {
  if (!row.summarize) reject('MEMORY_UNAVAILABLE');
  const prior = jobs.get(row.archive);
  if (prior?.status === 'running') return prior;
  const covered = new Set(validVolumes(row, view).flatMap(v => v.refs));
  const pending = view.ordered.filter(d => d.raw.status === 'normal' && !covered.has(d.source.ref) && (!d.turn || d.turn.settled && !d.turn.pendingArchive && !d.turn.truncated));
  if (!pending.length) return { status: 'current', calls: 0 };
  if (automatic && !pending.some(d => d.turn.advanceOutline || d.turn.advance)) {
    const turns = new Set(pending.map(d => d.id));
    const important = ['relationship_impression','entity_registry'].flatMap(kind => row.archive.storyRows(kind))
      .filter(e => e.status === 'normal' && e.id.startsWith('excerpt:') && turns.has(e.sourceId));
    if (important.length < 6) return;
  }
  if (active >= 2) reject('MEMORY_BUSY');
  const batch = pending.slice(-64), refs = batch.map(d => d.source.ref);
  const request = buildHistorySummaryRequest(batch.map(d => ({ turnId: d.id, text: d.text })), { auxiliarySlotMode: 'inherited' });
  const job = { jobId: randomUUID(), status: 'running', calls: 1, sourceCount: refs.length, remaining: pending.length - batch.length };
  const task = async signal => {
    signal?.throwIfAborted();
    const result = await row.summarize({ ...request, signal });
    signal?.throwIfAborted();
    assertSummaryFinish(result);
    const projection = publicSummary(typeof result === 'string' ? JSON.parse(result) : result);
    if (!projection) reject('HISTORY_SUMMARY_SHAPE');
    const current = sources(row);
    if (!refs.every(ref => current.byRef.get(ref)?.raw.status === 'normal')) { job.status = 'discarded'; return; }
    const volumes = row.archive.storyMeta('volumes') ?? [];
    row.archive.storyMeta('volumes', [...volumes.filter(v => v.refs.every(ref => current.byRef.has(ref))), { refs, ...projection }]);
    job.status = 'completed';
  };
  const work = row.runJournal ? row.runJournal(task) : Promise.resolve().then(() => task());
  if (!work) reject('MEMORY_BUSY');
  jobs.set(row.archive, job); active++;
  work.catch(error => {
    job.status = error.name === 'AbortError' ? 'discarded' : 'failed'; job.code = error.code ?? 'MEMORY_SUMMARY_FAILED';
  }).finally(() => { active--; });
  return job;
}
export function automaticJournal(row) {
  if (!row.summarize || !setting(row).automatic) return;
  try { summarize(row, sources(row), true); }
  catch (error) { jobs.set(row.archive, { jobId: randomUUID(), status: 'failed', calls: 0, code: error.code ?? 'MEMORY_SUMMARY_FAILED' }); }
}

export function createStoryMemory(row, check) {
  const receipts = new Map(), edits = new Map();
  const withUndo = item => {
    const previous = edits.get(item.id);
    if (previous && previous.after === proof([item.title,item.displayText])) item.controls.actions.push('undoEdit');
    return item;
  };
  const describe = () => capabilities(row);
  function execute(method, input) {
    check();
    if (input.bindingId !== row.bindingId) reject('PLAY_ARCHIVE_RETIRED');
    const contract = describe(), enabled = contract.memoryCapabilities.recall.enabled;
    if (method === 'describe') return contract;
    if (method === 'job') {
      const job = jobs.get(row.archive);
      if (!job && input.jobId === undefined) return { status: 'idle', calls: 0, snapshotRevision: contract.snapshotRevision };
      if (!job || input.jobId !== undefined && input.jobId !== job.jobId) reject('MEMORY_UNAVAILABLE');
      return { ...job, snapshotRevision: contract.snapshotRevision };
    }
    const writing = ['mutate','configure','summarize'].includes(method);
    if (writing) {
      if (!valid(input.requestId) || input.requestId.length > 128) reject();
      const old = receipts.get(input.requestId);
      if (old) {
        if (old.signature !== proof([method,input])) reject('MEMORY_REQUEST_CONFLICT');
        return old.value;
      }
      if (input.expectedRevision !== contract.snapshotRevision) reject('MEMORY_STALE');
    }
    const view = sources(row);
    function collectionRows(collection, id) {
      if (collection === 'journal') return journals(row, view);
      if (!Object.hasOwn(storyKinds, collection)) reject();
      const rows = collection === 'sources' ? view.ordered.map(d => d.raw) : row.archive.storyRows(storyKinds[collection], id ? [id] : undefined);
      const current = rows.filter(r => (!id || r.id === id) && (collection !== 'notes' || r.origin === 'player') &&
        (!r.id.startsWith('excerpt:') || view.byId.get(r.sourceId)?.turn?.revision === r.revision));
      const visible = collection === 'entities' && at(row) && row.projectList
        ? row.projectList({ view: 'player', scope: row.scope, items: current }).items : current;
      return visible.map(r => withUndo(itemOf(r, collection, view, enabled)))
        .concat(['entities','relationships'].includes(collection) ? journals(row,view,collection) : []);
    }
    function get(id) {
      if (!valid(id)) reject();
      for (const collection of contract.memoryCapabilities.collections) {
        const item = collectionRows(collection, id).find(i => i.id === id);
        if (item) return item;
      }
      reject('MEMORY_UNAVAILABLE');
    }
    if (method === 'list') {
      const { collection = 'journal', offset = 0, limit = 30, query = '' } = input;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100 || typeof query !== 'string') reject();
      if (input.expectedRevision !== undefined && input.expectedRevision !== contract.snapshotRevision) reject('MEMORY_STALE');
      if (collection === 'sources' && !query) {
        const rows = view.ordered.toReversed().sort((a,b) => Number(!!b.raw.displayPinned) - Number(!!a.raw.displayPinned));
        return { total: rows.length, hasMore: offset + limit < rows.length, snapshotRevision: contract.snapshotRevision,
          items: rows.slice(offset,offset + limit).map(d => itemOf(d.raw, collection, view, enabled)) };
      }
      const items = collectionRows(collection).reverse().filter(i => (i.title + '\n' + i.displayText).toLowerCase().includes(query.toLowerCase()))
        .sort((a,b) => Number(!!b.controls.displayPinned) - Number(!!a.controls.displayPinned));
      if (collection === 'entities') markSameTitles(items);
      return { items: items.slice(offset,offset + limit), total: items.length, hasMore: offset + limit < items.length, snapshotRevision: contract.snapshotRevision };
    }
    if (method === 'get') {
      const item = get(input.id);
      if (!['entities','relationships'].includes(item.collection)) return item;
      // Never merge homonyms by their title. Unattributed observations keep their own timeline.
      const related = item.subjectRefs?.length ? collectionRows(item.collection).filter(other =>
        other.subjectRefs?.some(ref => item.subjectRefs.includes(ref))) : [item];
      const timeline = related.filter(i => i.sources.length).sort((a,b) =>
        view.byRef.get(a.range?.from ?? a.sources[0].ref).position - view.byRef.get(b.range?.from ?? b.sources[0].ref).position);
      return { ...item, timeline: timeline.slice(-50), timelineTotal:timeline.length,
        ...(related.find(i => i.entryRole === 'profile') && { profile:related.find(i => i.entryRole === 'profile') }) };
    }
    if (method === 'resolveSource') {
      const data = view.byRef.get(input.ref);
      if (data) return { ...data.source, messageId: data.id, index: data.position, ...(data.turn ? { turnId: data.id } : { swipe_id: view.state.proofs.get(data.id)[0] }) };
      const range = journals(row, view).find(v => v.sources[0].ref === input.ref);
      if (range) return { ...range.sources[0], ...range.range };
      reject('MEMORY_SOURCE_CHANGED');
    }
    const common = ['bindingId','expectedRevision','requestId'];
    let result;
    if (method === 'configure') {
      const options = at(row) ? ['automatic'] : ['recall','preferences'];
      fields(input, [...common,...options]);
      const next = setting(row);
      for (const key of options) if (key in input) {
        if (typeof input[key] !== 'boolean' || key === 'automatic' && !row.summarize) reject();
        next[key] = input[key];
      }
      row.archive.storyMeta('settings', next);
      result = { ...describe(), scope: 'work' };
    } else if (method === 'summarize') {
      fields(input, [...common,'confirmModel']);
      if (input.confirmModel !== true) reject('MEMORY_CONFIRM_MODEL');
      result = { ...summarize(row, view) };
    } else if (method === 'mutate') {
      const { id, action, title, text, value, sourceRef } = input;
      if (!contract.memoryCapabilities.actions.includes(action) || ['openSource','search'].includes(action)) reject();
      const create = action === 'createNote', edit = action === 'editNote';
      if (!create && !get(id).controls.actions.includes(action)) reject();
      if (action === 'undoEdit') {
        fields(input, [...common,'action','id']);
        const previous = edits.get(id);
        // Undo can withdraw access but must never grant it to an older text.
        row.archive.update(id, { title: previous.title, text: previous.text,
          ...(!previous.recallPinned && { recallPinned: false }) });
        edits.delete(id); result = { item: get(id) };
      } else if (create || edit) {
        fields(input, [...common,'action','title','text','recallPinned',create ? 'sourceRef' : 'id']);
        if (!valid(title) || !valid(text) || input.recallPinned !== undefined && typeof input.recallPinned !== 'boolean') reject();
        const recallPinned = input.recallPinned ?? (edit && get(id).controls.recallPinned);
        if (recallPinned && (create || !get(id).controls.recallPinned) && (!enabled || edit && get(id).sources[0]?.state === 'changed')) reject();
        const source = view.byRef.get(sourceRef);
        if (sourceRef !== undefined && !source) reject('MEMORY_SOURCE_CHANGED');
        const patch = { title,text,recallPinned };
        const previous = edit && get(id);
        const saved = create ? row.archive.create({ ...patch, kind: 'player_note', ...(source && { noteSource: { ...source.source, id: source.id, revision: source.turn?.revision } }) }) : row.archive.update(id, patch);
        if (previous) {
          if (edits.size >= 64) edits.delete(edits.keys().next().value);
          edits.set(id, { title: previous.title, text: previous.displayText,
            recallPinned: previous.controls.recallPinned, after: proof([title,text]) });
        }
        result = { item: get(saved.id) };
      } else {
        fields(input, [...common,'action','id','value']);
        if (['pinDisplay','pinRecall'].includes(action) && typeof value !== 'boolean') reject();
        const patch = action === 'pinDisplay' ? { displayPinned: value } : action === 'pinRecall' ?
          { [get(id).collection === 'notes' ? 'recallPinned' : 'pinned']: value } : action === 'suppressRecall' ? { status: 'suppressed' } : action === 'restore' ? { status: 'normal' } : reject();
        row.archive.update(id, patch); result = { item: get(id) };
      }
      result.snapshotRevision = revision(row);
    } else reject();
    if (receipts.size >= 128) receipts.delete(receipts.keys().next().value);
    receipts.set(input.requestId, { signature: proof([method,input]), value: result });
    return result;
  }
  return { describe, execute };
}
