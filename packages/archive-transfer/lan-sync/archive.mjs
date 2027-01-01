import * as fs from 'node:fs';
import { isAbsolute, join, relative, sep, toNamespacedPath } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { isDeepStrictEqual as equal } from 'node:util';
import { exportSession, preflightSession, importSession, rollbackSnapshot } from '../index.mjs';
import { digest, guard, json, pathAt, unpack, withDb, write } from '../bundle.mjs';
import { offline } from '../transaction.mjs';
import { stAdapter } from '../sillytavern.mjs';
import { atAdapter } from '../agent-tavern.mjs';
import { lwPackageDbFilename } from '../../cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';
import { check, error, clean, limits } from './wire.mjs';

const st = 'sillytavern', at = 'agent-tavern', lw = 'cooperative-rp-runtime';
const keep = 'keep-both-branch', replace = 'replace-with-pre-snapshot';
const ledger = '.lan-sync-receipts.json';
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const privateField = /^(?:providers?(?:id|config|settings|url|baseurl|key|secret|token|apiKey|apiToken|credentials?)?|modelSlots?|modelConfig|baseUrl|endpoint|trustCardUi|grants?|authorGrants|permissions?|capabilities|scriptUpdater|device(?:local)?(?:Auth|Authorization|Grants?|Permissions?|Token)|auth|dataRoot|saveDirectory|filePath|localPath|hostPath|apiKey|apiToken|accessToken|credentials?)$/i;
const absolute = /(?:\b[a-z]:[\\/]|\\\\[^\\\s]+\\|file:\/\/|(?:^|[\s"'=:(：（])\/(?:[^\s/]+\/)+[^\s]*)/iu;

function checkField(name) {
  guard(name + ':');
  check(!privateField.test(name.replace(/[-_ ]/g, '')) && !absolute.test(name), 'TRANSFER_SECRET');
}

// The offline pack/unpack scanner is mandatory. LAN additionally rejects host
// paths and local authority, including nested JSON from SQLite and ST JSONL.
function portable(value, depth = 0) {
  check(depth <= 64, 'TRANSFER_SECRET');
  if (typeof value === 'string') {
    guard(value);
    check(!/\b(?:provider|baseUrl|trustCardUi|grants|permissions|capabilities)["'\\\s]*[:=]/i.test(value), 'TRANSFER_SECRET');
    if (/^(?:eyJ|ew|W3)[A-Za-z0-9+/]+=*$/.test(value)) portable(Buffer.from(value, 'base64').toString('utf8'), depth + 1);
    if (/^\s*[\[{]/.test(value)) {
      let nested;
      try { nested = JSON.parse(value); } catch { /* unstructured text below */ }
      // Only skip the encoded path test if decoding loses no fields (including duplicate keys).
      if (nested && JSON.stringify(nested) === value) return portable(nested, depth + 1);
      if (nested) portable(nested, depth + 1);
    }
    check(!absolute.test(value), 'TRANSFER_SECRET');
    if (/^data:[^,]+;base64,/.test(value)) {
      const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
      guard(bytes.toString('latin1'));
      portable(bytes.toString('utf8'), depth + 1);
    }
  } else if (value && typeof value === 'object') {
    check(!(value instanceof Uint8Array), 'TRANSFER_SECRET');
    for (const [name, child] of Object.entries(value)) {
      checkField(name);
      if (['key', 'id', 'name'].includes(name) && typeof child === 'string' && Object.hasOwn(value, 'value')) checkField(child);
      portable(child, depth + 1);
    }
  }
}
function checkActorBindings(encoded) {
  let bindings;
  try { bindings = JSON.parse(encoded); } catch { throw error('TRANSFER_SCHEMA'); }
  check(bindings && typeof bindings === 'object' && !Array.isArray(bindings) && JSON.stringify(bindings) === encoded, 'TRANSFER_SCHEMA');
  for (const [actor, entry] of Object.entries(bindings)) {
    checkField(actor);
    check(entry && Object.keys(entry).sort().join() === 'id,model,providerId', 'TRANSFER_SECRET');
    const { id, model, providerId } = entry;
    check([model, providerId].every(v => typeof v === 'string' && v.trim() && v.length <= 256 && !v.includes('://')) &&
      id === JSON.stringify([providerId, model]), 'TRANSFER_SECRET');
    portable(id);
  }
}
function identifier(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 256 && !/[\x00-\x1f/\\:]/.test(value));
  guard(value);
  return value;
}
function identity({ runtimeId, workId, sessionId }) {
  check([st, at, lw].includes(runtimeId));
  return { runtimeId, workId: identifier(workId), sessionId: identifier(sessionId) };
}
const keyOf = item => digest(JSON.stringify(identity(item)));
const count = n => Number.isSafeInteger(n) && n >= 0;
function summary(value) {
  if (value === null) return null;
  const { branchId, revision, turnCount, digest: sum, bytes } = value;
  check(hash(sum) && count(bytes) && bytes && count(revision) && count(turnCount));
  return { ...identity(value), branchId: identifier(branchId), revision, turnCount, digest: sum, bytes };
}
function inspect(root, dir, file, o, bytes) {
  const { info, parts } = unpack(root, file, dir, 'session');
  portable(info);
  check(info.workId === o.workId && info.sessionId === o.sessionId && (info.runtimeId ?? lw) === o.runtimeId, 'TRANSFER_WORK');
  const active = info.branches.findIndex(b => o.runtimeId === lw ? b.id === info.active : b.sessionId === o.sessionId);
  check(active >= 0 && !info.pending, info.pending ? 'TRANSFER_PENDING' : 'TRANSFER_WORK');
  // Branch IDs become object keys in the transmitted import receipt.
  for (const branch of info.branches) portable({ [identifier(o.runtimeId === lw ? branch.id : branch.branchId)]: null });
  let turnCount;
  for (const [name, part] of parts) {
    if (name.endsWith('.json')) {
      const value = json(part); portable(value);
      if (name === 'save.json') turnCount = value.nativeSave.records.slice(1).filter(r => r.is_user === true).length;
    } else withDb(part, db => {
      for (const { name: table } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").iterate()) {
        check(/^\w+$/.test(table), 'TRANSFER_SCHEMA');
        for (const row of db.prepare('SELECT * FROM "' + table + '"').iterate()) {
          if (o.runtimeId === lw && name === 'save.sqlite' && table === 'branches' && row.actor_models_json != null) {
            const { actor_models_json, ...branch } = row;
            checkActorBindings(actor_models_json);
            portable(branch);
          } else portable(row);
        }
      }
      if (name === 'at-' + active + '.sqlite') turnCount = db.prepare('SELECT count(*) n FROM turns').get().n;
      if (name === 'save.sqlite') turnCount = db.prepare('SELECT count(*) n FROM turns WHERE branch_id=?').get(info.active).n;
    });
  }
  return summary({ ...identity(o), branchId: info.active, revision: info.branches[active].revision,
    turnCount, digest: digest(bytes), bytes: bytes.length });
}

// Missing slot != missing work or malformed save: never turn a failed export into an empty target.
function exists(o) {
  return offline(o, (root, dir) => {
    if (o.runtimeId === lw) {
      const file = lwPackageDbFilename(root, o.workId, o.sessionId, o.openingId, o.openings ?? [{ id: o.openingId }]);
      return fs.existsSync(pathAt(root, relative(root, file).split(sep).join('/')));
    }
    const adapter = o.runtimeId === st ? stAdapter(root, o) : atAdapter(root, dir, o);
    return fs.existsSync(pathAt(root, adapter.name(o.sessionId))) ||
      Boolean(adapter.oldName && fs.existsSync(pathAt(root, adapter.oldName(o.sessionId))));
  });
}
function receipts(root) {
  const file = pathAt(root, ledger);
  return fs.existsSync(file) ? json(file) : {};
}
function record(root, key, base, received) {
  const entries = receipts(root);
  if (base || received) entries[key] = { base, received: received ?? entries[key]?.received ?? null };
  else delete entries[key];
  const tmp = pathAt(root, '.lan-receipt-' + randomUUID());
  write(tmp, entries);
  fs.renameSync(tmp, pathAt(root, ledger));
}
export function classify(a, b) {
  if (!a || !b) return 'work-missing';
  const left = a.save?.digest, right = b.save?.digest;
  if (left === right) return 'identical';
  if (!left || !right) return left ? 'push-clean' : 'pull-clean';
  if (!a.base || !b.base || a.base.local !== b.base.remote || a.base.remote !== b.base.local) return 'conflict';
  const here = left !== a.base.local, there = right !== a.base.remote;
  if (here && there) return 'conflict';
  return here ? 'push-clean' : there ? 'pull-clean' : 'identical';
}
export function plans(source, target) {
  function map(rows) {
    check(Array.isArray(rows) && rows.length <= 64, 'LAN_LIMIT');
    const result = new Map();
    for (const item of rows) {
      const key = keyOf(item), save = summary(item.save), base = item.base;
      check(!result.has(key) && (!save || keyOf(save) === key) &&
        (base === null || hash(base.local) && hash(base.remote)));
      result.set(key, { ...identity(item), save, base: base && { local: base.local, remote: base.remote } });
    }
    return result;
  }
  const a = map(source), b = map(target), entries = new Map();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(key), right = b.get(key);
    if (!left?.save && !right?.save) continue;
    entries.set(key, { key, status: classify(left, right), local: left?.save ?? null, remote: right?.save ?? null });
  }
  return entries;
}
export function choice(item, direction, strategy) {
  check(item && ['push', 'pull'].includes(direction), 'LAN_STALE');
  if (item.status === 'conflict') check([keep, replace].includes(strategy), 'LAN_CONFIRM');
  else check(item.status === direction + '-clean' && strategy === undefined, 'LAN_DIRECTION');
}

export async function storage(options) {
  const { maxBytes } = limits(options);
  let dataRoot, scratch;
  try {
    check(fs.lstatSync(options.dataRoot).isDirectory() && fs.lstatSync(options.scratch).isDirectory(), 'TRANSFER_PATH');
    dataRoot = fs.realpathSync(options.dataRoot); scratch = fs.realpathSync(options.scratch);
  } catch { throw error('TRANSFER_PATH'); }
  const rel = relative(dataRoot, scratch);
  check(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep), 'TRANSFER_PATH');
  try { await offline({ dataRoot, lease: options.lease }, () => {}); } catch (cause) { throw clean(cause); }
  check(Array.isArray(options.sessions) && options.sessions.length <= 64, 'LAN_LIMIT');
  const slots = new Map();
  for (const item of options.sessions) {
    const { workspaceId, openingId, packageRevision, openings, cardRevision, pack } = item;
    const key = keyOf(item);
    check(!slots.has(key));
    slots.set(key, { ...identity(item), lease: options.lease, dataRoot, workspaceId, openingId, packageRevision, openings, cardRevision, pack });
  }
  async function capture(key, expected) {
    const o = slots.get(key);
    check(o, 'TRANSFER_WORK');
    if (!await exists(o)) {
      check(!expected, 'LAN_STALE');
      return { save: null };
    }
    using temp = fs.mkdtempDisposableSync(toNamespacedPath(join(scratch, 'lan-out-')));
    const file = join(temp.path, 'session.rphx');
    await exportSession({ ...o, file });
    check(fs.statSync(file).size <= maxBytes, 'LAN_LIMIT');
    const payload = fs.readFileSync(file), save = inspect(dataRoot, temp.path, file, o, payload);
    check(expected === undefined || equal(save, expected), 'LAN_STALE');
    return { save, payload };
  }
  async function manifest() {
    const bases = receipts(dataRoot), rows = [];
    for (const [key, o] of slots) {
      const { save } = await capture(key);
      const base = bases[key]?.base;
      if (base) check(hash(base.local) && hash(base.remote), 'LAN_STORAGE');
      rows.push({ ...identity(o), save, base: base ? { local: base.local, remote: base.remote } : null });
    }
    portable(rows);
    return rows;
  }
  async function receive(item, direction, strategy, payload, alive, signal) {
    choice(item, direction, strategy);
    const { key, status } = item, o = slots.get(key);
    const [incoming, local] = direction === 'push' ? [item.local, item.remote] : [item.remote, item.local];
    check(o && payload.length === incoming.bytes && digest(payload) === incoming.digest, 'LAN_INTEGRITY');
    using temp = fs.mkdtempDisposableSync(toNamespacedPath(join(scratch, 'lan-in-')));
    const file = join(temp.path, 'session.rphx');
    fs.writeFileSync(file, payload, { flag: 'wx', mode: 0o600, flush: true });
    check(equal(inspect(dataRoot, temp.path, file, o, payload), incoming), 'LAN_INTEGRITY');
    const report = await preflightSession({ ...o, file });
    const selected = strategy ?? (local ? replace : undefined);
    check(report.conflict ? report.choices.includes(selected) : !selected, 'TRANSFER_CONFLICT');
    if (direction === 'push') {
      const preview = structuredClone({ status, local, remote: incoming, strategy: selected, choices: report.choices });
      alive();
      const approval = options.approve?.(preview, signal);
      const aborted = once(signal, 'abort').then(() => { throw error('LAN_DISCONNECTED'); });
      check(await Promise.race([approval, aborted]) === true, 'LAN_CONFIRM');
      alive();
    }
    await capture(key, local);
    alive();
    const result = await importSession({ ...o, file, strategy: selected, fault: options.fault });
    try {
      const after = (await capture(key)).save;
      const receipt = { status, bytes: payload.length, snapshotId: result.snapshotId,
        importedSessionId: result.importedSessionId ?? o.sessionId, branchMap: result.branchMap };
      portable(receipt);
      record(dataRoot, key, selected === keep ? null : { local: after.digest, remote: incoming.digest },
        { ...identity(o), ...receipt, receivedAt: Date.now() });
      return { ...receipt, after: after.digest };
    } catch { throw error('LAN_UNKNOWN'); }
  }
  function acknowledge(key, own, other) {
    check(hash(other) && slots.has(key), 'LAN_INTEGRITY');
    try { record(dataRoot, key, { local: own, remote: other }); } catch { throw error('LAN_UNKNOWN'); }
  }
  return { capture, manifest, receive, acknowledge };
}

// Local receipts and the peer's acknowledgement cross the same boundary as plans.
export function checkedReceipt(value) {
  const { status, bytes, snapshotId, importedSessionId, branchMap } = value;
  check(['push-clean', 'pull-clean', 'conflict'].includes(status) && count(bytes) && bytes > 0 &&
    (snapshotId === null || typeof snapshotId === 'string' && /^[a-f0-9-]{36}$/.test(snapshotId)) &&
    branchMap && typeof branchMap === 'object' && !Array.isArray(branchMap), 'LAN_INTEGRITY');
  for (const [source, target] of Object.entries(branchMap)) { identifier(source); identifier(target); }
  const receipt = { status, bytes, snapshotId, importedSessionId: identifier(importedSessionId), branchMap };
  portable(receipt);
  return receipt;
}

export async function listLanReceipts({ dataRoot, lease }) {
  try {
    return await offline({ dataRoot, lease }, root => Object.values(receipts(root)).flatMap(({ received }) => {
      if (!received) return [];
      check(count(received.receivedAt), 'LAN_STORAGE');
      return [{ ...identity(received), ...checkedReceipt(received), receivedAt: received.receivedAt }];
    }));
  }
  catch (cause) { throw clean(cause); }
}

export async function rollbackLanSnapshot({ dataRoot, snapshotId, confirm, lease }) {
  try {
    const root = fs.realpathSync(dataRoot);
    const entries = receipts(root);
    const key = Object.keys(entries).find(id => entries[id].received?.snapshotId === snapshotId);
    check(key && snapshotId, 'TRANSFER_SNAPSHOT');
    const result = await rollbackSnapshot({ dataRoot, snapshotId, confirm, lease });
    try { record(root, key, null); } catch { throw error('LAN_UNKNOWN'); }
    return result;
  } catch (cause) { throw clean(cause); }
}
