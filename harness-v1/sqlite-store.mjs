import {registerStoreContext} from './store-context-owner.mjs';
import {createCommittedValueProjectionOwner} from './committed-value-projection.mjs';
import { dshStorageEnabled, registerOriginalBackend } from '../packages/dsh-storage/original-format.mjs';
/**
 * harness-v1 / sqlite-store.mjs
 *
 * 落盘的 store。位置**固定**：
 *
 *   <data-root>/instances/<instanceId>/state/instance.sqlite
 *
 * 它提供的语义与内存版一致（openInstance / snapshot / commit / readConversation），
 * 外加两件内存版不可能有的东西：
 *
 *   - **关掉再打开，东西还在**（换进程也一样）
 *   - **一次提交是一个事务**：任何一步失败整笔回滚，版本不跳号，不留半条记录
 *
 * 三条硬规矩：
 *   1. SQL 全部参数化，没有一处字符串拼接。
 *   2. `DatabaseSync` 连接只在这个模块的闭包里，**不出现在返回值上**，
 *      模型拿不到、包拿不到、entry 拿不到。
 *   3. 对外读出口（snapshot / readConversation / findCompleted）给的都是
 *      深拷贝 + 只读视图，改不动账本。
 *
 * 只读入口（R2）：`openInstanceReadOnly` 对**已存在**的实例库文件打开真实
 * `readOnly: true` 连接——不存在时不 mkdir/不建文件、不执行任何 DDL、不设置写
 * PRAGMA；只读上下文与写上下文（`contexts`）分开存放，同一 instanceId 可并存。
 *
 * 事务里的五步（顺序就是本卡的验收点）：
 *   ① 校验身份与 activation（实例 id / 包 id / 包摘要 / schema 版本）
 *   ② 查是否已有完成的同 requestId → 有则直接返回，不再往下写
 *   ③ 比对完整持久载荷摘要 / 执行元数据摘要（同 ID 异载荷 → request_id_conflict）
 *   ④ CAS 版本：读 head，比对 baseVersion，写 version = head + 1
 *   ⑤ 追加完整 commit 记录 + 把 request 标完成
 */

import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { openSqlite } from '../packages/storage-port/sqlite-file.mjs';
/** @typedef {import('node:sqlite').DatabaseSync} DatabaseSync */

import { ContractError } from './contracts.mjs';
import { digestJson, prepareCommit, readonlyJson, createReadonlyJsonWitnessOwner } from './execution-coordinator.mjs';

/** v3 显式保存会话存在性；v1/v2 无法恢复该区别，迁移需另行确认。 */
const SCHEMA_VERSION = 3;

const DB_FILE_NAME = 'instance.sqlite';
const DB_DIR_NAME = 'state';
const INSTANCES_DIR = 'instances';

/**
 * 实例 id 会当成目录名用，所以在这里就把路径穿越堵死。
 * 只允许字母数字和 `. _ -`，且不允许是 `.` / `..`。
 *
 * @param {string} instanceId
 */
export function assertInstanceId(instanceId) {
  if (typeof instanceId !== 'string' || instanceId.trim() === '') {
    throw new ContractError('instance_invalid', 'instance id must be a non-empty string');
  }
  if (instanceId === '.' || instanceId === '..') {
    throw new ContractError('instance_invalid', `instance id "${instanceId}" is reserved`);
  }
  if (!/^[A-Za-z0-9._-]+$/.test(instanceId)) {
    throw new ContractError(
      'instance_invalid',
      `instance id "${instanceId}" may only contain letters, digits, dot, underscore and hyphen`
    );
  }
  return instanceId;
}

/**
 * 实例目录：`<data-root>/instances/<id>`。
 * @param {string} dataRoot
 * @param {string} instanceId
 */
export function instanceDirOf(dataRoot, instanceId) {
  assertInstanceId(instanceId);
  return path.join(path.resolve(dataRoot), INSTANCES_DIR, instanceId);
}

/**
 * **这个路径是本卡写死的**：`<data-root>/instances/<id>/state/instance.sqlite`。
 * 不许改成 `state.db`，也不许放到别处。
 *
 * @param {string} dataRoot
 * @param {string} instanceId
 */
export function instanceDbPathOf(dataRoot, instanceId) {
  return path.join(instanceDirOf(dataRoot, instanceId), DB_DIR_NAME, DB_FILE_NAME);
}

/**
 * 稳定摘要：键排序后序列化，再 sha256。同一个对象换个键序也是同一个摘要。
 * @param {any} value
 * @returns {string} `sha256:<hex>`
 */
