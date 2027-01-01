import {registerStoreContext} from './store-context-owner.mjs';
import {createCommittedValueProjectionOwner} from './committed-value-projection.mjs';
/**
 * harness-v1 / memory-store.mjs
 *
 * H1 的内存版 store。同进程可继续（同一 store 里第二次 runTurn 能看到上一次的提交）。
 *
 * 两本账必须分开：
 *   - **会话记录（turns）**：这个实例说过什么。每个实例一本，纯角色卡也有。
 *   - **世界记录（worldRecords）**：权威世界状态。`state.mode = "none"` 的包**根本没有这本账**，
 *     所以 worldRecords 恒为 0，这不是「空数组占位」，是「这本账不存在」。
 *
 * 唯一写入口是 commit()。幂等（同一 requestId 只记一次，返回同一回执）、
 * 版本连续（每次 +1，不跳号）。
 *
 * ── H1-R1 返修（缺陷 A / B）──────────────────────────────────
 *
 * 这个模块过去有两个口子能把「唯一写入口」变成摆设：
 *
 *   A. snapshot() 是浅拷贝：`snap.turns[0].text = '篡改'` 会改到内部元素。
 *   B. getInstance() 直接交出内部活对象：改 version、改 hasWorldState、往
 *      worldRecords 里 push，全部生效，commit 完全被绕过。
 *
 * 现在**所有对外出口**（openInstance / getInstance / snapshot / readConversation）
 * 一律返回 `readonlyJson(...)`（严格 JSON 深拷贝 + 只读 Proxy）：既与原账本彻底断开，
 * 写入时也会当场抛 `ContractError('store_readonly')`。内部账本只在闭包里，拿不到。
 */

import { ContractError } from './contracts.mjs';
import { cloneJson, prepareCommit, readonlyJson, createReadonlyJsonWitnessOwner } from './execution-coordinator.mjs';

/**
 * @typedef {Object} CommitReceipt
 * @property {string} instanceId
 * @property {string} requestId
 * @property {number} version        提交后的版本号（从 1 开始）
 * @property {boolean} deduplicated  首次回执固定为 false；重放不改写回执
 * @property {number} worldRecordsWritten  本次实际写入的世界记录条数
 * @property {number} committedAt
 */

/**
 * @typedef {Object} InstanceRecord
 * @property {string} instanceId
 * @property {string} packageId
 * @property {string} packageDigest
 * @property {boolean} hasWorldState
 * @property {number} version
 * @property {number} createdAt
 * @property {any[]} turns
 * @property {any[]} worldRecords
 */

