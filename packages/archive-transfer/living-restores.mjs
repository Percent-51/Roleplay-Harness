import { isDeepStrictEqual as equal } from 'node:util';
import { packageBinding, lastSnapshot } from '../cooperative-rp-runtime/engine/committed-snapshot.mjs';
import { BRANCH_ORIGIN_KIND } from '../cooperative-rp-runtime/saved-operations.mjs';
import { validateWork } from '../cooperative-rp-runtime/work.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { requireThat, withDb } from './bundle.mjs';

const check = ok => requireThat(ok, 'WORK');

export function readLivingInstance({ instance, journal }, work, id) {
  withDb(journal, db => {
    check(db.prepare('PRAGMA user_version').get().user_version === 1);
    const rows = db.prepare('SELECT instance_id,work_id,work_version FROM binding').all();
    check(rows.length === 1 && rows[0].instance_id === id && rows[0].work_id === work.id && rows[0].work_version === work.version);
  });
  return withDb(instance, db => {
    const meta = Object.fromEntries(db.prepare('SELECT key,value FROM meta').all().map(r => [r.key, r.value]));
    const program = JSON.parse(meta.package_digest).workProgram;
    const binding = packageBinding(work, program ? { binding: program } : undefined);
    check(meta.instance_id === id && meta.schema_version === '3' && meta.state_mode === 'records' &&
      meta.package_id === binding.packageId && meta.package_digest === binding.packageDigest);
    const commit = db.prepare('SELECT request_id,world_records_json FROM commits WHERE version=?');
    const initial = commit.get(1);
    check(initial && equal(lastSnapshot(JSON.parse(initial.world_records_json))?.state.work, work));
    if (!Object.hasOwn(meta, 'copied_prefix')) return { binding };
    const { identity, result, originalReceipts } = JSON.parse(meta.copied_prefix);
    const { sourceInstanceId, targetInstanceId, version, requestId } = identity;
    check(targetInstanceId === id && sourceInstanceId !== id && typeof sourceInstanceId === 'string' && sourceInstanceId &&
      Number.isSafeInteger(version) && version > 0 && typeof requestId === 'string' && requestId.trim() &&
      equal(result, { ...identity, requestMap: result.requestMap }) && result.requestMap.length === version);
    // 祖先的分叉也在复制前缀里，紧跟本次前缀的提交才能确认直接父档。
    const row = commit.get(version + 1);
    check(row?.request_id === 'branch:' + requestId);
    const records = JSON.parse(row.world_records_json), origin = records[0];
    check(records.length === 1 && origin?.kind === BRANCH_ORIGIN_KIND && origin.sourceInstanceId === sourceInstanceId &&
      origin.sourceVersion === version && origin.requestId === requestId && origin.generationRequestId === 'generation:' + id + ':' + requestId);
    return { binding, origin, originalReceipts, requestMap: result.requestMap };
  });
}

export function checkLivingParent(child, parentFile, scope) {
  check(equal(child.origin?.sourceScope, scope) && child.origin.sourceInstanceId === scope.sessionId &&
    child.originalReceipts?.length === child.origin.sourceVersion);
  withDb(parentFile, db => {
    const parentDigest = db.prepare("SELECT value FROM meta WHERE key='package_digest'").get();
    check(parentDigest?.value === child.binding.packageDigest);
    const rows = db.prepare('SELECT version,request_id,receipt_json,payload_digest,execution_digest FROM commits WHERE version<=? ORDER BY version');
    let count = 0;
    for (const row of rows.iterate(child.origin.sourceVersion)) {
      const original = child.originalReceipts[count], copied = child.requestMap[count];
      count++;
      check(row.version === count && copied?.version === row.version && copied.sourceRequestId === row.request_id &&
        original?.requestId === row.request_id && original.receipt?.instanceId === scope.sessionId &&
        original.payloadDigest === row.payload_digest && original.executionDigest === row.execution_digest &&
        equal(original.receipt, JSON.parse(row.receipt_json)));
    }
    check(count === child.origin.sourceVersion);
  });
}

function checkKnowledge(file, scopes) {
  const allowed = new Set();
  for (const scope of scopes) {
    allowed.add(memoryV2ScopeKey(scope));
    allowed.add(JSON.stringify([scope.runtimeId, scope.workId, scope.sessionId, scope.branchId]));
  }
  withDb(file, db => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name);
    check(['schema_version', 'sources', 'memory_archive_entries', 'memory_archive_edits'].every(name => tables.includes(name)));
    const versions = db.prepare('SELECT version FROM schema_version').all();
    check(versions.length === 1 && versions[0].version === 1);
    for (const table of tables) {
      if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='scope'").get(table)) continue;
      requireThat(/^\w+$/.test(table), 'SCHEMA');
      for (const row of db.prepare('SELECT DISTINCT scope FROM ' + table).iterate()) check(allowed.has(row.scope));
    }
  });
}

export function checkLivingRestores(parts, row, byRoot) {
  const work = validateWork(row.work), seen = new Set(), workspaceId = row.sessions[0]?.scope?.workspaceId;
  check(work.id === row.workId && workspaceId && row.runtimeId === 'cooperative-rp-runtime');
  for (const { nativeRoot, knowledgePath, scope } of row.sessions) {
    check(scope?.workId === work.id && scope.runtimeId === row.runtimeId && scope.workspaceId === workspaceId &&
      knowledgePath === nativeRoot + '/memory-v2.sqlite' && parts.has(knowledgePath));
    const files = new Map(), names = byRoot.get(nativeRoot);
    check(names?.includes(knowledgePath));
    for (const path of names) {
      if (path === knowledgePath) continue;
      const match = /^instances\/([A-Za-z0-9._-]+)\/state\/(instance|request-state)\.sqlite$/.exec(path.slice(nativeRoot.length + 1));
      requireThat(match && !['.', '..'].includes(match[1]) && path.startsWith(nativeRoot + '/') && parts.has(path), 'PATH');
      const [, id, kind] = match;
      if (!files.has(id)) files.set(id, {});
      files.get(id)[kind === 'instance' ? 'instance' : 'journal'] = parts.get(path);
    }
    check(files.has(scope.sessionId));
    const tree = new Map();
    for (const [id, pair] of files) {
      check(!seen.has(id) && pair.instance && pair.journal);
      seen.add(id);
      const data = readLivingInstance(pair, work, id);
      const registered = id === scope.sessionId;
      check(registered || data.origin?.branchId === 'main');
      if (registered && data.origin) check(data.origin.branchId === scope.branchId);
      tree.set(id, { data, scope: registered ? scope : { ...scope, sessionId: id, branchId: 'main' } });
    }
    // 每份原登记自成一根，登记前的父档可以不在 ZIP 中。
    const linked = new Set([scope.sessionId]);
    for (let id of tree.keys()) {
      const path = new Set();
      while (!linked.has(id)) {
        check(!path.has(id));
        path.add(id);
        const child = tree.get(id).data;
        id = child.origin.sourceInstanceId;
        check(tree.has(id));
        checkLivingParent(child, files.get(id).instance, tree.get(id).scope);
      }
      for (const member of path) linked.add(member);
    }
    checkKnowledge(parts.get(knowledgePath), Array.from(tree.values(), item => item.scope));
  }
}
