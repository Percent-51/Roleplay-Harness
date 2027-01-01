import * as nativeFs from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const CHECKPOINT_CONTRACT = 'rph-partition-checkpoint/v1';
const EXIT_CONTRACT = 'rph-normal-product-exit/v1';
const scopeKeys = ['instanceId', 'runtimeId', 'workId', 'sessionId'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (code, message) => Object.assign(new Error(message), { code });
const coverage = Object.freeze({ completePartitionFiles: true, indexedDB: false, localStorage: false, sessionStorage: false });
const equal = (a, b) => isDeepStrictEqual(a, b);
const clone = value => JSON.parse(JSON.stringify(value));
function requireId(value) { if (typeof value !== 'string' || !uuidPattern.test(value)) throw fail('CHECKPOINT_ID_INVALID', 'opaque UUID required'); return value; }
function scope(value) {
  if (!value || Object.keys(value).length !== 4 || scopeKeys.some(k => typeof value[k] !== 'string' || !value[k])) throw fail('CHECKPOINT_SCOPE_INVALID', 'complete four-key scope required');
  return Object.fromEntries(scopeKeys.map(k => [k, value[k]]));
}
function revision(value) {
  if (!(typeof value === 'string' && value.length || Number.isSafeInteger(value) && value >= 0)) throw fail('CHECKPOINT_REVISION_INVALID', 'committed opaque native revision required');
  return value;
}
function processIdentity(value) {
  if (!value || !Number.isSafeInteger(value.pid) || value.pid <= 0 || typeof value.creationTime !== 'string' || !value.creationTime || !isAbsolute(value.executable ?? '')) throw fail('CHECKPOINT_GENERATION_INVALID', 'PID, exact creationTime and executable required');
  return { pid: value.pid, creationTime: value.creationTime, executable: resolve(value.executable) };
}
function generation(value) {
  if (!value || typeof value.productId !== 'string' || !value.productId || !Array.isArray(value.children)) throw fail('CHECKPOINT_GENERATION_INVALID', 'complete product creation generation required');
  const result = { productId: value.productId, main: processIdentity(value.main), children: value.children.map(processIdentity) };
  if (new Set([result.main.pid, ...result.children.map(p => p.pid)]).size !== result.children.length + 1) throw fail('CHECKPOINT_GENERATION_INVALID', 'duplicate product PID');
  return result;
}
function association(value) {
  const stableOrigins = value?.stableOrigins;
  if (!Array.isArray(stableOrigins) || !stableOrigins.length || stableOrigins.some(item => {
    try { const u = new URL(item); return typeof item !== 'string' || !['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.origin !== item; } catch { return true; }
  })) throw fail('CHECKPOINT_ORIGIN_INVALID', 'approved canonical stable origins required');
  if (value.browserCheckpointRevision !== 1 || typeof value.electronVersion !== 'string' || !value.electronVersion || typeof value.storageFormat !== 'string' || !value.storageFormat) throw fail('CHECKPOINT_FORMAT_INVALID', 'checkpoint revision, Electron version and storage format required');
  return { scope: scope(value.scope), nativeRevision: revision(value.nativeRevision), browserCheckpointRevision: 1,
    electronVersion: value.electronVersion, storageFormat: value.storageFormat, stableOrigins: [...new Set(stableOrigins)].sort() };
}
function exactRequest(value, keys) {
  if (!value || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) throw fail('CHECKPOINT_REQUEST_INVALID', 'only documented public request fields accepted');
}
function inside(root, path) { const r = relative(root, path); return r !== '' && r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r); }
function samePath(a, b) { return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }
async function exists(fs, path) { try { await fs.lstat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
async function realDirectory(fs, path) {
  if (!isAbsolute(path ?? '')) throw fail('CHECKPOINT_PATH_INVALID', 'trusted absolute directory required');
  const p = resolve(path), stat = await fs.lstat(p);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(p), p)) throw fail('CHECKPOINT_PATH_INVALID', 'directory must not traverse links');
  return p;
}
async function storageLocation(fs, intent, journalRoot, source) {
  const root = await realDirectory(fs, intent.storageRoot);
  if (!isAbsolute(intent.storagePath ?? '')) throw fail('CHECKPOINT_PATH_INVALID', 'main-owned getStoragePath required');
  const path = resolve(intent.storagePath);
  if (!inside(root, path) || inside(path, journalRoot) || inside(journalRoot, path) || samePath(path, journalRoot)) throw fail('CHECKPOINT_PATH_INVALID', 'partition must stay inside storageRoot and outside private journal');
  if (typeof intent.partition !== 'string' || !intent.partition.startsWith('persist:') || intent.partition.length <= 8) throw fail('CHECKPOINT_PARTITION_INVALID', 'main-owned persistent partition required');
  if (source) await realDirectory(fs, path);
  else { await realDirectory(fs, resolve(path, '..')); if (await exists(fs, path)) throw fail('CHECKPOINT_TARGET_EXISTS', 'restore requires a new nonexistent partition'); }
  return { storageRoot: root, storagePath: path, partition: intent.partition };
}
function note(error, phase, secondary) {
  // 不要求外部Error可扩展；最终始终throw同一主Error。
  try { (error.checkpointDiagnostics ??= []).push({ phase, error: secondary }); } catch {}
}
function errorRecord(error) { return { name: error?.name ?? 'Error', code: error?.code ?? null, message: error?.message ?? String(error) }; }
async function writeFileFlushed(fs, path, body) {
  let handle, primary;
  try { handle = await fs.open(path, 'wx', 0o600); await handle.writeFile(body); await handle.sync(); }
  catch (error) { primary = error; }
  if (handle) { try { await handle.close(); } catch (error) { if (primary) note(primary, 'file-close', error); else primary = error; } }
  if (primary) throw primary;
}
async function writeJson(fs, path, value) { await writeFileFlushed(fs, path, JSON.stringify(value, null, 2) + '\n'); }
async function readJson(fs, path) { return JSON.parse(await fs.readFile(path, 'utf8')); }
async function quarantine(fs, path, error, phase) {
  try { if (await exists(fs, path)) await fs.rename(path, path + '.failed-' + randomUUID()); }
  catch (secondary) { note(error, phase, secondary); }
}
async function publishJson(fs, path, value) {
  const temporary = path + '.pending-' + randomUUID();
  if (await exists(fs, path)) throw fail('CHECKPOINT_RECORD_EXISTS', 'immutable record already exists');
  try { await writeJson(fs, temporary, value); await fs.rename(temporary, path); }
  catch (error) {
    // 包括完整落盘后close/rename拒绝；不可留下虚假的可激活completed。
    await quarantine(fs, path, error, 'publish-final');
    await quarantine(fs, temporary, error, 'publish-pending');
    throw error;
  }
}
async function privateRoot(fs, journalRoot) {
  const root = await realDirectory(fs, journalRoot);
  for (const name of ['operations', 'snapshots']) {
    const p = join(root, name); try { await fs.mkdir(p, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    await realDirectory(fs, p);
  }
  return root;
}
function operationPath(root, id) { return join(root, 'operations', requireId(id)); }
async function acceptedOperation(fs, root, id) {
  const dir = await realDirectory(fs, operationPath(root, id));
  const accepted = await readJson(fs, join(dir, 'accepted.json'));
  if (accepted.contract !== CHECKPOINT_CONTRACT || accepted.operationId !== id || !['checkpoint', 'restore'].includes(accepted.kind)) throw fail('CHECKPOINT_RECORD_INVALID', 'accepted private record does not match operation');
  if (!equal(association(accepted.association), accepted.association) || !equal(generation(accepted.generation), accepted.generation)) throw fail('CHECKPOINT_RECORD_INVALID', 'private intent identity is malformed');
  if (await exists(fs, join(dir, 'acceptance-failed.json'))) throw fail('CHECKPOINT_ACCEPTANCE_FAILED', 'failed acceptance cannot authorize an offline operation');
  if (!await exists(fs, join(dir, 'acceptance-confirmed.json'))) throw fail('CHECKPOINT_ACCEPTANCE_UNKNOWN', 'accepted body without completed admission is not an executable intent');
  const confirmation = await readJson(fs, join(dir, 'acceptance-confirmed.json'));
  if (confirmation.contract !== CHECKPOINT_CONTRACT || confirmation.status !== 'accepted' || !equal(confirmation.accepted, accepted)) throw fail('CHECKPOINT_RECORD_INVALID', 'admission confirmation does not match private intent');
  return { dir, accepted };
}
async function checkpointRecord(fs, root, checkpointId, readTrustedExecutionOutcome) {
  const container = await realDirectory(fs, join(root, 'snapshots', requireId(checkpointId)));
  const link = await readJson(fs, join(container, 'operation.json'));
  if (link.contract !== CHECKPOINT_CONTRACT || link.checkpointId !== checkpointId) throw fail('CHECKPOINT_RECORD_INVALID', 'checkpoint reference does not match private operation');
  const receipt = await completedRecord(fs, root, requireId(link.operationId), readTrustedExecutionOutcome);
  if (receipt.accepted.kind !== 'checkpoint' || receipt.checkpointId !== checkpointId) throw fail('CHECKPOINT_RECORD_INVALID', 'checkpoint has no matching completed operation');
  return receipt;
}
async function completedRecord(fs, root, id, readTrustedExecutionOutcome) {
  const { dir, accepted } = await acceptedOperation(fs, root, id);
  if (await exists(fs, join(dir, 'failed.json'))) throw fail('CHECKPOINT_OPERATION_FAILED', 'failed operation cannot supply a checkpoint');
  if (!await exists(fs, join(dir, 'execution-confirmed.json'))) throw fail('CHECKPOINT_EXECUTION_UNKNOWN', 'copy receipt without settled execution cannot supply a checkpoint');
  const receipt = await readJson(fs, join(dir, 'completed.json'));
  const execution = await readJson(fs, join(dir, 'execution.json'));
  const confirmation = await readJson(fs, join(dir, 'execution-confirmed.json'));
  if (execution.contract !== CHECKPOINT_CONTRACT || execution.operationId !== id || execution.status !== 'in-progress'
    || confirmation.contract !== CHECKPOINT_CONTRACT || confirmation.status !== 'completed' || !equal(confirmation.receipt, receipt)) throw fail('CHECKPOINT_RECORD_INVALID', 'execution confirmation does not match full copy receipt');
  if (receipt.contract !== CHECKPOINT_CONTRACT || receipt.status !== 'completed' || !equal(receipt.accepted, accepted)
    || !equal(receipt.coverage, coverage) || !Array.isArray(receipt.inventory)) throw fail('CHECKPOINT_RECORD_INVALID', 'completion receipt does not match accepted intent');
  assertNormalExit(accepted, receipt.normalExitProof);
  if (accepted.kind === 'checkpoint') {
    requireId(receipt.checkpointId);
    if (receipt.checkpointId === id || receipt.resultPath !== join(root, 'snapshots', receipt.checkpointId, 'partition')) throw fail('CHECKPOINT_RECORD_INVALID', 'checkpoint location is not journal-owned');
  } else if (receipt.checkpointId !== accepted.checkpointId || receipt.resultPath !== accepted.location.storagePath) throw fail('CHECKPOINT_RECORD_INVALID', 'restored location does not match private target');
  const outcome = await trustedExecutionOutcome(readTrustedExecutionOutcome, accepted);
  if (outcome?.status === 'failed') throw fail('CHECKPOINT_OPERATION_FAILED', 'trusted ops observed execution failure');
  if (outcome?.status !== 'completed') throw fail('CHECKPOINT_EXECUTION_UNKNOWN', 'trusted ops has not confirmed fulfilled execution');
  if (!equal(outcome.receipt, receipt)) throw fail('CHECKPOINT_RECORD_INVALID', 'trusted ops result differs from candidate copy receipt');
  return receipt;
}
async function trustedExecutionOutcome(reader, accepted) {
  const result = await reader(Object.freeze({ operationId: accepted.operationId, accepted: clone(accepted) }));
  if (result === undefined || result === null) return undefined;
  if (!result || !['completed', 'failed', 'unknown'].includes(result.status)
    || result.status === 'completed' && (Object.keys(result).length !== 2 || !Object.hasOwn(result, 'receipt'))) {
    throw fail('CHECKPOINT_RECORD_INVALID', 'trusted ops outcome must be completed with exact receipt, failed or unknown');
  }
  return result;
}
function publicOperation(accepted, receipt, failed) {
  return Object.freeze({ operationId: accepted.operationId, kind: accepted.kind, scope: clone(accepted.association.scope),
    nativeRevision: accepted.association.nativeRevision, status: receipt ? 'completed' : failed ? 'failed' : 'pending',
    ...(receipt ? { checkpointId: receipt.checkpointId, coverage: clone(receipt.coverage), activationReady: accepted.kind === 'restore' } : {}),
    ...(failed ? { error: failed.error } : {}) });
}

/** 必须由已有main权限消费者拥有；不直接暴露给renderer或HTTP。 */
export async function createPartitionCheckpointController({ journalRoot, resolveCheckpointIntent, resolveRestoreIntent, authorizeRead, readTrustedExecutionOutcome, fileSystem = nativeFs, uuid = randomUUID }) {
  const fs = fileSystem, root = await privateRoot(fs, journalRoot);
  if ([resolveCheckpointIntent, resolveRestoreIntent, authorizeRead, readTrustedExecutionOutcome].some(f => typeof f !== 'function')) throw new TypeError('existing main authority resolvers required');
  async function accept(kind, intent, extra = {}) {
    if (typeof intent.assertCurrent !== 'function') throw new TypeError('main current owner/native revision admission witness required');
    const assertAdmission = () => { if (intent.assertCurrent() !== true) throw fail('CHECKPOINT_ADMISSION_RETIRED', 'main owner/scope/revision changed before durable acceptance'); };
    assertAdmission();
    const operationId = requireId(uuid()), dir = operationPath(root, operationId);
    const a = association(intent), g = generation(intent.generation), location = await storageLocation(fs, intent, root, kind === 'checkpoint');
    const accepted = { contract: CHECKPOINT_CONTRACT, operationId, kind, association: a, generation: g, location, ...extra };
    assertAdmission(); await fs.mkdir(dir, { mode: 0o700 });
    try {
      assertAdmission(); await publishJson(fs, join(dir, 'accepted.json'), accepted); assertAdmission();
      await publishJson(fs, join(dir, 'acceptance-confirmed.json'), { contract: CHECKPOINT_CONTRACT, status: 'accepted', accepted });
    }
    catch (error) { await quarantine(fs, join(dir, 'accepted.json'), error, 'acceptance-retired'); try { await writeJson(fs, join(dir, 'acceptance-failed.json'), { error: errorRecord(error) }); } catch (secondary) { note(error, 'acceptance-diagnostic', secondary); } throw error; }
    return Object.freeze({ operationId, status: 'pending' });
  }
  return Object.freeze({
    async requestCheckpoint(owner, request) {
      exactRequest(request, ['grantId', 'leaseId', 'expectedNativeRevision']);
      if (['grantId', 'leaseId'].some(k => typeof request[k] !== 'string' || !request[k])) throw fail('CHECKPOINT_REQUEST_INVALID', 'opaque current grant/lease required');
      const intent = await resolveCheckpointIntent(owner, clone(request));
      if (!equal(intent.nativeRevision, request.expectedNativeRevision)) throw fail('CHECKPOINT_REVISION_MISMATCH', 'native revision changed before acceptance');
      return accept('checkpoint', intent);
    },
    async requestRestore(owner, request) {
      exactRequest(request, ['checkpointId', 'targetScope', 'expectedTargetRevision']);
      const checkpoint = await checkpointRecord(fs, root, requireId(request.checkpointId), readTrustedExecutionOutcome);
      if (checkpoint.accepted.kind !== 'checkpoint') throw fail('CHECKPOINT_SOURCE_INVALID', 'restore source must be an original completed checkpoint');
      const intent = await resolveRestoreIntent(owner, clone(request), clone(checkpoint.accepted.association));
      const target = association(intent), original = checkpoint.accepted.association;
      if (!equal(target.scope, scope(request.targetScope)) || !equal(target.nativeRevision, request.expectedTargetRevision)
        || !equal(intent.sourceNativeRevision, original.nativeRevision)
        || scopeKeys.slice(0, 3).some(k => target.scope[k] !== original.scope[k])
        || !equal(target.stableOrigins, original.stableOrigins) || target.electronVersion !== original.electronVersion
        || target.storageFormat !== original.storageFormat || target.browserCheckpointRevision !== original.browserCheckpointRevision) throw fail('CHECKPOINT_ASSOCIATION_MISMATCH', 'scope, native revision, origin or storage format association mismatch');
      if (intent.partition === checkpoint.accepted.location.partition || samePath(resolve(intent.storagePath), checkpoint.accepted.location.storagePath)) throw fail('CHECKPOINT_TARGET_EXISTS', 'restore must use a distinct new partition');
      return accept('restore', intent, { checkpointId: request.checkpointId, sourceAssociation: clone(original) });
    },
    async readCheckpointOperation(owner, request) {
      exactRequest(request, ['operationId']); const { accepted, dir } = await acceptedOperation(fs, root, requireId(request.operationId));
      if (await authorizeRead(owner, clone(accepted)) !== true) throw fail('CHECKPOINT_READ_REJECTED', 'existing owner/scope read authority required');
      if (await exists(fs, join(dir, 'failed.json'))) {
        const failed = await readJson(fs, join(dir, 'failed.json'));
        if (failed.contract !== CHECKPOINT_CONTRACT || failed.operationId !== request.operationId || failed.status !== 'failed') throw fail('CHECKPOINT_RECORD_INVALID', 'failure record does not match accepted operation');
        return publicOperation(accepted, undefined, failed);
      }
      const outcome = await trustedExecutionOutcome(readTrustedExecutionOutcome, accepted);
      if (outcome?.status === 'failed') return publicOperation(accepted, undefined, { error: errorRecord(outcome.error ?? fail('CHECKPOINT_OPERATION_FAILED', 'trusted ops observed execution failure')) });
      if (outcome?.status === 'completed') return publicOperation(accepted, await completedRecord(fs, root, request.operationId, async () => outcome));
      if (await exists(fs, join(dir, 'execution.json')) || await exists(fs, join(dir, 'completed.json'))) {
        return Object.freeze({ ...publicOperation(accepted), status: 'unknown' });
      }
      return publicOperation(accepted);
    },
  });
}

function assertNormalExit(accepted, proof) {
  const required = ['normalStopProven', 'ownedProcessesExited', 'admissionClosed', 'drained', 'sourcesRetired', 'guestsDestroyed'];
  if (!proof || proof.contract !== EXIT_CONTRACT || proof.forcedStop !== false || required.some(k => proof[k] !== true)
    || !equal(proof.generation, accepted.generation) || !equal(proof.scope, accepted.association.scope)
    || !equal(proof.nativeRevision, accepted.association.nativeRevision)) throw fail('CHECKPOINT_NORMAL_EXIT_REQUIRED', 'same-generation full normal product exit proof required');
}
async function inventory(fs, root) {
  await realDirectory(fs, root); const rows = [];
  async function visit(dir, prefix) {
    const names = (await fs.readdir(dir)).sort();
    for (const name of names) {
      const path = join(dir, name), rel = prefix ? prefix + '/' + name : name, stat = await fs.lstat(path);
      if (stat.isSymbolicLink()) throw fail('CHECKPOINT_LINK_REJECTED', 'partition links cannot be copied');
      if (stat.isDirectory()) { rows.push({ path: rel, type: 'directory' }); await visit(path, rel); }
      else if (stat.isFile()) rows.push({ path: rel, type: 'file', bytes: stat.size });
      else throw fail('CHECKPOINT_FILE_REJECTED', 'partition contains unsupported filesystem object');
    }
  }
  await visit(root, ''); return rows;
}
async function compareFile(fs, source, target, expectedBytes) {
  const left = await fs.open(source, 'r'); let right, primary;
  try {
    right = await fs.open(target, 'r'); const a = Buffer.alloc(65536), b = Buffer.alloc(65536); let position = 0;
    while (position < expectedBytes) {
      const size = Math.min(a.length, expectedBytes - position);
      const ar = await left.read(a, 0, size, position), br = await right.read(b, 0, size, position);
      if (ar.bytesRead !== size || br.bytesRead !== size || !a.subarray(0, size).equals(b.subarray(0, size))) throw fail('CHECKPOINT_COPY_MISMATCH', 'partition bytes do not match');
      position += size;
    }
    if ((await left.stat()).size !== expectedBytes || (await right.stat()).size !== expectedBytes) throw fail('CHECKPOINT_COPY_MISMATCH', 'partition size changed during copy');
  } catch (error) { primary = error; }
  for (const handle of [right, left]) if (handle) { try { await handle.close(); } catch (e) { if (primary) note(primary, 'compare-close', e); else primary = e; } }
  if (primary) throw primary;
}
async function verifyTree(fs, source, target, expected, assertOffline) {
  assertOffline();
  if (!equal(await inventory(fs, source), expected) || !equal(await inventory(fs, target), expected)) throw fail('CHECKPOINT_COPY_MISMATCH', 'complete tree inventory changed');
  for (const row of expected) if (row.type === 'file') { assertOffline(); await compareFile(fs, join(source, row.path), join(target, row.path), row.bytes); }
  assertOffline();
}
async function copyTree(fs, source, target, rows, assertOffline) {
  for (const row of rows) {
    assertOffline(); const from = join(source, row.path), to = join(target, row.path);
    if (row.type === 'directory') { await fs.mkdir(to, { mode: 0o700 }); continue; }
    const input = await fs.open(from, 'r'); let output, primary;
    try {
      output = await fs.open(to, 'wx', 0o600); const buffer = Buffer.alloc(65536); let position = 0;
      for (;;) {
        assertOffline(); const { bytesRead } = await input.read(buffer, 0, buffer.length, position); if (!bytesRead) break;
        let offset = 0;
        while (offset < bytesRead) {
          const result = await output.write(buffer, offset, bytesRead - offset, position + offset);
          if (!result.bytesWritten) throw fail('CHECKPOINT_WRITE_STALLED', 'partition write made no progress');
          offset += result.bytesWritten;
        }
        position += bytesRead;
      }
      if (position !== row.bytes) throw fail('CHECKPOINT_COPY_MISMATCH', 'source size changed');
      await output.sync();
    } catch (e) { primary = e; }
    for (const handle of [output, input]) if (handle) { try { await handle.close(); } catch (e) { if (primary) note(primary, 'copy-close', e); else primary = e; } }
    if (primary) throw primary;
  }
}

/** 运维依赖提供正常退场与整个复制期间的独占offline资格，不造新进程管理器。 */
export async function createOfflinePartitionExecutor({ journalRoot, withOfflineProduct, readTrustedExecutionOutcome, fileSystem = nativeFs }) {
  if (typeof withOfflineProduct !== 'function' || typeof readTrustedExecutionOutcome !== 'function') throw new TypeError('existing normal-stop/offline lifetime consumer required');
  const fs = fileSystem, root = await privateRoot(fs, journalRoot);
  return Object.freeze({ async execute(operationId) {
    const { dir, accepted } = await acceptedOperation(fs, root, requireId(operationId));
    const claim = join(dir, 'execution.json');
    if (await exists(fs, claim)) throw fail('CHECKPOINT_ALREADY_ATTEMPTED', 'explicit accepted operation is single-attempt; preserve its failure/partial');
    // 独占claim在进入依赖前完成；本次拒绝也记为终态，不自动重试。
    await writeJson(fs, claim, { contract: CHECKPOINT_CONTRACT, operationId, status: 'in-progress' });
    let partialPath, resultPath, publication;
    try {
      const receipt = await withOfflineProduct(clone(accepted), async offline => {
        assertNormalExit(accepted, offline?.proof);
        if (typeof offline?.assertStillOffline !== 'function' || accepted.kind === 'restore' && typeof offline.assertTargetNeverOpened !== 'function') throw fail('CHECKPOINT_OFFLINE_REQUIRED', 'continuous offline and unopened-target guard required');
        const assertOffline = () => { if (offline.assertStillOffline() !== true) throw fail('CHECKPOINT_OFFLINE_LOST', 'offline exclusive lifetime lost'); };
        assertOffline();
        await storageLocation(fs, accepted.location, root, accepted.kind === 'checkpoint');
        let source, rows;
        if (accepted.kind === 'checkpoint') { source = accepted.location.storagePath; rows = await inventory(fs, source); }
        else {
          const checkpoint = await checkpointRecord(fs, root, accepted.checkpointId, readTrustedExecutionOutcome);
          if (!equal(accepted.sourceAssociation, checkpoint.accepted.association)) throw fail('CHECKPOINT_ASSOCIATION_MISMATCH', 'restore checkpoint association changed');
          source = checkpoint.resultPath; rows = checkpoint.inventory;
          if (!equal(await inventory(fs, source), rows)) throw fail('CHECKPOINT_COPY_MISMATCH', 'stored checkpoint inventory changed');
          if (offline.assertTargetNeverOpened(accepted.location.storagePath) !== true) throw fail('CHECKPOINT_TARGET_OPENED', 'restore target was already opened by Electron');
        }
        partialPath = join(dir, 'partition.partial'); await fs.mkdir(partialPath, { mode: 0o700 });
        await copyTree(fs, source, partialPath, rows, assertOffline);
        await verifyTree(fs, source, partialPath, rows, assertOffline);
        const checkpointId = accepted.kind === 'checkpoint' ? randomUUID() : accepted.checkpointId;
        const container = accepted.kind === 'checkpoint' ? join(root, 'snapshots', checkpointId) : undefined;
        resultPath = container ? join(container, 'partition') : accepted.location.storagePath;
        if (await exists(fs, resultPath)) throw fail('CHECKPOINT_TARGET_EXISTS', 'copy publication target already exists');
        if (accepted.kind === 'restore' && offline.assertTargetNeverOpened(resultPath) !== true) throw fail('CHECKPOINT_TARGET_OPENED', 'restore target opened before publication');
        assertOffline();
        if (accepted.kind === 'checkpoint') { await fs.mkdir(container, { mode: 0o700 }); await fs.rename(partialPath, resultPath); }
        else {
          // 新目标以mkdir排他保留，不使用可能覆盖空目录/跨卷失败的rename。
          // 产品在完成回执前保持offline，partial作为恢复前像保留。
          await fs.mkdir(resultPath, { mode: 0o700 });
          await copyTree(fs, partialPath, resultPath, rows, assertOffline);
        }
        await verifyTree(fs, source, resultPath, rows, assertOffline);
        const receipt = { contract: CHECKPOINT_CONTRACT, status: 'completed', accepted, checkpointId,
          resultPath, inventory: rows, coverage: { ...coverage }, normalExitProof: clone(offline.proof) };
        if (container) await writeJson(fs, join(container, 'operation.json'), { contract: CHECKPOINT_CONTRACT, operationId, checkpointId });
        publication = join(dir, 'completed.json');
        assertOffline(); await publishJson(fs, publication, receipt); assertOffline();
        return receipt;
      });
      // work及原offline消费都已正常返回，才结清执行；孤立completed不晋升。
      await publishJson(fs, join(dir, 'execution-confirmed.json'), { contract: CHECKPOINT_CONTRACT, status: 'completed', receipt });
      return receipt; // private candidate: caller only registers success after this Promise fulfills
    } catch (error) {
      if (publication) await quarantine(fs, publication, error, 'failed-completion');
      try { await publishJson(fs, join(dir, 'failed.json'), { contract: CHECKPOINT_CONTRACT, operationId, status: 'failed', error: errorRecord(error), partialPath: partialPath ?? null, resultPath: resultPath ?? null }); }
      catch (secondary) { note(error, 'failure-diagnostic', secondary); }
      throw error;
    }
  } });
}