export function createMemoryStore() {
  /** 内部账本。**没有**任何导出能拿到它本身。 @type {Map<string, InstanceRecord>} */
  const instances = new Map();
  /** JSON 元组键避免实例名和请求名中的分隔符相互碰撞。 */
  const completed = new Map();
  const copiedPrefixes = new Map();
  const jsonWitnessOwners = new Map();
  const verifiedCompletedOriginals = new WeakSet();
  const verifiedRegistrationCosts = new Map();
  const privateHeadViews = new WeakMap();
  const privatePrefixes = new Map();
  const valueProjections = new Map();
  function projection(instanceId) {
    const context=jsonOwner(instanceId);
    if (!valueProjections.has(instanceId)) valueProjections.set(instanceId,{ context, values:[], byId:new Map(), raw:[], owner:createCommittedValueProjectionOwner({
      instanceId,executionIdentity:ownedStore,packageId:requireInstance(instanceId).packageId,packageDigest:requireInstance(instanceId).packageDigest,
      assertCurrent(){ if(jsonOwner(instanceId)!==context)throw new ContractError('instance_closed','committed projection context changed'); } }) });
    const row=valueProjections.get(instanceId);if(row.context!==context)throw new ContractError('instance_closed','committed projection context changed');return row;
  }
  function projectPrefix(instanceId) {
    const instance=requireInstance(instanceId),row=projection(instanceId);
    const actual=[...completed.values()].filter(value=>value.receipt.instanceId===instanceId).sort((a,b)=>a.version-b.version);
    if(actual.length<row.raw.length||row.raw.some((value,i)=>actual[i]!==value))throw new ContractError('MEMORY_SOURCE_RECEIPT','original memory projection prefix changed');
    for(const value of actual.slice(row.raw.length)){const plain=row.owner.project(value);row.values.push(plain);row.byId.set(plain.requestId,plain);row.raw.push(value);}
    if(row.prefix?.version!==instance.version)row.prefix=row.owner.prefix(row.values);
    return {row,prefix:row.prefix};
  }
  function jsonOwner(instanceId) {
    requireInstance(instanceId);
    if (!jsonWitnessOwners.has(instanceId)) jsonWitnessOwners.set(instanceId,
      createReadonlyJsonWitnessOwner({ isVerifiedOriginal: value => verifiedCompletedOriginals.has(value) }));
    return jsonWitnessOwners.get(instanceId);
  }

  /**
   * 唯一的读出口：深拷贝 + 深冻结 + 只读 Proxy。调用方拿到的是**另一份数据**，
   * 改它既不会影响账本，也会当场抛 `ContractError('store_readonly')`。
   *
   * @param {InstanceRecord} record
   */
  function viewOf(record) {
    return jsonOwner(record.instanceId).view({
      instanceId: record.instanceId,
      packageId: record.packageId,
      packageDigest: record.packageDigest,
      hasWorldState: record.hasWorldState,
      version: record.version,
      createdAt: record.createdAt,
      turns: record.turns,
      worldRecords: record.worldRecords,
      worldRecordsCount: record.worldRecords.length
    });
  }

  /**
   * Read-only historical prefix at a committed version.
   *
   * The version is the requested commit version (not a fold result). Turns and
   * world records are the ascending commit prefix up to that version. The
   * returned object is a deep-copied readonly view; later commits do not mutate
   * an earlier projection.
   *
   * @param {string} instanceId
   * @param {number} version
   */
  function snapshotAt(instanceId, version) {
    const record = requireInstance(instanceId);
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
      throw new ContractError('version_invalid', 'version must be a non-negative safe integer');
    }
    const rows = [...completed.values()]
      .filter((row) => row.receipt !== null && row.receipt.instanceId === instanceId
        && Number.isSafeInteger(row.version) && row.version <= version)
      .sort((left, right) => left.version - right.version);
    if (version > 0 && (rows.length === 0 || rows[rows.length - 1].version !== version)) {
      throw new ContractError(
        'version_not_found',
        `no committed version ${version} for instance "${instanceId}"`,
        { instanceId, version }
      );
    }
    const turns = [];
    const worldRecords = [];
    for (const row of rows) {
      // Missing turn is not appended; an explicit null turn is preserved.
      if (row.hasTurn === true) turns.push(row.turn);
      if (Array.isArray(row.worldRecords)) worldRecords.push(...row.worldRecords);
    }
    return readonlyJson({
      instanceId: record.instanceId,
      packageId: record.packageId,
      packageDigest: record.packageDigest,
      hasWorldState: record.hasWorldState,
      version,
      turns,
      worldRecords,
      worldRecordsCount: worldRecords.length
    });
  }

  /**
   * 开（或取回）一个实例。返回**只读视图**，不是内部账本。
   *
   * @param {{instanceId: string, packageId: string, packageDigest: string, stateMode?: 'none'}} options
   */
  function openInstance({ instanceId, packageId, packageDigest, stateMode = 'none' }) {
    if (typeof instanceId !== 'string' || instanceId.trim() === '') {
      throw new ContractError('instance_invalid', 'instance id must be a non-empty string');
    }
    const existing = instances.get(instanceId);
    if (existing) {
      if (existing.packageId !== packageId) {
        throw new ContractError(
          'instance_package_conflict',
          `instance "${instanceId}" already belongs to package "${existing.packageId}", not "${packageId}"`
        );
      }
      return viewOf(existing);
    }
    /** @type {InstanceRecord} */
    const record = {
      instanceId,
      packageId,
      packageDigest,
      hasWorldState: stateMode !== 'none',
      version: 0,
      createdAt: Date.now(),
      turns: [],
      // 没有声明状态就没有这本账；这里保持 0，且 commit 永远不会往里写
      worldRecords: []
    };
    instances.set(instanceId, record);
    return viewOf(record);
  }

  /**
   * @param {string} instanceId
   * @returns {InstanceRecord} 内部活对象——**只在闭包里用，不对外返回**
   */
  function requireInstance(instanceId) {
    const record = instances.get(instanceId);
    if (record === undefined) {
      throw new ContractError('instance_not_found', `no open instance "${instanceId}"`);
    }
    return record;
  }

  /**
   * 唯一写入口。
   *
   * @param {Object} request
   * @param {string} request.instanceId
   * @param {string} request.requestId   幂等键；同一 requestId 重复提交只记一次
   * @param {any} [request.turn]         会话记录（可缺省）
   * @param {string} [request.input]     本回合输入（缺省从 turn.input 取值，参与完整摘要）
   * @param {any[]} [request.worldRecords] 世界记录；`state.mode="none"` 时传了也拒绝
   * @returns {CommitReceipt}
   */
  function commit(request) {
    // 必须在查重和修改账本之前完整验证、复制全部持久载荷。
    const prepared = prepareCommit(request);
    const { instanceId, requestId, input, turn, hasTurn, worldRecords, proposal, baseVersion, execution,
      payloadDigest, executionDigest } = prepared;
    const instance = requireInstance(instanceId);
    const key = JSON.stringify([instanceId, requestId]);
    const prior = completed.get(key);
    if (prior !== undefined) {
      if (prior.payloadDigest !== payloadDigest || prior.executionDigest !== executionDigest) {
        throw new ContractError(
          'request_id_conflict',
          `requestId "${requestId}" was already committed with a different payload`,
          { requestId }
        );
      }
      return cloneJson(prior.receipt);
    }
    if (baseVersion !== undefined && baseVersion !== instance.version) {
      throw new ContractError('version_conflict', `expected head version ${baseVersion}, found ${instance.version}`, {
        expected: baseVersion, actual: instance.version
      });
    }
    if (instance.hasWorldState === false && worldRecords.length > 0) {
      throw new ContractError(
        'state_mode_none',
        `package "${instance.packageId}" declares state.mode="none" but the commit carries ${worldRecords.length} world record(s); ` +
          'the single write entry cannot create a ledger the package never declared'
      );
    }

    /** @type {CommitReceipt} */
    const receipt = {
      instanceId,
      requestId,
      version: instance.version + 1,
      deduplicated: false,
      worldRecordsWritten: instance.hasWorldState ? worldRecords.length : 0,
      committedAt: Date.now()
    };
    const recorded = {
      requestId,
      version: receipt.version,
      input,
      text: typeof turn?.text === 'string' ? turn.text : '',
      turn,
      hasTurn,
      worldRecords,
      proposal,
      requestFingerprint: execution?.fingerprint ?? null,
      writeMode: execution?.writeMode ?? null,
      payloadDigest,
      executionDigest,
      receipt,
      committedAt: receipt.committedAt
    };
    // 所有可能失败的复制在写入前完成；随后仅替换本实例账本和完成记录。
    const next = {
      ...instance,
      version: receipt.version,
      // 缺省 turn 的宿主提交仅推进提交账本，不制造空会话。
      turns: hasTurn ? [...instance.turns, turn] : instance.turns,
      worldRecords: instance.hasWorldState ? [...instance.worldRecords, ...worldRecords] : instance.worldRecords
    };
    const result = cloneJson(receipt);
    instances.set(instanceId, next);
    completed.set(key, recorded);
    // B: only an already-used private projection follows original successful commits.
    if(valueProjections.has(instanceId)) valueProjections.get(instanceId).committedVersion=receipt.version;
    // Prepared fields are strictly validated/isolated by prepareCommit; only fixed host fields were added.
    // Non-finite host clock/counter values keep the original strict capture rejection path.
    if ([receipt.version, receipt.worldRecordsWritten, receipt.committedAt].every(Number.isFinite)) {
      const startedAt = performance.now();
      verifiedCompletedOriginals.add(recorded);
      for (const record of worldRecords) if (record !== null && typeof record === 'object') verifiedCompletedOriginals.add(record);
      // Registration before memory read is charged via the original cumulative per-instance getter.
      verifiedRegistrationCosts.set(instanceId, (verifiedRegistrationCosts.get(instanceId) ?? 0) + performance.now() - startedAt);
    }
    return result;
  }

  /**
   * **执行前**幂等查询：这个 requestId 是不是已经完成过。
   * 命中就直接返回那次的结果，不再调 backend / 工具。
   *
   * @param {string} instanceId
   * @param {string} requestId
   */
  function privateHead(instanceId, kind) {
    const instance = requireInstance(instanceId); // actual current object each call, not a head/count guess
    if (typeof kind !== 'string' || kind.trim() === '')
      throw new ContractError('record_kind_invalid', 'record kind must be a non-empty string');
    let heads = privateHeadViews.get(instance);
    if (!heads) privateHeadViews.set(instance, heads = new Map());
    if (!heads.has(kind)) {
      let record = null;
      for (let i = instance.worldRecords.length - 1; i >= 0; i--) if (instance.worldRecords[i]?.kind === kind) {
        record = instance.worldRecords[i]; break;
      }
      const head = { version: instance.version, record };
      if (Number.isFinite(instance.version) && (record === null || verifiedCompletedOriginals.has(record))) {
        const startedAt = performance.now(); verifiedCompletedOriginals.add(head);
        verifiedRegistrationCosts.set(instanceId, (verifiedRegistrationCosts.get(instanceId) ?? 0) + performance.now() - startedAt);
      }
      heads.set(kind, jsonOwner(instanceId).capture(head));
    }
    return heads.get(kind);
  }

  function findCompleted(instanceId, requestId) {
    if (typeof requestId !== 'string' || requestId === '') return undefined;
    const recorded = completed.get(JSON.stringify([instanceId, requestId]));
    return recorded === undefined ? undefined : jsonOwner(instanceId).view(recorded);
  }

  /** Same committed head, last record of the selected kind; no history export. */
  function readRecordHead(instanceId, kind) {
    const instance = requireInstance(instanceId);
    if (typeof kind !== 'string' || kind.trim() === '') {
      throw new ContractError('record_kind_invalid', 'record kind must be a non-empty string');
    }
    for (let index = instance.worldRecords.length - 1; index >= 0; index--) {
      const record = instance.worldRecords[index];
      if (record?.kind === kind) return jsonOwner(instanceId).view({ version: instance.version, record });
    }
    return jsonOwner(instanceId).view({ version: instance.version, record: null });
  }

  function readSaveSurface(instanceId) {
    const instance=requireInstance(instanceId);
    return readonlyJson({kind:'memory',instance,completed:[...completed.values()].filter(row=>row.receipt.instanceId===instanceId).sort((a,b)=>a.version-b.version),
      prefix:copiedPrefixes.get(instanceId)??null});
  }

  // 新实例发行；不改变 commit/replay 或原实例账本。
  function copyCommittedPrefix({sourceInstanceId,targetInstanceId,version,requestId,rewriteCommit}={}) {
    if(sourceInstanceId===targetInstanceId||typeof requestId!=='string'||!requestId.trim())
      throw new ContractError('prefix_invalid','prefix requires a new instance and operation requestId');
    const source=requireInstance(sourceInstanceId);snapshotAt(sourceInstanceId,version);
    const identity={sourceInstanceId,targetInstanceId,version,requestId};
    const prior=copiedPrefixes.get(targetInstanceId);
    if(prior){if(JSON.stringify(prior.identity)!==JSON.stringify(identity))throw new ContractError('request_id_conflict','target belongs to another prefix operation');return cloneJson(prior.result);}
    if(instances.has(targetInstanceId))throw new ContractError('instance_exists','prefix target must be new');
    if(typeof targetInstanceId!=='string'||!targetInstanceId.trim())throw new ContractError('instance_invalid','target instance id required');
    const originals=[...completed.values()].filter(row=>row.receipt.instanceId===sourceInstanceId&&row.version<=version).sort((a,b)=>a.version-b.version);
    const requestMap=[],rows=originals.map(row=>{
      const base={requestId:`prefix:${row.version}:${row.requestId}`,input:row.input,...(row.hasTurn?{turn:cloneJson(row.turn)}:{}),
        worldRecords:cloneJson(row.worldRecords),proposal:cloneJson(row.proposal)};
      if(base.turn?.turnId===`turn-${row.version}-${row.requestId}`)base.turn.turnId=`turn-${row.version}-${base.requestId}`;
      const request={...(rewriteCommit?rewriteCommit(base,cloneJson(row)):base),instanceId:targetInstanceId,baseVersion:row.version-1,execution:undefined};
      const prepared=prepareCommit(request);requestMap.push({version:row.version,sourceRequestId:row.requestId,requestId:prepared.requestId});
      if(!source.hasWorldState&&prepared.worldRecords.length)throw new ContractError('state_mode_none','prefix cannot create an undeclared world ledger');
      const receipt={...cloneJson(row.receipt),instanceId:targetInstanceId,requestId:prepared.requestId};
      return {requestId:prepared.requestId,version:row.version,input:prepared.input,text:prepared.turn?.text??'',turn:prepared.turn,hasTurn:prepared.hasTurn,
        worldRecords:prepared.worldRecords,proposal:prepared.proposal,payloadDigest:prepared.payloadDigest,executionDigest:prepared.executionDigest,
        requestFingerprint:null,writeMode:null,receipt,committedAt:row.committedAt};
    });
    if(new Set(rows.map(row=>row.requestId)).size!==rows.length)throw new ContractError('prefix_invalid','copied request identities collide');
    const result={...identity,requestMap};
    const provenance={identity,result,originalReceipts:originals.map(row=>({requestId:row.requestId,receipt:row.receipt,
      requestFingerprint:row.requestFingerprint,writeMode:row.writeMode,payloadDigest:row.payloadDigest,executionDigest:row.executionDigest}))};
    const target={...source,instanceId:targetInstanceId,version,createdAt:Date.now(),turns:rows.filter(row=>row.hasTurn).map(row=>row.turn),worldRecords:rows.flatMap(row=>row.worldRecords)};
    // 以下发布点前所有JSON/prepare可能失败的工作已经完成。
    instances.set(targetInstanceId,target);copiedPrefixes.set(targetInstanceId,cloneJson(provenance));
    for(const row of rows){completed.set(JSON.stringify([targetInstanceId,row.requestId]),row);verifiedCompletedOriginals.add(row);
      for(const record of row.worldRecords)if(record&&typeof record==='object')verifiedCompletedOriginals.add(record);}
    return cloneJson(result);
  }

  const ownedStore={
    readSaveSurface,copyCommittedPrefix,
    readPrefixProvenance(instanceId){requireInstance(instanceId);return readonlyJson(copiedPrefixes.get(instanceId)??null);},
    readCopiedPrefix(sourceInstanceId,targetInstanceId){
      requireInstance(sourceInstanceId);const target=requireInstance(targetInstanceId),prefix=copiedPrefixes.get(targetInstanceId);
      return prefix?readonlyJson({...prefix,headVersion:target.version,worldRecords:target.worldRecords}):null;
    },
    openInstance,

    /**
     * 只读视图（不是「已移除」，而是「拿不到活对象」）。
     * 保留这个名字是为了不打断调用方；语义与 snapshot 一致。
     *
     * @param {string} instanceId
     * @returns {Readonly<ReturnType<typeof viewOf>>|undefined}
     */
    getInstance: (instanceId) => {
      const record = instances.get(instanceId);
      return record === undefined ? undefined : viewOf(record);
    },

    listInstances: () => [...instances.keys()],

    commit,

    /** **执行前**幂等查询：这个 requestId 是否已提交过（只读） */
    findCompleted,

    /** Read-only current version and last selected record from the same head. */
    readRecordHead,

    /** 只读快照（深拷贝 + 只读 Proxy） */
    snapshot: (instanceId) => viewOf(requireInstance(instanceId)),

    /** 只读历史前缀：指定已提交 version 的 turns/records（不是 fold）。 */
    snapshotAt,

    /**
     * 已提交的会话记录，按时间顺序。深拷贝 + 只读视图。
     * 这是给「一回合能看见之前几回合」用的读口——它**不是**写口。
     *
     * @param {string} instanceId
     * @returns {Readonly<any[]>}
     */
    readConversation: (instanceId) => readonlyJson(requireInstance(instanceId).turns),

    /** 与会话独立的权威记录读口。 */
    readRecords: (instanceId) => jsonOwner(instanceId).view(requireInstance(instanceId).worldRecords),
    // Host-private: never copied into entry api or model/browser fields.
    getReadonlyJsonWitness(instanceId) {
      const owner = jsonOwner(instanceId);
      return Object.freeze({
        getPreparationCostMs: () => owner.getPreparationCostMs() + (verifiedRegistrationCosts.get(instanceId) ?? 0) + (valueProjections.get(instanceId)?.owner.getPreparationCostMs() ?? 0),
        read(view) { requireInstance(instanceId); return owner.read(view); },
        readPrefix(baseVersion) {
          this.assertCommittedPrefix(); const {row,prefix}=projectPrefix(instanceId);
          if(prefix.version!==baseVersion)throw new ContractError('MEMORY_SOURCE_CHANGED','private prefix base changed');
          for(const value of row.values)owner.retainIsolated(value,row.owner);
          return owner.retainIsolated(prefix,row.owner);
        },
        readHead(kind) { if(valueProjections.has(instanceId)) {
          const {row,prefix}=projectPrefix(instanceId);
          return owner.retainIsolated(row.owner.head(prefix,kind),row.owner);
        } return privateHead(instanceId, kind); },
        assertCommittedPrefix() {
          const records = requireInstance(instanceId).worldRecords, prior = privatePrefixes.get(instanceId) ?? [];
          if (records.length < prior.length || prior.some((record, i) => records[i] !== record))
            throw new ContractError('MEMORY_SOURCE_RECEIPT', 'original immutable store committed prefix changed');
          // Original commit isolates each record and only replaces the instance; public callers never own these objects.
          privatePrefixes.set(instanceId, [...records]);
        },
        findCompleted(requestId) {
          requireInstance(instanceId);
          if (typeof requestId !== 'string' || requestId === '') return undefined;
          if(valueProjections.has(instanceId)){const {row}=projectPrefix(instanceId);const value=row.byId.get(requestId);return value===undefined?undefined:owner.retainIsolated(value,row.owner);}
          const recorded = completed.get(JSON.stringify([instanceId, requestId]));
          return recorded === undefined ? undefined : owner.capture(recorded);
        },
      });
    },

    /** 计数（判据用；不需要整份快照时用它） */
    countWorldRecords: (instanceId) => requireInstance(instanceId).worldRecords.length,
    countTurns: (instanceId) => requireInstance(instanceId).turns.length
  };
  return registerStoreContext(ownedStore,instanceId=>{const context=jsonOwner(instanceId),generation=Object.freeze({});return Object.freeze({ownerGeneration:generation,executionIdentity:ownedStore,assertSameContext(){if(jsonOwner(instanceId)!==context)throw new ContractError('instance_closed','store context generation changed');return true;}});});
}
