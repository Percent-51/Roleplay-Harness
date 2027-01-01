import * as nativeFs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ContractError } from '../../harness-v1/contracts.mjs';
import { digestJson, prepareCommit, readonlyJson } from '../../harness-v1/execution-coordinator.mjs';
import { readStore, storageReadMethod } from './storage-port.mjs';

const FORMAT = 'rph-storage-file@1';
const SCHEMA_VERSION = 3;
const checksumOf = (version, payload) => 'sha256:' + createHash('sha256')
  .update(JSON.stringify([version, payload]), 'utf8').digest('hex');

// 与原 SQLite 路径约束一致；此模块不 import node:sqlite。
function assertInstanceId(instanceId) {
  if (typeof instanceId !== 'string' || instanceId.trim() === '')
    throw new ContractError('instance_invalid', 'instance id must be a non-empty string');
  if (instanceId === '.' || instanceId === '..')
    throw new ContractError('instance_invalid', `instance id "${instanceId}" is reserved`);
  if (!/^[A-Za-z0-9._-]+$/.test(instanceId))
    throw new ContractError('instance_invalid', `instance id "${instanceId}" may only contain letters, digits, dot, underscore and hyphen`);
  return instanceId;
}

export function instanceStoragePathOf(dataRoot, instanceId) {
  return path.join(path.resolve(dataRoot), 'instances', assertInstanceId(instanceId), 'state', 'instance.storage.json');
}

function assertIdentity({ instanceId, packageId, packageDigest }) {
  assertInstanceId(instanceId);
  for (const [key, value] of Object.entries({ packageId, packageDigest })) {
    if (typeof value !== 'string' || value.trim() === '')
      throw new ContractError('instance_invalid', `${key} must be a non-empty string`);
  }
}

function metaOf(surface) { return Object.fromEntries(surface.tables.meta.map(row => [row.key, row.value])); }
const headOf = surface => surface.tables.commits.at(-1)?.version ?? 0;

function assertBinding(surface, identity) {
  const meta = metaOf(surface);
  if (meta.schema_version !== String(SCHEMA_VERSION))
    throw new ContractError('schema_version_unsupported', 'file save schema requires explicit migration',
      { storedVersion: meta.schema_version ?? null, supportedVersion: SCHEMA_VERSION, migrationRequired: true });
  if (meta.instance_id !== identity.instanceId || surface.instanceId !== identity.instanceId)
    throw new ContractError('instance_binding_mismatch', `this database belongs to instance "${meta.instance_id}", not "${identity.instanceId}"`);
  if (meta.package_id !== identity.packageId)
    throw new ContractError('instance_package_conflict', `instance "${identity.instanceId}" already belongs to package "${meta.package_id}", not "${identity.packageId}"`);
  if (meta.package_digest !== identity.packageDigest)
    throw new ContractError('package_digest_mismatch', `package hash for instance "${identity.instanceId}" does not match: db=${meta.package_digest} package=${identity.packageDigest}`);
  return meta;
}

function completedValue(row) {
  if (row === undefined) return undefined;
  const execution = JSON.parse(row.execution_json);
  return readonlyJson({
    requestId: row.request_id, version: row.version, text: row.text, input: row.input_text,
    inputDigest: row.input_digest, proposalDigest: row.proposal_digest,
    payloadDigest: row.payload_digest, executionDigest: row.execution_digest,
    requestFingerprint: execution?.fingerprint ?? null, writeMode: execution?.writeMode ?? null,
    proposal: JSON.parse(row.proposal_json), worldRecords: row.world_records_json === null ? [] : JSON.parse(row.world_records_json),
    receipt: JSON.parse(row.receipt_json), turn: JSON.parse(row.turn_json), hasTurn: row.has_turn === 1,
    committedAt: row.committed_at
  });
}

function turnsOf(rows) { return rows.filter(row => row.has_turn === 1).map(row => JSON.parse(row.turn_json)); }
function recordsOf(rows) {
  return rows.flatMap(row => {
    if (row.world_records_json === null) return [];
    const records = JSON.parse(row.world_records_json);
    return Array.isArray(records) ? records : [];
  });
}

