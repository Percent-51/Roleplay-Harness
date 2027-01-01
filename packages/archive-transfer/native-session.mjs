import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { json, pack, pathAt, requireThat, unpack, write } from './bundle.mjs';
import { nativeIndex, retireAgentReferences } from '../desktop-product/rph-0.2-native-save-layout.mjs';
import { offline, commit } from './transaction.mjs';
import { exportStageObjects, inspectStageObjects, stageSessionObjects } from './stage-objects.mjs';
import { stAdapter, stImportCopyPlan } from './sillytavern.mjs';
import { collectSessionDefinitions, stageSessionDefinitions } from './st-session-definitions.mjs';
import { atAdapter } from './agent-tavern.mjs';
import { readRelated, stageRelated, validateRelated } from './session-related.mjs';

const keep = 'keep-both-branch', replace = 'replace-with-pre-snapshot';
function adapter(root, dir, o) {
  for (const key of ['workId', 'workspaceId', 'sessionId']) requireThat(typeof o[key] === 'string' &&
    o[key].trim() && o[key].length <= 256, 'WORK');
  return o.runtimeId === 'sillytavern' ? stAdapter(root, o) : atAdapter(root, dir, o);
}
function summary(a, rows, o, workspaceId) {
  const branches = rows.map(a.describe);
  const active = branches.find(b => b.sessionId === o.sessionId)?.branchId;
  requireThat(active && new Set(branches.map(b => b.sessionId.toLowerCase().normalize('NFC'))).size === rows.length, 'TREE');
  return { runtimeId: o.runtimeId, workspaceId, workId: o.workId, sessionId: o.sessionId, active, branches };
}
const scopeMap = branches => new Map(branches.map(({ workspaceId, runtimeId, workId, sessionId, branchId }) =>
  [sessionId, { workspaceId, runtimeId, workId, sessionId, branchId }]));

function checkPendingDeletes(root, info, old = new Map()) {
  const path = pathAt(root, 'rph-0.2/session-management.json');
  if (!existsSync(path)) return;
  const { deletions = [] } = json(path);
  const sessions = new Set([...old.keys(), ...info.branches.map(b => b.sessionId)]);
  requireThat(Array.isArray(deletions) && deletions.every(({ target }) => target &&
    (target.runtimeId !== info.runtimeId || target.workId !== info.workId || !sessions.has(target.sessionId))), 'PENDING');
}

export function exportSession(o) {
  return offline(o, async (root, dir) => {
    const a = adapter(root, dir, o), loaded = a.load(), parts = new Map();
    requireThat(loaded.length, 'WORK');
    const { sessions: saves, manifest } = o.runtimeId === 'sillytavern'
      ? await collectSessionDefinitions(root, o.workId, loaded) : { sessions: loaded };
    const info = summary(a, saves, o, o.workspaceId);
    checkPendingDeletes(root, info);
    const { rows, attachments } = readRelated(root, a.folder, scopeMap(info.branches));
    for (const [index, save] of saves.entries()) {
      const part = a.part(index), file = join(dir, part);
      a.write(file, save); parts.set(part, file);
    }
    const extras = [['memory.json', rows], ['media.json', attachments]];
    if (manifest) extras.push(['st-definitions.json', manifest]);
    exportStageObjects(root, dir, info, parts);
    for (const [part, value] of extras) {
      const file = join(dir, part); write(file, value); parts.set(part, file);
    }
    if (a.packIdentities) info.atPacks = a.packIdentities(info.branches);
    return pack(root, o.file, { kind: 'session', ...info }, parts);
  });
}

