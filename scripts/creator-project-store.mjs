import { createHash } from 'node:crypto';
import path from 'node:path';

export const encode = value => JSON.stringify(value, null, 2) + '\n';
export const sha = value => createHash('sha256').update(value).digest('hex');
export const copy = value => structuredClone(value);
export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HASH = /^[0-9a-f]{64}$/;
export class CreatorSessionError extends Error {
  constructor(code, message, details = {}) {
    super(message, Object.hasOwn(details, 'cause') ? { cause: details.cause } : undefined);
    this.name = 'CreatorSessionError';
    this.code = code;
    Object.assign(this, details);
  }
}
export function fail(code, message, details) { throw new CreatorSessionError(code, message, details); }
export function check(ok, code, message) { if (!ok) fail(code, message); }
export function exact(value, keys, code = 'DATA_INVALID') {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), code, 'an object is required');
  check(Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), code, `expected only ${keys.join(', ')}`);
}
export function textValue(value, label) { check(typeof value === 'string' && value.trim() !== '', 'TEXT_INVALID', `${label} must be nonempty text`); }
export function checkpoint(state) {
  return { projectId: state.projectId, sequence: state.sequence, headSha256: state.headSha256, version: state.version, candidateSha256: state.candidate.sha256 };
}
export function equalCheckpoint(a, b) {
  exact(a, ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'], 'CHECKPOINT_INVALID');
  return Object.keys(b).every(key => a[key] === b[key]);
}
const IO_KEYS = ['existsSync', 'lstatSync', 'mkdirSync', 'readFileSync', 'readdirSync', 'writeFileSync', 'unlinkSync'];
export function captureIO(io) {
  check(io !== null && typeof io === 'object', 'IO_REQUIRED', 'an explicit synchronous io is required');
  return Object.freeze(Object.fromEntries(IO_KEYS.map(key => {
    check(typeof io[key] === 'function', 'IO_INVALID', `io.${key} is required`);
    const method = io[key].bind(io);
    return [key, (...args) => {
      const result = method(...args);
      check(!result || typeof result.then !== 'function', 'IO_ASYNC_NOT_ALLOWED', `io.${key} must be synchronous`);
      return result;
    }];
  })));
}
export function readBytesWith(io, file) {
  check(!io.lstatSync(file).isSymbolicLink(), 'PATH_INVALID', 'symbolic links are not project files');
  return io.readFileSync(file);
}
export function parseProjectJSON(bytes, file) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch (cause) { fail('PROJECT_JSON_INVALID', `invalid project JSON: ${file}`, { cause }); }
}
export function insideWith(io, root, relative) {
  check(typeof relative === 'string' && relative !== '' && !relative.includes('\\') && !path.posix.isAbsolute(relative) && path.posix.normalize(relative) === relative && !relative.split('/').some(part => part === '..' || part === '.' || part === ''), 'PATH_INVALID', 'project-relative path required');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (io.existsSync(current)) check(!io.lstatSync(current).isSymbolicLink(), 'PATH_INVALID', 'symbolic links are not allowed');
  }
  check(current.startsWith(root + path.sep), 'PATH_INVALID', 'path escaped project');
  return current;
}
function rootPath(io, dataRoot) {
  check(typeof dataRoot === 'string' && path.isAbsolute(dataRoot), 'DATA_ROOT_INVALID', 'dataRoot must be an explicit absolute path');
  const root = path.resolve(dataRoot);
  check(!io.lstatSync(io.existsSync(root) ? root : path.dirname(root)).isSymbolicLink(), 'PATH_INVALID', 'project root or parent cannot be a symbolic link');
  return root;
}
export function projectReadContext(io, root) {
  const resolve = relative => insideWith(io, root, relative);
  return Object.freeze({
    root, resolve,
    read: relative => readBytesWith(io, resolve(relative)),
    parse: (relative, label = relative) => parseProjectJSON(readBytesWith(io, resolve(relative)), label),
    exists: relative => io.existsSync(resolve(relative)),
    identity(relative) {
      const bytes = readBytesWith(io, resolve(relative));
      return { path: relative, bytes: bytes.length, sha256: sha(bytes) };
    },
    list: relative => io.readdirSync(resolve(relative)),
  });
}
function policy(domain) {
  check(domain && typeof domain === 'object', 'DOMAIN_INVALID', 'a static domain policy is required');
  const { descriptor, initialize, reduceEvent, visible } = domain;
  check(descriptor && typeof descriptor === 'object' && [initialize, reduceEvent, visible, descriptor.createHeader, descriptor.validateHeader].every(value => typeof value === 'function'), 'DOMAIN_INVALID', 'invalid store domain policy');
  return Object.freeze({
    descriptor: Object.freeze({ ...descriptor }),
    initialize, reduceEvent, visible,
  });
}
function reader(io, root, domain) {
  const context = projectReadContext(io, root);
  const codec = domain.descriptor.encode ?? encode;
  function initialize(project, bytes) {
    domain.descriptor.validateHeader(project);
    return domain.initialize({ project, projectBytes: bytes, context });
  }
  function reduce(state, event) {
    return domain.reduceEvent({ state, event, context });
  }
  function readProject(projectId) {
    check(!io.lstatSync(root).isSymbolicLink(), 'PATH_INVALID', 'project root cannot be a symbolic link');
    domain.descriptor.beforeRead?.();
    const bytes = readBytesWith(io, path.join(root, 'project.json'));
    const project = parseProjectJSON(bytes, 'project.json');
    check(project.projectId === projectId, 'PROJECT_MISMATCH', 'project identity does not match caller');
    let state = initialize(project, bytes);
    const recordsDir = insideWith(io, root, 'records');
    const names = io.readdirSync(recordsDir).sort();
    for (const [index, name] of names.entries()) {
      check(name === `${String(index + 1).padStart(8, '0')}.json`, 'CHAIN_INVALID', 'records must be contiguous with no unknown files');
      const recordBytes = readBytesWith(io, path.join(recordsDir, name));
      const record = parseProjectJSON(recordBytes, name);
      exact(record, ['contract', 'projectId', 'sequence', 'previousSha256', 'event']);
      check(record.contract === domain.descriptor.recordContract && record.projectId === projectId && record.sequence === state.sequence + 1 && record.previousSha256 === state.headSha256, 'CHAIN_INVALID', 'record chain or project identity differs');
      state = reduce(state, record.event);
      state.sequence = record.sequence; state.headSha256 = sha(recordBytes);
    }
    return state;
  }
  return { context, codec, initialize, reduce, readProject };
}
export function inspectProjectStoreCore({ dataRoot, projectId, io, domain }) {
  const captured = captureIO(io);
  const selected = policy(domain);
  const root = rootPath(captured, dataRoot);
  return selected.visible(reader(captured, root, selected).readProject(projectId));
}
export function createProjectStoreCore({ dataRoot, mode, expected, sessionId, io, domain, writeRecord }) {
  const captured = captureIO(io);
  const selected = policy(domain);
  const root = rootPath(captured, dataRoot);
  const { context, codec, initialize, reduce, readProject } = reader(captured, root, selected);
  const write = writeRecord ?? ((file, bytes) => captured.writeFileSync(file, bytes, { flag: 'wx' }));
  check(typeof write === 'function', 'DEPENDENCY_INVALID', 'invalid direct-test dependency');
  let state;
  if (mode === 'create') {
    selected.descriptor.beforeCreate?.();
    check(!captured.existsSync(root), 'PROJECT_EXISTS', 'new project root already exists');
    const project = selected.descriptor.createHeader();
    selected.descriptor.validateHeader(project);
    captured.mkdirSync(root);
    for (const dir of ['records', 'attempts', 'owners']) captured.mkdirSync(path.join(root, dir));
    for (const row of selected.descriptor.initialFiles?.() ?? []) {
      const file = insideWith(captured, root, row.path);
      const parent = path.dirname(file);
      if (!captured.existsSync(parent)) captured.mkdirSync(parent, { recursive: true });
      captured.writeFileSync(file, row.data, { flag: 'wx' });
    }
    const bytes = codec(project);
    captured.writeFileSync(path.join(root, 'project.json'), bytes, { flag: 'wx' });
    state = initialize(project, Buffer.from(bytes));
  } else {
    check(mode === 'open' && expected !== undefined, 'CHECKPOINT_REQUIRED', 'reopen requires an explicit checkpoint');
    state = readProject(expected.projectId);
    check(equalCheckpoint(expected, checkpoint(state)), 'CHECKPOINT_STALE', 'checkpoint does not match complete project head');
  }
  const lockFile = path.join(root, 'owner.lock');
  const ownerBytes = codec({ projectId: state.projectId, sessionId });
  try { captured.writeFileSync(lockFile, ownerBytes, { flag: 'wx' }); }
  catch (cause) { if (cause.code === 'EEXIST') fail('PROJECT_BUSY', 'project already has an owner', { cause }); throw cause; }
  let uncertainty = null;
  let released = false;
  function assertOwner() {
    check(!released && readBytesWith(captured, lockFile).toString('utf8') === ownerBytes, 'OWNER_MISMATCH', 'project ownership changed or was released');
  }
  function release() {
    if (released) return;
    assertOwner();
    const backup = insideWith(captured, root, `owners/${sessionId}.json`);
    if (!captured.existsSync(backup)) captured.writeFileSync(backup, ownerBytes, { flag: 'wx' });
    check(readBytesWith(captured, backup).toString('utf8') === ownerBytes, 'OWNER_MISMATCH', 'owner backup differs');
    assertOwner();
    captured.unlinkSync(lockFile);
    released = true;
  }
  try {
    const locked = readProject(state.projectId);
    check(equalCheckpoint(checkpoint(state), checkpoint(locked)), 'CHECKPOINT_STALE', 'project changed while ownership was acquired');
  } catch (startupError) {
    try { release(); }
    catch (cleanupError) {
      fail('PROJECT_STARTUP_CLEANUP_FAILED', 'project startup failed and owner cleanup did not complete',
        { cause: startupError, startupError, cleanupError, ownerReleaseStatus: 'unknown' });
    }
    throw startupError;
  }
  const store = {
    root, context,
    state: () => copy(state),
    assertCurrent() {
      assertOwner();
      check(!uncertainty, 'COMMIT_UNKNOWN', 'reconcile the uncertain record before writing');
      const actual = readProject(state.projectId);
      check(equalCheckpoint(checkpoint(state), checkpoint(actual)), 'CHECKPOINT_STALE', 'project changed outside this session');
    },
    append(event) {
      this.assertCurrent();
      selected.descriptor.beforeAppend?.();
      reduce(state, event);
      const record = { contract: selected.descriptor.recordContract, projectId: state.projectId, sequence: state.sequence + 1, previousSha256: state.headSha256, event };
      const bytes = codec(record);
      const file = insideWith(captured, root, `records/${String(record.sequence).padStart(8, '0')}.json`);
      const oldCheckpoint = checkpoint(state);
      try {
        const result = write(file, bytes);
        check(!result || typeof result.then !== 'function', 'IO_ASYNC_NOT_ALLOWED', 'record writer must be synchronous');
        const actual = readProject(state.projectId);
        check(actual.sequence === record.sequence && actual.headSha256 === sha(bytes), 'COMMIT_POSTCHECK_FAILED', 'written record does not match requested event');
        state = actual;
        return selected.visible(state);
      } catch (cause) {
        uncertainty = { file, hash: sha(bytes), sequence: record.sequence, oldCheckpoint, event: copy(event), cause };
        fail('COMMIT_UNKNOWN', 'record write or readback did not complete with a known result', { cause, recordPath: file });
      }
    },
    uncertain: () => uncertainty ? { recordPath: uncertainty.file, sequence: uncertainty.sequence } : null,
    reconcile() {
      assertOwner();
      if (!uncertainty) return { status: 'no_uncertainty', project: selected.visible(state) };
      const pending = uncertainty;
      try {
        const actual = readProject(state.projectId);
        if (!captured.existsSync(pending.file)) {
          check(equalCheckpoint(pending.oldCheckpoint, checkpoint(actual)), 'RECOVERY_CONFLICT', 'project advanced without the expected record');
          uncertainty = null;
          return { status: 'not_committed', event: copy(pending.event), project: selected.visible(state) };
        }
        check(actual.sequence === pending.sequence && actual.headSha256 === pending.hash, 'RECOVERY_CONFLICT', 'record does not match uncertain operation');
        state = actual; uncertainty = null;
        return { status: 'committed', event: copy(pending.event), project: selected.visible(state) };
      } catch (cause) { fail('RECOVERY_UNRESOLVED', 'uncertain write is not safely resolved', { cause, writeError: pending.cause, recordPath: pending.file }); }
    },
    createAttempt(id) {
      check(ID.test(id), 'PATH_INVALID', 'invalid attempt directory');
      const relative = `attempts/${id}`;
      const dir = insideWith(captured, root, relative);
      captured.mkdirSync(dir);
      const resolve = name => insideWith(captured, dir, name);
      return Object.freeze({
        relative, dir,
        read: name => readBytesWith(captured, resolve(name)),
        identity(name) {
          const bytes = readBytesWith(captured, resolve(name));
          return { path: `${relative}/${name}`, bytes: bytes.length, sha256: sha(bytes) };
        },
        mkdir: name => captured.mkdirSync(resolve(name), { recursive: true }),
        write: (name, bytes) => captured.writeFileSync(resolve(name), bytes, { flag: 'wx' }),
        resolve,
      });
    },
    listResidual(dir) {
      if (!dir || !captured.existsSync(dir)) return [];
      check(dir.startsWith(path.join(root, 'attempts') + path.sep), 'PATH_INVALID', 'attempt directory required');
      const walk = (current, prefix = '') => captured.readdirSync(current, { withFileTypes: true }).flatMap(entry => {
        const relative = prefix + entry.name;
        const file = path.join(current, entry.name);
        if (entry.isSymbolicLink()) return [{ path: relative, symbolicLink: true }];
        if (entry.isDirectory()) return walk(file, relative + '/');
        const bytes = readBytesWith(captured, file);
        return [{ path: relative, bytes: bytes.length, sha256: sha(bytes) }];
      });
      return walk(dir);
    },
    release,
  };
  return store;
}