/** 文件完整性边界；业务字段的序列化仍使用原 prepareCommit。 */
export function createFileStoragePort({ dataRoot, now = () => Date.now(), io = nativeFs, platform = process.platform } = {}) {
  if (typeof dataRoot !== 'string' || dataRoot.trim() === '')
    throw new ContractError('data_root_invalid', 'createFileStoragePort requires a non-empty dataRoot');
  const root = path.resolve(dataRoot);
  const contexts = new Map();
  const inTransaction = new Set();

  function load(file, identity) {
    let bytes;
    try { bytes = io.readFileSync(file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') throw new ContractError('instance_not_found', `no existing instance "${identity.instanceId}" at ${file}`);
      throw error;
    }
    // 原 SyntaxError 不丢失；checksum 不符的有效 JSON 也必须拒绝。
    const envelope = JSON.parse(bytes);
    if (envelope.format !== FORMAT)
      throw new ContractError('storage_format_unsupported', 'unsupported file storage envelope');
    if (!Number.isSafeInteger(envelope.version) || envelope.version < 0 || typeof envelope.payload !== 'string')
      throw new ContractError('storage_integrity_failed', 'invalid file storage envelope');
    if (envelope.checksum !== checksumOf(envelope.version, envelope.payload))
      throw new ContractError('storage_integrity_failed', 'file storage checksum does not match');
    const surface = JSON.parse(envelope.payload);
    if (surface.kind !== 'sqlite' || surface.schemaVersion !== SCHEMA_VERSION ||
        !surface.tables || !['meta', 'requests', 'commits', 'checkpoints'].every(key => Array.isArray(surface.tables[key])))
      throw new ContractError('schema_version_unsupported', 'unsupported save surface schema');
    if (headOf(surface) !== envelope.version)
      throw new ContractError('storage_integrity_failed', 'file storage head does not match envelope version');
    assertBinding(surface, identity);
    return surface;
  }

  function publish(file, surface) {
    const version = headOf(surface), payload = JSON.stringify(surface);
    const bytes = JSON.stringify({ format: FORMAT, version, checksum: checksumOf(version, payload), payload }) + '\n';
    const temporary = `${file}.${randomUUID()}.tmp`;
    let fd, primary, renamed = false;
    try {
      fd = io.openSync(temporary, 'wx', 0o600);
      io.writeFileSync(fd, bytes, 'utf8');
      io.fsyncSync(fd);
      const completedFd = fd; fd = undefined; io.closeSync(completedFd);
      io.renameSync(temporary, file); renamed = true;
      if (platform !== 'win32') {
        const directory = io.openSync(path.dirname(file), 'r');
        try { io.fsyncSync(directory); } finally { io.closeSync(directory); }
      }
    } catch (error) {
      primary = error;
      if (renamed) error.commitStatus = 'unknown';
      throw error;
    } finally {
      const cleanupErrors = [];
      if (fd !== undefined) { try { io.closeSync(fd); } catch (error) { cleanupErrors.push(error); } }
      // 只移除本次唯一临时文件；中断残留不会成为读来源。
      try { if (!renamed && io.existsSync(temporary)) io.unlinkSync(temporary); }
      catch (error) { cleanupErrors.push(error); }
      if (cleanupErrors.length) {
        if (primary) primary.cleanupErrors = cleanupErrors;
        else throw cleanupErrors[0];
      }
    }
  }

  function withTransaction(file, instanceId, operation) {
    if (inTransaction.has(instanceId))
      throw new ContractError('store_busy', 'commit() cannot be nested inside another transaction');
    const lock = file + '.write-lock';
    // 文件存在即互斥；不靠过期时间猜另一进程已死，不删除借入 owner 的锁。
    const fd = io.openSync(lock, 'wx', 0o600);
    inTransaction.add(instanceId);
    let primary;
    try { return operation(); }
    catch (error) { primary = error; throw error; }
    finally {
      inTransaction.delete(instanceId);
      const cleanupErrors = [];
      try { io.closeSync(fd); } catch (error) { cleanupErrors.push(error); }
      try { io.unlinkSync(lock); } catch (error) { cleanupErrors.push(error); }
      if (cleanupErrors.length) {
        if (primary) primary.cleanupErrors = [...(primary.cleanupErrors ?? []), ...cleanupErrors];
        else { cleanupErrors[0].commitStatus = 'unknown'; throw cleanupErrors[0]; }
      }
    }
  }

  function requireContext(instanceId) {
    const context = contexts.get(instanceId);
    if (context === undefined) throw new ContractError('instance_not_found', `no open instance "${instanceId}"`);
    return context;
  }
  function current(instanceId) {
    const context = requireContext(instanceId);
    return { context, surface: load(context.file, context.identity) };
  }
  function snapshotFrom(surface, file) {
    const meta = metaOf(surface), records = recordsOf(surface.tables.commits);
    return readonlyJson({
      instanceId: surface.instanceId, packageId: meta.package_id, packageDigest: meta.package_digest,
      hasWorldState: meta.state_mode !== 'none', version: headOf(surface), createdAt: Number(meta.created_at ?? 0),
      turns: turnsOf(surface.tables.commits), worldRecords: records, worldRecordsCount: records.length, dbPath: file
    });
  }

  function openInstance({ instanceId, packageId, packageDigest, stateMode = 'none' }) {
    const identity = { instanceId, packageId, packageDigest };
    assertIdentity(identity);
    const file = instanceStoragePathOf(root, instanceId);
    const existing = contexts.get(instanceId);
    if (existing !== undefined) return snapshotFrom(load(file, identity), file);
    if (!io.existsSync(file)) {
      io.mkdirSync(path.dirname(file), { recursive: true });
      withTransaction(file, instanceId, () => {
        if (io.existsSync(file)) { load(file, identity); return; }
        const meta = {
          schema_version: String(SCHEMA_VERSION), instance_id: instanceId, package_id: packageId,
          package_digest: packageDigest, state_mode: stateMode, created_at: String(now())
        };
        publish(file, { kind: 'sqlite', schemaVersion: SCHEMA_VERSION, instanceId, tables: {
          meta: Object.keys(meta).sort().map(key => ({ key, value: meta[key] })), requests: [], commits: [], checkpoints: []
        } });
      });
    }
    const surface = load(file, identity);
    contexts.set(instanceId, { identity, file });
    return snapshotFrom(surface, file);
  }

  function commit(request) {
    const prepared = prepareCommit(request);
    const { instanceId, requestId, input, turn, hasTurn, worldRecords, proposal, baseVersion,
      execution, payloadDigest, executionDigest } = prepared;
    const context = requireContext(instanceId);
    try {
      return withTransaction(context.file, instanceId, () => {
        const surface = load(context.file, context.identity);
        const done = surface.tables.commits.find(row => row.request_id === requestId);
        const pending = surface.tables.requests.find(row => row.request_id === requestId);
        const previous = done ?? pending;
        if (previous) {
          const mismatch = previous.payload_digest !== payloadDigest ? 'payload' :
            previous.execution_digest !== executionDigest ? 'execution' : null;
          if (mismatch !== null) throw new ContractError('request_id_conflict',
            `requestId "${requestId}" was already committed with a different payload (${mismatch})`, { requestId, field: mismatch });
          if (done) return JSON.parse(done.receipt_json);
        }
        const head = headOf(surface);
        if (baseVersion !== undefined && baseVersion !== head)
          throw new ContractError('version_conflict', `expected head version ${baseVersion}, found ${head}`, { expected: baseVersion, actual: head });
        const stateMode = metaOf(surface).state_mode;
        if (stateMode === 'none' && worldRecords.length > 0)
          throw new ContractError('state_mode_none', `this package declares state.mode="none" but the commit carries ${worldRecords.length} world record(s); the single write entry cannot create a ledger the package never declared`);
        const createdAt = now();
        const receipt = { instanceId, requestId, version: head + 1, deduplicated: false,
          worldRecordsWritten: worldRecords.length, committedAt: now() };
        const inputDigest = digestJson({ input }), proposalDigest = digestJson({ proposal });
        if (pending) { pending.state = 'completed'; pending.completed_at = receipt.committedAt; }
        else surface.tables.requests.push({
          request_id: requestId, input_digest: inputDigest, proposal_digest: proposalDigest,
          payload_digest: payloadDigest, execution_digest: executionDigest, state: 'completed',
          created_at: createdAt, completed_at: receipt.committedAt
        });
        surface.tables.requests.sort((a, b) => a.created_at - b.created_at || Buffer.compare(Buffer.from(a.request_id), Buffer.from(b.request_id)));
        surface.tables.commits.push({
          version: receipt.version, request_id: requestId, input_digest: inputDigest, proposal_digest: proposalDigest,
          input_text: input, proposal_json: JSON.stringify(proposal), payload_digest: payloadDigest,
          execution_digest: executionDigest, execution_json: JSON.stringify(execution), has_turn: hasTurn ? 1 : 0,
          turn_json: JSON.stringify(turn), text: typeof turn?.text === 'string' ? turn.text : '',
          receipt_json: JSON.stringify(receipt), world_records_json: stateMode === 'none' ? null : JSON.stringify(worldRecords),
          committed_at: receipt.committedAt
        });
        publish(context.file, surface);
        return receipt;
      });
    } catch (error) {
      if (error instanceof ContractError) throw error;
      const outcome = error.commitStatus === 'unknown' ? 'has unknown outcome' : 'rolled back';
      const failure = new ContractError('commit_failed', `commit for "${requestId}" ${outcome}: ${error?.message ?? error}`, { requestId });
      failure.cause = error;
      if (error.commitStatus === 'unknown') failure.commitStatus = 'unknown';
      throw failure;
    }
  }

  const readers = {
    snapshot(instanceId) { const { context, surface } = current(instanceId); return snapshotFrom(surface, context.file); },
    snapshotAt(instanceId, version) {
      const { surface } = current(instanceId);
      if (!Number.isSafeInteger(version) || version < 0)
        throw new ContractError('version_invalid', 'version must be a non-negative safe integer');
      const rows = surface.tables.commits.filter(row => row.version <= version);
      if (version > 0 && rows.at(-1)?.version !== version)
        throw new ContractError('version_not_found', `no committed version ${version} for instance "${instanceId}"`, { instanceId, version });
      const meta = metaOf(surface), records = recordsOf(rows);
      return readonlyJson({ instanceId, packageId: meta.package_id, packageDigest: meta.package_digest,
        hasWorldState: meta.state_mode !== 'none', version, turns: turnsOf(rows), worldRecords: records, worldRecordsCount: records.length });
    },
    readConversation(instanceId) { return readonlyJson(turnsOf(current(instanceId).surface.tables.commits)); },
    readRecords(instanceId) { return readonlyJson(recordsOf(current(instanceId).surface.tables.commits)); },
    findCompleted(instanceId, requestId) {
      const { surface } = current(instanceId);
      if (typeof requestId !== 'string' || requestId === '') return undefined;
      return completedValue(surface.tables.commits.find(row => row.request_id === requestId));
    },
    findLatestCompleted(instanceId) {
      return completedValue(current(instanceId).surface.tables.commits.findLast(row => row.has_turn === 1));
    },
    readRecordHead(instanceId, kind) {
      const { surface } = current(instanceId);
      if (typeof kind !== 'string' || kind.trim() === '')
        throw new ContractError('record_kind_invalid', 'record kind must be a non-empty string');
      return readonlyJson({ version: headOf(surface), record: recordsOf(surface.tables.commits).findLast(row => row?.kind === kind) ?? null });
    },
    readSaveSurface(instanceId) { return readonlyJson(current(instanceId).surface); }
  };
  return Object.freeze({
    open: openInstance,
    read: (instanceId, query) => readStore(readers, instanceId, query),
    write: commit,
    list: () => [...contexts.keys()],
    close(instanceId) { if (instanceId === undefined) contexts.clear(); else contexts.delete(instanceId); },
    coldRead(binding, query = { kind: 'saveSurface' }) {
      assertIdentity(binding);
      const method = storageReadMethod(query, true);
      const surface = load(instanceStoragePathOf(root, binding.instanceId), binding);
      if (method === 'readSaveSurface') return readonlyJson(surface);
      if (method === 'readRecords') return readonlyJson(recordsOf(surface.tables.commits));
      return completedValue(surface.tables.commits.findLast(row => row.has_turn === 1));
    }
  });
}