async function inspect(root, dir, o) {
  const { info, parts } = unpack(root, o.file, dir, 'session');
  requireThat(info.runtimeId === o.runtimeId && info.workId === o.workId && info.sessionId === o.sessionId &&
    typeof info.workspaceId === 'string' && info.workspaceId.trim(), 'WORK');
  const a = adapter(root, dir, o);
  requireThat(Array.isArray(info.branches) && info.branches.length > 0 && info.branches.length + 2 <= parts.size &&
    parts.has('memory.json') && parts.has('media.json') && (a.oldName || info.branches.length === 1));
  const saves = info.branches.map((_, index) => {
    const file = parts.get(a.part(index)); requireThat(file); return a.decode(file, info.workspaceId);
  });
  a.validate?.(saves, info.workspaceId);
  const incoming = summary(a, saves, o, info.workspaceId);
  let declared = info.branches;
  if (info.atPacks !== undefined) {
    requireThat(a.packIdentities && equal(a.packIdentities(declared), info.atPacks), 'WORK');
    // Only the source fingerprint can change. Continue to compare all original
    // scopes, versions, parent edges and revisions against the decoded saves.
    declared = declared.map((branch, index) => ({ ...branch, fingerprint: incoming.branches[index].fingerprint }));
  }
  requireThat(equal(incoming.branches, declared) && incoming.active === info.active, 'WORK');
  const scopes = scopeMap(incoming.branches);
  const rows = json(parts.get('memory.json')), attachments = json(parts.get('media.json'));
  validateRelated(rows, attachments, scopes);
  const originals = a.load(), current = originals.length ? summary(a, originals, o, o.workspaceId) : null;
  const old = scopeMap(current?.branches ?? []);
  checkPendingDeletes(root, incoming, old);
  const stage = inspectStageObjects(root, info, parts, old, o.workspaceId);
  // AT restores a family. Progress and the shape of that family may differ,
  // but neither a file name alone nor a reused branch ID establishes identity.
  const rootOf = info => info.branches.find(b => b.parent === null).sessionId;
  const incomingByBranch = new Map(incoming.branches.map(b => [b.branchId, b.sessionId]));
  const foreign = a.headers && ((current && rootOf(current) !== rootOf(incoming)) ||
    a.headers.some(({ sessionId, branchId }) => {
      const match = scopes.get(sessionId), owner = incomingByBranch.get(branchId);
      if (!old.has(sessionId)) return Boolean(match || owner);
      return (match && match.branchId !== branchId) || (owner && owner !== sessionId);
    }));
  const conflict = Boolean(current || foreign || stage.keepOnly);
  const choices = !conflict ? [] : foreign || stage.keepOnly ? [keep] : [keep, replace];
  const updates = new Map();
  const restored = o.runtimeId === 'sillytavern'
    ? await stageSessionDefinitions(root, dir, o.workId, saves, parts.get('st-definitions.json'), updates) : saves;
  const stImportCopy = conflict && o.runtimeId === 'sillytavern' && stImportCopyPlan(restored[0]);
  const report = { ...incoming, ...stage.report, current, conflict, coexistence: a.strategy,
    choices: stImportCopy?.kind === 'requires-tree' ? choices.filter(key => key !== keep) : choices,
    ...(stImportCopy && { stImportCopy }), memoryRows: rows.length, mediaMessages: Object.keys(attachments).length };
  return { report, a, saves: restored, old, scopes, rows, attachments, stage, updates };
}
export function preflightSession(o) {
  return offline(o, async (root, dir) => (await inspect(root, dir, o)).report);
}
export function importSession(o) {
  return offline(o, async (root, dir) => {
    const { report, a, saves, old, scopes, rows, attachments, stage, updates } = await inspect(root, dir, o);
    requireThat(report.conflict ? report.choices.includes(o.strategy) : o.strategy === undefined, 'CONFLICT');
    const merge = o.strategy === keep, targets = new Map();
    for (const [id, scope] of scopes) {
      const sessionId = merge ? `import-${randomUUID()}` : id;
      const branchId = merge ? sessionId : scope.branchId;
      targets.set(id, { ...scope, workspaceId: o.workspaceId, sessionId, branchId });
    }
    const removed = merge ? new Map() : old;
    for (const id of removed.keys()) {
      for (const name of [a.name(id), a.oldName?.(id)]) if (name && existsSync(pathAt(root, name))) updates.set(name, null);
    }
    for (const [i, save] of saves.entries()) {
      const id = targets.get(report.branches[i].sessionId).sessionId, name = a.name(id);
      for (const file of [name, a.oldName?.(id)]) if (file) requireThat(updates.has(file) || !existsSync(pathAt(root, file)), 'CONFLICT');
      const file = join(dir, `install-${i}`);
      a.write(file, a.rebind(save, targets)); updates.set(name, file);
    }
    if (removed.size && a.folder.startsWith('native-restores/agent/')) {
      const retired = new Map([...removed].filter(([id]) => !targets.has(id)));
      if (retired.size) {
        const file = join(dir, 'registered-sessions');
        write(file, retireAgentReferences(json(pathAt(root, nativeIndex)), a.folder, retired));
        updates.set(nativeIndex, file);
      }
    }
    stageRelated(root, dir, a.folder, updates, removed, scopes, targets, rows, attachments);
    const selected = targets.get(o.sessionId);
    const emptyStageOwners = stageSessionObjects(root, dir, updates, removed, targets, stage.files);
    return { ...report, active: merge && report.current ? report.current.active : selected.branchId,
      importedSessionId: selected.sessionId, importedActive: selected.branchId,
      sessionMap: Object.fromEntries([...targets].map(([id, scope]) => [id, scope.sessionId])),
      branchMap: Object.fromEntries([...targets].map(([id, scope]) => [scopes.get(id).branchId, scope.branchId])),
      snapshotId: commit(root, dir, updates, o.fault, undefined, o.onPublication, { session: {
        runtimeId: o.runtimeId, workId: o.workId, emptyStageOwners,
        sessionIds: [...new Set([...removed.keys(), ...[...targets.values()].map(scope => scope.sessionId)])],
      } }) };
  });
}
