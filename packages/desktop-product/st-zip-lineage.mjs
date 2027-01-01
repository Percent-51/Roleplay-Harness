import { isDeepStrictEqual as equal } from 'node:util';
import { stTransferRequests, validateStChat } from '../compatibility/portable-st-native.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { stBranchHeader } from './st-history.mjs';

const shell = save => save.nativeSave.records[0].chat_metadata.rph_st_shell;
const revision = n => Number.isSafeInteger(n) && n >= 0;
function requireProof(ok) {
  if (!ok) throw hostError('BACKUP_STRUCTURE', 'ST 旧楼缺少一致的分叉来源');
}

// Only management forks use this receipt. Never discard a request or swipe receipt.
function managed(origin, parent) {
  return typeof parent === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(parent) &&
    origin?.sourceSessionId === parent && revision(origin.revision) &&
    typeof origin.messageId === 'string' && origin.messageId.length > 0 && Object.keys(origin).length === 3;
}

function evidence(save) {
  const { records } = validateStChat(save.nativeSave, save.scope);
  const meta = shell(save), ids = new Map(), messages = [];
  requireProof(revision(meta.revision));
  for (let i = 1; i < records.length; i++) {
    const row = records[i], id = row.extra?.world_runtime_message_id;
    requireProof(typeof id === 'string' && id.length && !ids.has(id));
    ids.set(id, i);
    messages.push({ id, role: row.extra.role ?? (row.is_user ? 'user' : row.is_system ? 'system' : 'assistant') });
  }
  return { records, meta, ids, messages };
}

function inheritedBoundary(save, proof) {
  const { records, meta, ids, messages } = proof, origin = meta.forkOrigin;
  requireProof(managed(origin, meta.parentSessionId) && origin.revision <= meta.revision);
  const cut = ids.get(origin.messageId);
  requireProof(cut && revision(records[cut].world_runtime_source_revision) && records[cut].world_runtime_source_revision <= origin.revision);
  const prefix = stBranchHeader({ ...meta, messages: messages.slice(0, cut) }, {}).rph_branch;
  const summary = stBranchHeader({ ...meta, messages }, { rph_branch: prefix }).rph_branch;
  requireProof(equal(records[0].rph_branch, summary));
  const ledger = stTransferRequests(save);
  requireProof(ledger && new Set([...ledger.inherited, ...ledger.completed]).size === ledger.inherited.length + ledger.completed.length);
  return { cut, inherited: new Set(ledger.inherited), completed: new Set(ledger.completed) };
}

// The inherited request and the native revisions are outside the checkpoint.
// They establish the age of the pair, not the missing ID's authority.
function proveRow(proof, at, point) {
  const { records, ids, meta, boundary } = proof, row = records[at], input = records[at - 1];
  const n = row.world_runtime_source_revision, request = input.extra?.submitRequestId;
  const previous = ids.get(point.forkOrigin.messageId);
  requireProof(at <= boundary.cut && previous < at - 1 && revision(records[previous].world_runtime_source_revision) &&
    records[previous].world_runtime_source_revision <= point.forkOrigin.revision &&
    revision(n) && point.forkOrigin.revision < n && n <= meta.forkOrigin.revision &&
    input.world_runtime_source_revision === n && input.is_user === true && row.is_user === false &&
    input.extra.world_runtime_message_id === 'user-' + n && row.extra.world_runtime_message_id === 'assistant-' + n &&
    proof.messages[at - 2].role === 'user' && proof.messages[at - 1].role === 'assistant' &&
    boundary.inherited.has(request) && !boundary.completed.has(request) && equal(row.extra.settlementCheckpoint, point));
}

export function stZipSessions(sessions) {
  const index = new Map(sessions.map(save => [save.scope.sessionId, save])), proofs = new Map();
  requireProof(index.size === sessions.length);
  function proofOf(save) {
    if (!proofs.has(save)) proofs.set(save, evidence(save));
    return proofs.get(save);
  }
  return sessions.map(save => {
    const { records } = save.nativeSave;
    if (!records.some(row => row.extra?.settlementCheckpoint?.forkOrigin || row.extra?.settlementCheckpoint?.parentSessionId !== undefined)) return save;
    const chain = new Set(), parents = new Set();
    let current = save;
    while (current) {
      requireProof(!chain.has(current));
      chain.add(current);
      const origin = shell(current).forkOrigin;
      if (!origin) return save; // Intact: the portable validator checks every mirror.
      parents.add(origin.sourceSessionId);
      current = index.get(origin.sourceSessionId);
    }
    let copy;
    for (let at = 1; at < records.length; at++) {
      const point = records[at].extra?.settlementCheckpoint;
      if (point?.parentSessionId === undefined) {
        // A normal playFork receipt can stand alone. A managed mirror cannot.
        requireProof(!point?.forkOrigin || point.forkOrigin.requestId !== undefined);
        continue;
      }
      if (parents.has(point.parentSessionId)) continue;
      requireProof(managed(point.forkOrigin, point.parentSessionId) && point.parentSessionId !== save.scope.sessionId);
      for (const member of chain) {
        const proof = proofOf(member);
        proof.boundary ??= inheritedBoundary(member, proof);
        requireProof(equal(proof.records[at], records[at]) && equal(proof.records[at - 1], records[at - 1]));
        proveRow(proof, at, point);
      }
      const earlier = index.get(point.parentSessionId);
      if (earlier) {
        const { ids, records: source, meta } = proofOf(earlier);
        const anchor = ids.get(point.forkOrigin.messageId);
        requireProof(anchor && meta.revision >= point.forkOrigin.revision && equal(source[anchor], records[anchor]));
      }
      copy ??= structuredClone(save);
      const mirror = copy.nativeSave.records[at].extra.settlementCheckpoint;
      delete mirror.parentSessionId;
      delete mirror.forkOrigin;
    }
    if (!copy) return save;
    copy.nativeSave.jsonl = copy.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
    return copy;
  });
}