export function digestOf(value) {
  return digestJson(value);
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS requests (
    request_id      TEXT PRIMARY KEY,
    input_digest    TEXT NOT NULL,
    proposal_digest TEXT NOT NULL,
    payload_digest  TEXT NOT NULL,
    execution_digest TEXT NOT NULL,
    state           TEXT NOT NULL CHECK (state IN ('pending', 'completed')),
    created_at      INTEGER NOT NULL,
    completed_at    INTEGER
  );

  CREATE TABLE IF NOT EXISTS commits (
    version            INTEGER PRIMARY KEY,
    request_id         TEXT NOT NULL UNIQUE,
    input_digest       TEXT NOT NULL,
    proposal_digest    TEXT NOT NULL,
    input_text         TEXT NOT NULL,
    proposal_json      TEXT NOT NULL,
    payload_digest     TEXT NOT NULL,
    execution_digest   TEXT NOT NULL,
    execution_json     TEXT NOT NULL,
    has_turn           INTEGER NOT NULL CHECK (has_turn IN (0, 1)),
    turn_json          TEXT NOT NULL,
    text               TEXT NOT NULL,
    receipt_json       TEXT NOT NULL,
    world_records_json TEXT,
    committed_at       INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS commits_by_request ON commits (request_id);

  CREATE TABLE IF NOT EXISTS checkpoints (
    version    INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL,
    state_json TEXT
  );
`;

/**
 * @param {Object} options
 * @param {string} options.dataRoot  实例根目录；每个实例在它下面各有一份库
 * @param {() => number} [options.now]
 */
export function createSqliteStore({ dataRoot, now = () => Date.now(), dshStorage } = {}) {
  if (typeof dataRoot !== 'string' || dataRoot.trim() === '') {
    throw new ContractError('data_root_invalid', 'createSqliteStore requires a non-empty dataRoot');
  }
  const root = path.resolve(dataRoot);
  const useDshStorage = dshStorageEnabled(dshStorage);

  /** instanceId → 上下文（连接 + 元信息）。**连接不上返回值。** @type {Map<string, any>} */
  const contexts = new Map();
  const jsonWitnessOwners = new WeakMap();
  const privateReadMemos = new WeakMap();
  const valueProjections=new WeakMap(), successfulRows=new WeakMap(), projectionRegistrationCosts=new WeakMap();
  function projection(context) {
    jsonOwner(context);
    if(!valueProjections.has(context))valueProjections.set(context,{values:[],byId:new Map(),raw:[],owner:createCommittedValueProjectionOwner({
      instanceId:context.instanceId,executionIdentity:context.executionIdentity,packageId:context.packageId,packageDigest:context.packageDigest,
      assertCurrent(){jsonOwner(context);} })});
    return valueProjections.get(context);
  }
  function projectPrefix(context,sqlRows) {
    const row=projection(context),raw=sqlRows.map(value=>JSON.stringify(value));
    const success=successfulRows.get(context);
    if(success)for(const [version,expected] of success)if(raw[version-1]!==expected)throw new ContractError('MEMORY_SOURCE_RECEIPT','successful SQL commit full raw changed before projection');
    if(raw.length<row.raw.length||row.raw.some((value,i)=>raw[i]!==value))throw new ContractError('MEMORY_SOURCE_RECEIPT','original SQLite projection prefix changed');
    for(const value of sqlRows.slice(row.raw.length)){const plain=row.owner.project(completedValue(value));row.values.push(plain);row.byId.set(plain.requestId,plain);}
    row.raw=raw;
    const version=sqlRows.at(-1)?.version??0;
    if(row.prefix?.version!==version)row.prefix=row.owner.prefix(row.values);
    return {row,prefix:row.prefix};
  }
  function jsonOwner(context) {
    if (context.closed || contexts.get(context.instanceId) !== context) throw new ContractError('instance_closed', 'private JSON witness owner is no longer current');
    if (!jsonWitnessOwners.has(context)) jsonWitnessOwners.set(context, createReadonlyJsonWitnessOwner());
    return jsonWitnessOwners.get(context);
  }

  /**
   * instanceId → 只读上下文（真实 readOnly 连接）。与写连接 `contexts` **完全分开**：
   * 同一 instanceId 的只读游标/投影可与写连接并存，互不覆盖、互不关闭。
   * @type {Map<string, any>}
   */
  const readOnlyContexts = new Map();

  /**
   * @param {string} instanceId
   */
  function requireContext(instanceId) {
    const context = contexts.get(instanceId);
    if (context === undefined) {
      throw new ContractError('instance_not_found', `no open instance "${instanceId}"`);
    }
    return context;
  }

  /**
   * 打开（或取回）一个实例。
   *
   * @param {{instanceId: string, packageId: string, packageDigest: string, stateMode?: 'none'|'records'}} options
   */
  function openInstance({ instanceId, packageId, packageDigest, stateMode = 'none' }) {
    assertInstanceId(instanceId);
    if (typeof packageId !== 'string' || packageId.trim() === '') {
      throw new ContractError('instance_invalid', 'packageId must be a non-empty string');
    }
    if (typeof packageDigest !== 'string' || packageDigest.trim() === '') {
      throw new ContractError('instance_invalid', 'packageDigest must be a non-empty string');
    }

    const existing = contexts.get(instanceId);
    if (existing !== undefined) {
      // 同一个进程里重复打开：只核对绑定，不再建表
      assertBinding(existing.meta, { instanceId, packageId, packageDigest });
      return viewOf(existing);
    }

    const dbPath = instanceDbPathOf(root, instanceId);
    const identity = { instanceId, packageId, packageDigest, stateMode };
    const isNew = !existsSync(dbPath);
    // 拒绝旧库必须早于任何写连接、PRAGMA 或 DDL；不为缺失的原提案伪造摘要。
    if (!isNew) {
      const readOnlyDb = openSqlite(dbPath, { readOnly: true });
      try {
        readExistingMeta(readOnlyDb, identity);
      } finally {
        readOnlyDb.close();
      }
    }
    if (isNew) mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = openSqlite(dbPath);
    let meta;
    try {
      // 在实际连接上再次核对旧库，随后才配置当前版本数据库。
      if (!isNew) readExistingMeta(db, identity);
      db.prepare('PRAGMA journal_mode = DELETE').get();
      db.exec('PRAGMA synchronous = FULL');
      meta = isNew ? initialiseSchema(db, identity) : readExistingMeta(db, identity);
    } catch (error) {
      db.close();
      throw error;
    }
    const fileIdentity = statSync(dbPath, { bigint: true });
    const canonicalPath = realpathSync.native(dbPath);
    const executionIdentity = fileIdentity.ino !== 0n
      ? `sqlite-file:${fileIdentity.dev}:${fileIdentity.ino}`
      : `sqlite-path:${process.platform === 'win32' ? canonicalPath.toLowerCase() : canonicalPath}`;

    const context = {
      instanceId,
      packageId,
      packageDigest,
      stateMode: meta.stateMode,
      dbPath,
      executionIdentity,
      db,
      meta,
      inTransaction: false,
      closed: false
    };
    contexts.set(instanceId, context);
    return viewOf(context);
  }

  /** 只读检查现存库；任何旧格式都保留原文件，等待明确迁移方案。 */
  function readExistingMeta(db, identity) {
    const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    const stored = hasMeta === undefined ? {} : Object.fromEntries(
      db.prepare('SELECT key, value FROM meta').all().map((row) => [row.key, row.value])
    );
    if (stored.schema_version !== String(SCHEMA_VERSION)) {
      throw new ContractError(
        'schema_version_unsupported',
        `instance database schema is ${stored.schema_version === undefined ? 'unknown' : `v${stored.schema_version}`}, ` +
          `this harness speaks v${SCHEMA_VERSION}; migration requires confirmation (迁移待确认), original database is unchanged`,
        { storedVersion: stored.schema_version ?? null, supportedVersion: SCHEMA_VERSION, migrationRequired: true }
      );
    }
    const meta = {
      schemaVersion: Number(stored.schema_version),
      instanceId: stored.instance_id,
      packageId: stored.package_id,
      packageDigest: stored.package_digest,
      stateMode: stored.state_mode
    };
    assertBinding(meta, identity);
    // v3 必须真实具备会话存在性、摘要和原载荷列；不能只改版本号就当成迁移完成。
    db.prepare('SELECT input_text, proposal_json, payload_digest, execution_digest, execution_json, has_turn FROM commits LIMIT 0').all();
    db.prepare('SELECT payload_digest, execution_digest FROM requests LIMIT 0').all();
    return meta;
  }

  /**
   * 真实只读入口：只对**已存在**的库文件开 `readOnly: true` 连接。
   *
   *   - 文件不存在 → 抛既有 `instance_not_found`，**不 mkdir、不建文件、不执行任何 DDL**；
   *   - 复用 `readExistingMeta` 的旧库校验，错误码与 `openInstance` 兼容
   *     （schema_version_unsupported / instance_binding_mismatch /
   *      instance_package_conflict / package_digest_mismatch）；
   *   - 不设置 journal_mode/synchronous 等任何写 PRAGMA；
   *   - 返回门面只暴露读语义与幂等 `close()`；**连接不上返回值**。
   *
   * @param {{instanceId: string, packageId: string, packageDigest: string}} options
   * @returns {{instanceId: string, packageId: string, packageDigest: string, dbPath: string,
   *   hasWorldState: boolean, findLatestCompleted: () => any|undefined,
   *   readRecords: () => any[], close: () => void}}
   */
  function openInstanceReadOnly({ instanceId, packageId, packageDigest } = {}) {
    assertInstanceId(instanceId);
    if (typeof packageId !== 'string' || packageId.trim() === '') {
      throw new ContractError('instance_invalid', 'packageId must be a non-empty string');
    }
    if (typeof packageDigest !== 'string' || packageDigest.trim() === '') {
      throw new ContractError('instance_invalid', 'packageDigest must be a non-empty string');
    }
    const identity = { instanceId, packageId, packageDigest };
    const existing = readOnlyContexts.get(instanceId);
    if (existing !== undefined && !existing.closed) {
      // 同一进程里重复打开：只核对绑定，复用同一个只读门面。
      assertBinding(existing.meta, identity);
      return existing.view;
    }
    const dbPath = instanceDbPathOf(root, instanceId);
    // 缺失即拒绝，且必须早于任何连接/DDL：只读入口绝不创建实例目录或库文件。
    if (!existsSync(dbPath)) {
      throw new ContractError('instance_not_found', `no existing instance "${instanceId}" at ${dbPath}`);
    }
    const db = openSqlite(dbPath, { readOnly: true });
    let meta;
    try {
      meta = readExistingMeta(db, identity);
    } catch (error) {
      try { db.close(); } catch { /* original error kept */ }
      throw error;
    }
    const context = { instanceId, packageId, packageDigest, dbPath, meta, db, closed: false, view: null };
    const view = Object.freeze({
      instanceId,
      packageId,
      packageDigest,
      dbPath,
      hasWorldState: meta.stateMode !== 'none',
      /** 与 `findLatestCompleted(instanceId)` 同一 SQL 的只读结果（同语义）。 */
      findLatestCompleted() {
        if (context.closed) throw new ContractError('instance_closed', `read-only instance "${instanceId}" is closed`);
        return latestCompletedFrom(context.db);
      },
      /** 已提交 records 的只读深冻结视图（与 `readRecords(instanceId)` 同语义）。 */
      readRecords() {
        if (context.closed) throw new ContractError('instance_closed', `read-only instance "${instanceId}" is closed`);
        return recordsFrom(context.db);
      },
      /** 完整原schema保存面；仍是真readOnly连接，不从可见会话重建。 */
      readSaveSurface(){
        if(context.closed)throw new ContractError('instance_closed',`read-only instance "${instanceId}" is closed`);
        return saveSurfaceFrom(context.db,instanceId);
      },
      /** 幂等关闭：重复调用无操作；关闭后从只读 map 移除，不留句柄。 */
      close() {
        if (context.closed) return;
        context.closed = true;
        if (readOnlyContexts.get(instanceId) === context) readOnlyContexts.delete(instanceId);
        context.db.close();
      }
    });
    context.view = view;
    readOnlyContexts.set(instanceId, context);
    return view;
  }

  /**
   * 建表 / 读元信息 / 核对绑定。**第一次打开**时写入元信息。
   *
   * @param {DatabaseSync} db
   * @param {{instanceId: string, packageId: string, packageDigest: string, stateMode: string}} identity
   */
  function initialiseSchema(db, identity) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(SCHEMA_SQL);

      /** @type {Record<string, string>} */
      const stored = {};
      for (const row of db.prepare('SELECT key, value FROM meta').all()) {
        stored[row.key] = row.value;
      }

      if (stored.schema_version === undefined) {
        const write = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
        write.run('schema_version', String(SCHEMA_VERSION));
        write.run('instance_id', identity.instanceId);
        write.run('package_id', identity.packageId);
        write.run('package_digest', identity.packageDigest);
        write.run('state_mode', identity.stateMode);
        write.run('created_at', String(now()));
        stored.schema_version = String(SCHEMA_VERSION);
        stored.instance_id = identity.instanceId;
        stored.package_id = identity.packageId;
        stored.package_digest = identity.packageDigest;
        stored.state_mode = identity.stateMode;
      }

      if (Number(stored.schema_version) !== SCHEMA_VERSION) {
        throw new ContractError(
          'schema_version_unsupported',
          `instance database schema is v${stored.schema_version}, this harness speaks v${SCHEMA_VERSION}`
        );
      }

      const meta = {
        schemaVersion: Number(stored.schema_version),
        instanceId: stored.instance_id,
        packageId: stored.package_id,
        packageDigest: stored.package_digest,
        stateMode: stored.state_mode ?? identity.stateMode
      };

      // 绑定校验：这份库是不是这个实例、这个包。
      assertBinding(meta, identity);

      db.exec('COMMIT');
      return meta;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * 实例绑定校验。**打开时**和**每次提交的事务里**都会跑一遍
   * （⑤ 之前的 ①：校验身份与 activation）。
   *
   * @param {{instanceId: string, packageId: string, packageDigest: string}} meta
   * @param {{instanceId: string, packageId: string, packageDigest: string}} identity
   */
  function assertBinding(meta, identity) {
    if (meta.instanceId !== identity.instanceId) {
      throw new ContractError(
        'instance_binding_mismatch',
        `this database belongs to instance "${meta.instanceId}", not "${identity.instanceId}"`
      );
    }
    if (meta.packageId !== identity.packageId) {
      throw new ContractError(
        'instance_package_conflict',
        `instance "${identity.instanceId}" already belongs to package "${meta.packageId}", not "${identity.packageId}"`
      );
    }
    if (meta.packageDigest !== identity.packageDigest) {
      throw new ContractError(
        'package_digest_mismatch',
        `package hash for instance "${identity.instanceId}" does not match: ` +
          `db=${meta.packageDigest} package=${identity.packageDigest}`
      );
    }
    return true;
  }

  /**
   * 只读视图（深拷贝 + 只读 Proxy）。
   * @param {any} context
   */
  function viewOf(context) {
    return jsonOwner(context).view({
      instanceId: context.instanceId,
      packageId: context.packageId,
      packageDigest: context.packageDigest,
      hasWorldState: context.stateMode !== 'none',
      version: headVersion(context.db),
      createdAt: Number(
        context.db.prepare("SELECT value FROM meta WHERE key = 'created_at'").get()?.value ?? 0
      ),
      turns: readTurns(context.db),
      worldRecords: readWorldRecords(context.db),
      worldRecordsCount: readWorldRecords(context.db).length,
      dbPath: context.dbPath
    });
  }

  /**
   * @param {DatabaseSync} db
   * @returns {number}
   */
  function headVersion(db) {
    const row = db.prepare('SELECT MAX(version) AS head FROM commits').get();
    return row?.head === null || row?.head === undefined ? 0 : Number(row.head);
  }

  /**
   * @param {DatabaseSync} db
   * @returns {any[]}
   */
  function readTurns(db) {
    return db
      .prepare('SELECT turn_json FROM commits WHERE has_turn = 1 ORDER BY version ASC')
      .all()
      .map((row) => JSON.parse(row.turn_json));
  }

  /**
   * @param {DatabaseSync} db
   * @returns {any[]}
   */
  function readWorldRecords(db) {
    const out = [];
    for (const row of db.prepare('SELECT world_records_json FROM commits ORDER BY version ASC').all()) {
      if (row.world_records_json === null || row.world_records_json === undefined) continue;
      const parsed = JSON.parse(row.world_records_json);
      if (Array.isArray(parsed)) out.push(...parsed);
    }
    return out;
  }

  /** 已提交 records 的只读深冻结视图（写上下文与只读门面共用）。 */
  function recordsFrom(db) {
    return readonlyJson(readWorldRecords(db));
  }

  /** One SELECT view pins version and last matching record; no full prefix/diagnostics. */
  function readRecordHead(instanceId, kind) {
    const context = requireContext(instanceId), { db } = context;
    if (typeof kind !== 'string' || kind.trim() === '') {
      throw new ContractError('record_kind_invalid', 'record kind must be a non-empty string');
    }
    let version = 0, first = true;
    for (const row of db.prepare('SELECT version, world_records_json FROM commits ORDER BY version DESC').iterate()) {
      if (first) { version = Number(row.version);first = false; }
      if (row.world_records_json === null || row.world_records_json === undefined) continue;
      const records = JSON.parse(row.world_records_json);
      if (!Array.isArray(records)) continue;
      for (let index = records.length - 1; index >= 0; index--) {
        if (records[index]?.kind === kind) return jsonOwner(context).view({ version, record: records[index] });
      }
    }
    return jsonOwner(context).view({ version, record: null });
  }

  /**
   * 完成态查询。**执行前**就用它：命中就不调 backend、不调工具。
   *
   * @param {string} instanceId
   * @param {string} requestId
   * @returns {any|undefined}
   */
  function completedValue(row) {
    const turn = JSON.parse(row.turn_json);
    const execution = JSON.parse(row.execution_json);
    return {
      requestId: row.request_id,
      version: Number(row.version),
      text: row.text,
      input: row.input_text,
      inputDigest: row.input_digest,
      proposalDigest: row.proposal_digest,
      payloadDigest: row.payload_digest,
      executionDigest: row.execution_digest,
      requestFingerprint: execution?.fingerprint ?? null,
      writeMode: execution?.writeMode ?? null,
      proposal: JSON.parse(row.proposal_json),
      worldRecords: row.world_records_json === null ? [] : JSON.parse(row.world_records_json),
      receipt: JSON.parse(row.receipt_json),
      turn,
      hasTurn: row.has_turn === 1,
      committedAt: Number(row.committed_at)
    };
  }

  function completedView(row, context) {
    return (context === undefined ? readonlyJson : jsonOwner(context).view)(completedValue(row));
  }

  // Context-local original SQL raw witness; every call still queries the actual database.
  function privateMemos(context) {
    jsonOwner(context); // retirement/context generation guard
    let value = privateReadMemos.get(context);
    if (!value) privateReadMemos.set(context, value = { heads: new Map(), completed: new Map(), prefix: undefined });
    return value;
  }
  function privateHead(context, kind) {
    const owner = jsonOwner(context), memo = privateMemos(context).heads;
    if (typeof kind !== 'string' || kind.trim() === '')
      throw new ContractError('record_kind_invalid', 'record kind must be a non-empty string');
    const previous = memo.get(kind), queried = [];
    let version = 0, first = true, record = null;
    for (const row of context.db.prepare('SELECT version, world_records_json FROM commits ORDER BY version DESC').iterate()) {
      if (first) { version = Number(row.version); first = false; }
      const prior = previous?.queried[queried.length];
      const raw = row.world_records_json, same = prior?.version === row.version && prior.raw === raw;
      const records = same ? prior.records : raw === null || raw === undefined ? null : JSON.parse(raw);
      queried.push({ version: row.version, raw, records });
      if (!Array.isArray(records)) continue;
      for (let i = records.length - 1; i >= 0; i--) if (records[i]?.kind === kind) { record = records[i]; break; }
      if (record !== null) break;
    }
    const unchanged = previous && previous.queried.length === queried.length && queried.every((row, i) =>
      row.version === previous.queried[i].version && row.raw === previous.queried[i].raw);
    if (unchanged) return previous.plain;
    const plain = owner.capture({ version, record });
    memo.set(kind, { queried, plain }); return plain;
  }
  function privateCompleted(context, requestId) {
    const owner = jsonOwner(context), memo = privateMemos(context).completed;
    if (typeof requestId !== 'string' || requestId === '') return undefined;
    const row = context.db.prepare('SELECT * FROM commits WHERE request_id = ?').get(requestId);
    if (row === undefined) { memo.delete(requestId); return undefined; }
    const raw = JSON.stringify(row), prior = memo.get(requestId);
    if (prior?.raw === raw) return prior.plain;
    const plain = owner.capture(completedValue(row)); memo.set(requestId, { raw, plain }); return plain;
  }

  function findCompleted(instanceId, requestId) {
    const context = requireContext(instanceId);
    if (typeof requestId !== 'string' || requestId === '') return undefined;
    const row = context.db
      .prepare('SELECT * FROM commits WHERE request_id = ?')
      .get(requestId);
    if (row === undefined) return undefined;
    return completedView(row, context);
  }

  /**
   * Latest committed turn for this instance (has_turn=1), read-only. This is
   * intentionally only a cursor source: the caller still reads the body through
   * the existing completed/query path. No schema, commit or counter changes.
   */
  function findLatestCompleted(instanceId) {
    return latestCompletedFrom(requireContext(instanceId).db);
  }

  /**
   * 同一 latest-completed SQL 的共用实现：写连接上下文与只读门面共用，**不新造语义**。
   * @param {DatabaseSync} db
   */
  function latestCompletedFrom(db) {
    const row = db
      .prepare('SELECT * FROM commits WHERE has_turn = 1 ORDER BY version DESC LIMIT 1')
      .get();
    return row === undefined ? undefined : completedView(row);
  }

  /**
   * 唯一写入口。**整笔一个事务**：任何一步抛错 → ROLLBACK。
   *
   * @param {Object} request
   * @param {string} request.instanceId
   * @param {string} request.requestId
   * @param {string} [request.input]        本回合输入（用于摘要比对）
   * @param {any} [request.turn]            会话记录
   * @param {any[]} [request.worldRecords]  世界记录（state.mode="none" 时给了就拒）
   * @param {any} [request.proposal]        提案（摘要比对用，可缺省）
   * @param {number} [request.baseVersion]  CAS 期望的 head 版本
   * @returns {import('./memory-store.mjs').CommitReceipt}
   */
  function commit(request) {
    const { instanceId, requestId, input, turn, hasTurn, worldRecords, proposal, baseVersion, execution,
      payloadDigest, executionDigest } = prepareCommit(request);
    const context = requireContext(instanceId);
    if (context.closed) {
      throw new ContractError('instance_closed', `instance "${instanceId}" is closed`);
    }
    if (context.inTransaction) {
      throw new ContractError('store_busy', 'commit() cannot be nested inside another transaction');
    }

    const db = context.db;
    const inputDigest = digestOf({ input });
    const proposalDigest = digestOf({ proposal });
    const turnJson = JSON.stringify(turn);
    const proposalJson = JSON.stringify(proposal);
    const executionJson = JSON.stringify(execution);

    db.exec('BEGIN IMMEDIATE');
    context.inTransaction = true;
    try {
      // ① 身份与 activation：库还在不在、还是不是这个实例 / 这个包
      if (context.closed) {
        throw new ContractError('instance_closed', `instance "${instanceId}" is closed`);
      }
      assertBinding(context.meta, {
        instanceId,
        packageId: context.packageId,
        packageDigest: context.packageDigest
      });

      // ② 已经完成过？直接返回**一字不改**的那份回执；不写任何东西
      const done = db.prepare('SELECT * FROM commits WHERE request_id = ?').get(requestId);
      if (done !== undefined) {
        const mismatch = compareDigests(done, { payloadDigest, executionDigest });
        if (mismatch !== null) {
          throw new ContractError(
            'request_id_conflict',
            `requestId "${requestId}" was already committed with a different payload (${mismatch})`,
            { requestId, field: mismatch }
          );
        }
        db.exec('ROLLBACK');
        context.inTransaction = false;
        // 原样返回：正文与回执必须和第一次**严格相等**
        return JSON.parse(done.receipt_json);
      }

      // ③ 同 ID 的进行中记录：载荷不一致就是冲突
      const pending = db.prepare('SELECT * FROM requests WHERE request_id = ?').get(requestId);
      if (pending !== undefined) {
        const mismatch = compareDigests(pending, { payloadDigest, executionDigest });
        if (mismatch !== null) {
          throw new ContractError(
            'request_id_conflict',
            `requestId "${requestId}" is pending with a different payload (${mismatch})`,
            { requestId, field: mismatch }
          );
        }
      }

      // ④ CAS：head 必须还停在调用方以为的那个版本上
      const head = headVersion(db);
      if (baseVersion !== undefined && baseVersion !== head) {
        throw new ContractError(
          'version_conflict',
          `expected head version ${baseVersion}, found ${head}`,
          { expected: baseVersion, actual: head }
        );
      }

      // ⑤ 全部 JSON 已在写入前校验；数据库中途失败仍必须连 pending 一起回滚。
      const worldJson = serialiseWorldRecords(worldRecords, context.stateMode);
      db.prepare(
        `INSERT INTO requests (request_id, input_digest, proposal_digest, payload_digest, execution_digest, state, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)
         ON CONFLICT(request_id) DO UPDATE SET state = 'pending', completed_at = NULL`
      ).run(requestId, inputDigest, proposalDigest, payloadDigest, executionDigest, now());

      const version = head + 1;
      /** @type {import('./memory-store.mjs').CommitReceipt} */
      const receipt = {
        instanceId,
        requestId,
        version,
        deduplicated: false,
        worldRecordsWritten: worldRecords.length,
        committedAt: now()
      };

      db.prepare(
        `INSERT INTO commits
           (version, request_id, input_digest, proposal_digest, input_text, proposal_json,
            payload_digest, execution_digest, execution_json, has_turn, turn_json, text, receipt_json, world_records_json, committed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        version,
        requestId,
        inputDigest,
        proposalDigest,
        input,
        proposalJson,
        payloadDigest,
        executionDigest,
        executionJson,
        hasTurn ? 1 : 0,
        turnJson,
        typeof turn?.text === 'string' ? turn.text : '',
        JSON.stringify(receipt),
        worldJson,
        receipt.committedAt
      );

      db.prepare("UPDATE requests SET state = 'completed', completed_at = ? WHERE request_id = ?").run(
        receipt.committedAt,
        requestId
      );

      const projectionRegistrationStartedAt=valueProjections.has(context)?performance.now():undefined;
      const expectedProjectionRow=projectionRegistrationStartedAt===undefined?undefined:JSON.stringify(db.prepare('SELECT * FROM commits WHERE version=?').get(version));
      db.exec('COMMIT');
      context.inTransaction = false;
      if(expectedProjectionRow!==undefined){let rows=successfulRows.get(context);if(!rows)successfulRows.set(context,rows=new Map());rows.set(version,expectedProjectionRow);projectionRegistrationCosts.set(context,(projectionRegistrationCosts.get(context)??0)+performance.now()-projectionRegistrationStartedAt);}
      // B follows only original committed rows; readPrefix still verifies actual full SQL raw.
      if(valueProjections.has(context))valueProjections.get(context).committedVersion=version;
      return receipt;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 事务可能已经被 SQLite 自己回滚掉了；这里吞掉回滚本身的错误，
        // 但不能吞掉**原始错误**。
      }
      context.inTransaction = false;
      if (error instanceof ContractError) throw error;
      const failure = new ContractError('commit_failed', `commit for "${requestId}" rolled back: ${error?.message ?? error}`, {
        requestId
      });
      failure.cause = error;
      throw failure;
    }
  }

  /**
   * 持久载荷与宿主执行元数据分别比较，不允许同 ID 改写正文或请求身份。
   *
   * @param {{payload_digest: string, execution_digest: string}} row
   * @param {{payloadDigest: string, executionDigest: string}} incoming
   * @returns {string|null} 不一致的字段名，或 null
   */
  function compareDigests(row, incoming) {
    if (row.payload_digest !== incoming.payloadDigest) return 'payload';
    if (row.execution_digest !== incoming.executionDigest) return 'execution';
    return null;
  }

  /**
   * 世界记录序列化。`state.mode="none"` 的包**根本没有这本账**：
   * 传了记录就拒绝，没传就存 NULL（不是空数组占位）。
   *
   * @param {any[]|undefined} worldRecords
   * @param {string} stateMode
   * @returns {string|null}
   */
  function serialiseWorldRecords(worldRecords, stateMode) {
    if (worldRecords === undefined) return null;
    if (!Array.isArray(worldRecords)) {
      throw new ContractError('commit_invalid', 'worldRecords must be an array');
    }
    if (stateMode === 'none') {
      if (worldRecords.length > 0) {
        throw new ContractError(
          'state_mode_none',
          `this package declares state.mode="none" but the commit carries ${worldRecords.length} world record(s); ` +
            'the single write entry cannot create a ledger the package never declared'
        );
      }
      return null;
    }
    return JSON.stringify(worldRecords);
  }

  /**
   * @param {string} instanceId
   */
  function snapshot(instanceId) {
    return viewOf(requireContext(instanceId));
  }

  /**
   * Read-only historical prefix at a committed version.
   *
   * One parameterized SELECT over commits gives a consistent read view of the
   * ascending prefix. The requested version must exist exactly (except v0,
   * which is the empty prefix); it is never clamped to the current head.
   * JSON/DB errors are propagated as-is.
   *
   * @param {string} instanceId
   * @param {number} version
   */
  function snapshotAt(instanceId, version) {
    const context = requireContext(instanceId);
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
      throw new ContractError('version_invalid', 'version must be a non-negative safe integer');
    }
    const rows = context.db
      .prepare('SELECT version, has_turn, turn_json, world_records_json FROM commits WHERE version <= ? ORDER BY version ASC')
      .all(version);
    if (version > 0 && (rows.length === 0 || Number(rows[rows.length - 1].version) !== version)) {
      throw new ContractError(
        'version_not_found',
        `no committed version ${version} for instance "${instanceId}"`,
        { instanceId, version }
      );
    }
    const turns = [];
    const worldRecords = [];
    for (const row of rows) {
      if (Number(row.has_turn) === 1) turns.push(JSON.parse(row.turn_json));
      if (row.world_records_json !== null && row.world_records_json !== undefined) {
        const parsed = JSON.parse(row.world_records_json);
        if (Array.isArray(parsed)) worldRecords.push(...parsed);
      }
    }
    return readonlyJson({
      instanceId: context.instanceId,
      packageId: context.packageId,
      packageDigest: context.packageDigest,
      hasWorldState: context.stateMode !== 'none',
      version,
      turns,
      worldRecords,
      worldRecordsCount: worldRecords.length
    });
  }

  /**
   * @param {string} instanceId
   */
  function readConversation(instanceId) {
    const context = requireContext(instanceId);
    return readonlyJson(readTurns(context.db));
  }

  /**
   * 只读诊断：完整性检查 + 库文件路径 + 版本。
   * 给 demo / 测试用，**不暴露连接**。
   *
   * @param {string} instanceId
   */
  function inspect(instanceId) {
    const context = requireContext(instanceId);
    const integrity = context.db.prepare('PRAGMA integrity_check').get();
    return readonlyJson({
      instanceId,
      dbPath: context.dbPath,
      stateMode: context.stateMode,
      version: headVersion(context.db),
      commitCount: Number(context.db.prepare('SELECT COUNT(*) AS n FROM commits').get().n),
      requestCount: Number(context.db.prepare('SELECT COUNT(*) AS n FROM requests').get().n),
      journalMode: context.db.prepare('PRAGMA journal_mode').get().journal_mode,
      synchronous: Number(context.db.prepare('PRAGMA synchronous').get().synchronous),
      integrity: integrity?.integrity_check ?? 'unknown'
    });
  }

  /**
   * 关掉一个实例的连接。**测试与进程退出时必须调**（Windows 上不关会锁文件）。
   * @param {string} [instanceId]
   */
  function close(instanceId) {
    const targets = instanceId === undefined ? [...contexts.keys()] : [instanceId];
    for (const id of targets) {
      const context = contexts.get(id);
      if (context === undefined) continue;
      if (!context.closed) {
        context.db.close();
        context.closed = true;
      }
      contexts.delete(id);
    }
    // 只读句柄一并释放；旧调用没有只读上下文，原 close(instanceId) 行为不变。
    const readOnlyTargets = instanceId === undefined ? [...readOnlyContexts.keys()] : [instanceId];
    for (const id of readOnlyTargets) {
      const context = readOnlyContexts.get(id);
      if (context !== undefined && !context.closed) context.view.close();
    }
  }

  /**
   * 某个 requestId 落了几条 commit。幂等判据用它：
   * 同一个 requestId 提交 N 次，这里必须恒为 1。
   *
   * @param {string} instanceId
   * @param {string} requestId
   * @returns {number}
   */
  function commitCountFor(instanceId, requestId) {
    const context = requireContext(instanceId);
    const row = context.db.prepare('SELECT COUNT(*) AS n FROM commits WHERE request_id = ?').get(requestId);
    return Number(row?.n ?? 0);
  }

  function saveSurfaceFrom(db,instanceId) {
    db.exec('BEGIN');
    try {
      const surface={kind:'sqlite',schemaVersion:SCHEMA_VERSION,instanceId,tables:{
        meta:db.prepare('SELECT * FROM meta ORDER BY key').all(),requests:db.prepare('SELECT * FROM requests ORDER BY created_at,request_id').all(),
        commits:db.prepare('SELECT * FROM commits ORDER BY version').all(),checkpoints:db.prepare('SELECT * FROM checkpoints ORDER BY version').all()}};
      db.exec('COMMIT');return readonlyJson(surface);
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function readSaveSurface(instanceId) {return saveSurfaceFrom(requireContext(instanceId).db,instanceId);}

  function copyCommittedPrefix({sourceInstanceId,targetInstanceId,version,requestId,rewriteCommit}={}) {
    assertInstanceId(targetInstanceId);
    if(sourceInstanceId===targetInstanceId||typeof requestId!=='string'||!requestId.trim())
      throw new ContractError('prefix_invalid','prefix requires a new instance and operation requestId');
    const source=requireContext(sourceInstanceId);snapshotAt(sourceInstanceId,version);
    const identity={sourceInstanceId,targetInstanceId,version,requestId};
    const originalRows=source.db.prepare('SELECT * FROM commits WHERE version<=? ORDER BY version').all(version);
    const requestMap=[],prepared=originalRows.map(raw=>{
      const row=completedValue(raw),base={requestId:`prefix:${row.version}:${row.requestId}`,input:row.input,
        ...(row.hasTurn?{turn:row.turn}:{}),worldRecords:row.worldRecords,proposal:row.proposal};
      if(base.turn?.turnId===`turn-${row.version}-${row.requestId}`)base.turn.turnId=`turn-${row.version}-${base.requestId}`;
      const request={...(rewriteCommit?rewriteCommit(base,row):base),instanceId:targetInstanceId,baseVersion:row.version-1,execution:undefined};
      const value=prepareCommit(request);requestMap.push({version:row.version,sourceRequestId:row.requestId,requestId:value.requestId});return {raw,row,value};
    });
    if(new Set(requestMap.map(row=>row.requestId)).size!==requestMap.length)throw new ContractError('prefix_invalid','copied request identities collide');
    const targetExists=existsSync(instanceDbPathOf(root,targetInstanceId));
    openInstance({instanceId:targetInstanceId,packageId:source.packageId,packageDigest:source.packageDigest,stateMode:source.stateMode});
    const target=requireContext(targetInstanceId),db=target.db;
    db.exec('BEGIN IMMEDIATE');target.inTransaction=true;
    try {
      const prior=db.prepare('SELECT value FROM meta WHERE key=?').get('copied_prefix');
      if(prior){const saved=JSON.parse(prior.value);if(JSON.stringify(saved.identity)!==JSON.stringify(identity))throw new ContractError('request_id_conflict','target belongs to another prefix operation');
        db.exec('COMMIT');return saved.result;}
      if(targetExists||headVersion(db)!==0)throw new ContractError('instance_exists','prefix target must be new');
      for(const {raw,row,value} of prepared){
        const receipt={...row.receipt,instanceId:targetInstanceId,requestId:value.requestId};
        db.prepare('INSERT INTO requests VALUES(?,?,?,?,?,?,?,?)').run(value.requestId,raw.input_digest,raw.proposal_digest,value.payloadDigest,value.executionDigest,'completed',raw.committed_at,raw.committed_at);
        db.prepare('INSERT INTO commits VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(row.version,value.requestId,digestOf({input:value.input}),digestOf({proposal:value.proposal}),value.input,
          JSON.stringify(value.proposal),value.payloadDigest,value.executionDigest,'null',value.hasTurn?1:0,JSON.stringify(value.turn),value.turn?.text??'',JSON.stringify(receipt),
          serialiseWorldRecords(value.worldRecords,target.stateMode),raw.committed_at);
      }
      for(const row of source.db.prepare('SELECT * FROM checkpoints WHERE version<=? ORDER BY version').all(version))
        db.prepare('INSERT INTO checkpoints VALUES(?,?,?)').run(row.version,row.created_at,row.state_json);
      const result={...identity,requestMap},provenance={identity,result,originalReceipts:originalRows.map(raw=>({requestId:raw.request_id,receipt:JSON.parse(raw.receipt_json),
        execution:JSON.parse(raw.execution_json),payloadDigest:raw.payload_digest,executionDigest:raw.execution_digest}))};
      db.prepare('INSERT INTO meta VALUES(?,?)').run('copied_prefix',JSON.stringify(provenance));
      db.exec('COMMIT');return result;
    }catch(error){db.exec('ROLLBACK');throw error;}finally{target.inTransaction=false;}
  }

  const ownedStore={
    readSaveSurface,copyCommittedPrefix,
    readPrefixProvenance(instanceId){const row=requireContext(instanceId).db.prepare('SELECT value FROM meta WHERE key=?').get('copied_prefix');return row?readonlyJson(JSON.parse(row.value)):null;},
    readCopiedPrefix(sourceInstanceId,targetInstanceId){
      const source=requireContext(sourceInstanceId),file=instanceDbPathOf(root,targetInstanceId);
      if(!existsSync(file))return null;
      const db=openSqlite(file,{readOnly:true});
      try{readExistingMeta(db,{instanceId:targetInstanceId,packageId:source.packageId,packageDigest:source.packageDigest});
        db.exec('BEGIN');
        const row=db.prepare('SELECT value FROM meta WHERE key=?').get('copied_prefix');
        const result=row?readonlyJson({...JSON.parse(row.value),headVersion:headVersion(db),worldRecords:readWorldRecords(db)}):null;
        db.exec('COMMIT');return result;
      }finally{db.close();}
    },
    kind: 'sqlite',
    dataRoot: root,
    openInstance,
    /** 真实只读入口（R2 latest 游标/公开投影）：不建目录/文件/schema，不设写 PRAGMA。 */
    openInstanceReadOnly,
    getInstance(instanceId) {
      const context = contexts.get(instanceId);
      return context === undefined ? undefined : viewOf(context);
    },
    snapshot,
    snapshotAt,
    readRecordHead,
    commit,
    findCompleted,
    findLatestCompleted,
    /** 同宿主不同 store 句柄对同一物理数据库共享执行门。 */
    executionIdentity: (instanceId) => requireContext(instanceId).executionIdentity,
    commitCountFor,
    readConversation,
    /** 与聊天投影独立，直接读取已提交权威 records。 */
    readRecords: (instanceId) => { const context = requireContext(instanceId); return jsonOwner(context).view(readWorldRecords(context.db)); },
    getReadonlyJsonWitness(instanceId) {
      const context = requireContext(instanceId), owner = jsonOwner(context);
      return Object.freeze({
        getPreparationCostMs: () => owner.getPreparationCostMs() + (valueProjections.get(context)?.owner.getPreparationCostMs() ?? 0) + (projectionRegistrationCosts.get(context) ?? 0),
        read(view) { jsonOwner(context); return owner.read(view); },
        readPrefix(baseVersion) {
          projection(context);this.assertCommittedPrefix(); const row=valueProjections.get(context);
          if(row.prefix.version!==baseVersion)throw new ContractError('MEMORY_SOURCE_CHANGED','private SQL prefix base changed');
          for(const value of row.values)owner.retainIsolated(value,row.owner);
          return owner.retainIsolated(row.prefix,row.owner);
        },
        readHead(kind) { if(valueProjections.has(context)) {
          this.assertCommittedPrefix(); const row=valueProjections.get(context);
          return owner.retainIsolated(row.owner.head(row.prefix,kind),row.owner);
        } return privateHead(context, kind); },
        assertCommittedPrefix() {
          const memo = privateMemos(context); // current physical DB/context generation, not public metadata
          const sqlRows = context.db.prepare('SELECT * FROM commits ORDER BY version ASC').all(), rows = sqlRows.map(row => JSON.stringify(row));
          if (memo.prefix && (rows.length < memo.prefix.length || memo.prefix.some((raw, i) => rows[i] !== raw)))
            throw new ContractError('MEMORY_SOURCE_RECEIPT', 'original SQLite full committed prefix changed');
          memo.prefix = rows;
          if(valueProjections.has(context))projectPrefix(context, sqlRows);
        },
        findCompleted(requestId) { if(valueProjections.has(context)) {
          this.assertCommittedPrefix(); const row=valueProjections.get(context),value=row.byId.get(requestId);
          return value===undefined?undefined:owner.retainIsolated(value,row.owner);
        } return privateCompleted(context, requestId); },
      });
    },
    inspect,
    listInstances: () => [...contexts.keys()],
    dbPathOf: (instanceId) => instanceDbPathOf(root, instanceId),
    countWorldRecords: (instanceId) => snapshot(instanceId).worldRecordsCount,
    countTurns: (instanceId) => snapshot(instanceId).turns.length,
    close
  };
  const store = useDshStorage
    ? registerOriginalBackend('living_world', { world: ownedStore, close: async () => ownedStore.close() }).get('living_world').world
    : ownedStore;
  return registerStoreContext(store,instanceId=>{const context=requireContext(instanceId),generation=Object.freeze({});return Object.freeze({ownerGeneration:generation,executionIdentity:context.executionIdentity,assertSameContext(){jsonOwner(context);if(requireContext(instanceId)!==context)throw new ContractError('instance_closed','store context generation changed');return true;}});});
}
