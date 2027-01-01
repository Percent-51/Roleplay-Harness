/**
 * harness-v1 / host-bridge.mjs
 *
 * headless 宿主桥（V3-05.bridge-core）：把 typed 客户端事件路由到**已绑定的实例**，
 * 维护每个 activation 的本地草稿/视图，并在宿主明确授予时委派普通 runTurn。
 *
 * 明确的边界：
 *   - 不是浏览器 origin/window/MessagePort 隔离；本轮没有跨端通道，客户端也不能自报身份；
 *   - 不接管世界状态：不自造 proposal、不直调 store.commit、不把草稿升级成行动；
 *   - 不开放公共 `CAPABILITIES.ui`，不接 `runtime.dispatchEvent` 的 UI 分支；
 *   - `game.command` / `interaction.reply` 仍显式 `capability_unavailable`（V3-08/09 未实现）。
 *
 * 复用 `protocol-v3@1` 的 `assertClientEvent` / `assertBoundContext` / `assertBridgeReceipt`，
 * 不新增另一套桥协议。
 */

import { ContractError } from './contracts.mjs';
import { cloneJson } from './execution-coordinator.mjs';
import { assertBridgeReceipt, assertBoundContext, assertClientEvent } from './protocol-v3.mjs';

export const HOST_BRIDGE_CONTRACT = 'host-bridge@1';

const SUBMIT_GRANTS = new Set(['none', 'commit', 'execute-only']);
/** 宿主/包在真正执行前就会拒绝的错误码：归类成 rejected，不谎称"执行失败"。 */
const PRE_EXECUTION_CODES = new Set(['version_conflict', 'request_id_conflict', 'instance_busy']);

/**
 * @param {{now?: () => number, onEvent?: (event: Object) => void}} [options]
 */
export function createHostBridge({ now = () => Date.now(), onEvent = () => {} } = {}) {
  /** @type {Map<string, Object>} */
  const channels = new Map();
  /** instanceId → activation epoch（宿主失效旧 activation 时 +1）。 */
  const epochs = new Map();
  let channelSequence = 0;
  let closed = false;

  function assertBridgeOpen() {
    if (closed) throw new ContractError('bridge_closed', 'this host bridge is closed');
  }

  function epochOf(instanceId) {
    return epochs.get(instanceId) ?? 0;
  }

  /** 宿主让某个实例的旧 activation 失效；返回新 epoch。 */
  function invalidateActivation(instanceId) {
    assertBridgeOpen();
    if (typeof instanceId !== 'string' || instanceId.trim() === '') {
      throw new ContractError('binding_mismatch', 'invalidateActivation requires an instance id', { field: 'instanceId' });
    }
    const next = epochOf(instanceId) + 1;
    epochs.set(instanceId, next);
    onEvent({ type: 'bridge.epoch', instanceId, activationEpoch: next });
    return next;
  }

  function bindingMismatch(field, expected, actual) {
    return new ContractError(
      'binding_mismatch',
      `activation binding "${field}" does not match the host value: expected ${String(expected)}, received ${String(actual)}`,
      { field, expected, actual }
    );
  }

  function inspectRuntime(runtime) {
    let inspected;
    try {
      inspected = runtime.inspect();
    } catch (error) {
      const wrapped = new ContractError('runtime_invalid', `host runtime cannot be inspected: ${error?.message ?? error}`);
      wrapped.cause = error;
      throw wrapped;
    }
    if (inspected === null || typeof inspected !== 'object') {
      throw new ContractError('runtime_invalid', 'host runtime.inspect() must return an object');
    }
    return inspected;
  }

  function currentVersion(runtime) {
    const version = inspectRuntime(runtime)?.store?.version;
    if (!Number.isSafeInteger(version) || version < 0) {
      throw new ContractError('runtime_invalid', 'host runtime does not expose a non-negative store version');
    }
    return version;
  }

  /** 读取 runtime 暴露的身份摘要；缺失/空/格式不合法一律 runtime_invalid（不并进 binding_mismatch）。 */
  function readIdentityDigest(inspected, field, errorField) {
    const value = inspected?.[field];
    if (typeof value !== 'string' || value === '' || !/^sha256:[0-9a-f]{64}$/.test(value)) {
      throw new ContractError(
        'runtime_invalid',
        `host runtime does not expose a valid ${field}`,
        { field: errorField }
      );
    }
    return value;
  }

  /** 五项绑定现值核对（open 时用 binding.baseVersion；每次事件用通道 seenVersion）。 */
  function assertBindingValues({ binding, runtime, pkg, seenVersion, versionMismatchCode = 'binding_mismatch' }) {
    if (!binding || typeof binding !== 'object') throw bindingMismatch('instanceId', runtime.instanceId, null);
    if (binding.instanceId !== runtime.instanceId) {
      throw bindingMismatch('instanceId', runtime.instanceId, binding.instanceId);
    }
    // 同一份 inspect 结果用于本次身份/版本判定。
    const inspected = inspectRuntime(runtime);
    const runtimeDigest = readIdentityDigest(inspected, 'digest', 'packageDigest');
    const runtimeProfile = readIdentityDigest(inspected, 'executionProfileDigest', 'executionProfileDigest');
    // 包身份必须核到 runtime **实际装载**的那一份：binding 与传入 package 自洽还不够。
    if (binding.packageDigest !== runtimeDigest) {
      throw bindingMismatch('packageDigest', runtimeDigest, binding.packageDigest);
    }
    if (!pkg || typeof pkg.digest !== 'string') {
      throw new ContractError('binding_mismatch', 'activation requires the loaded package', { field: 'packageDigest' });
    }
    if (binding.packageDigest !== pkg.digest) {
      throw bindingMismatch('packageDigest', pkg.digest, binding.packageDigest);
    }
    // 画像同样以 runtime 实际装载值为基准：伪造 {package+binding} 的画像不能打开通道。
    if (binding.executionProfileDigest !== runtimeProfile) {
      throw bindingMismatch('executionProfileDigest', runtimeProfile, binding.executionProfileDigest);
    }
    if (binding.executionProfileDigest !== pkg.executionProfileDigest) {
      throw bindingMismatch('executionProfileDigest', pkg.executionProfileDigest, binding.executionProfileDigest);
    }
    const epoch = epochOf(binding.instanceId);
    if (binding.activationEpoch !== epoch) {
      throw bindingMismatch('activationEpoch', epoch, binding.activationEpoch);
    }
    const version = inspected?.store?.version;
    if (!Number.isSafeInteger(version) || version < 0) {
      throw new ContractError('runtime_invalid', 'host runtime does not expose a non-negative store version');
    }
    if (seenVersion !== version) {
      if (versionMismatchCode === 'binding_mismatch') {
        throw bindingMismatch('baseVersion', version, seenVersion);
      }
      throw new ContractError(
        'version_conflict',
        `activation is bound to version ${String(seenVersion)} but the host is at ${String(version)}`,
        { field: 'baseVersion', expected: version, actual: seenVersion }
      );
    }
  }

  function requireRuntime(runtime) {
    if (runtime === null || runtime === undefined || typeof runtime !== 'object' ||
        typeof runtime.runTurn !== 'function' || typeof runtime.inspect !== 'function' ||
        typeof runtime.findCompleted !== 'function' || typeof runtime.renderCommitted !== 'function') {
      throw new ContractError(
        'runtime_invalid',
        'openActivation requires an opened instance handle (runTurn / inspect / findCompleted / renderCommitted)'
      );
    }
    if (typeof runtime.instanceId !== 'string' || runtime.instanceId.trim() === '') {
      throw new ContractError('runtime_invalid', 'opened instance handle has no instanceId');
    }
  }

  /**
   * 由测试宿主创建一条 activation 通道。
   *
   * @param {Object} options
   * @param {Object} options.runtime  已打开实例句柄
   * @param {Object} options.package  正式 loader 结果
   * @param {Object} options.binding  宿主捕获的 BoundContext
   * @param {{submit?: 'none'|'commit'|'execute-only'}} [options.grants]
   * @param {() => Object} [options.projection] 只提供显式公开字段
   * @param {{read: Function}} [options.resources] 声明资源读取器
   */
  function openActivation({ runtime, package: pkg, binding, grants = {}, projection = () => ({}), resources = null } = {}) {
    assertBridgeOpen();
    requireRuntime(runtime);
    // 形状由正式协议校验器负责（多余/缺失字段、摘要格式、非负整数）。
    const bound = assertBoundContext(binding);
    assertBindingValues({ binding: bound, runtime, pkg, seenVersion: bound.baseVersion });

    const submitGrant = grants?.submit ?? 'none';
    if (!SUBMIT_GRANTS.has(submitGrant)) {
      throw new ContractError('grant_invalid', `unknown submit grant "${String(submitGrant)}"`, { grant: submitGrant });
    }
    if (typeof projection !== 'function') {
      throw new ContractError('projection_invalid', 'projection must be a function returning the public fields');
    }
    if (resources !== null && (typeof resources !== 'object' || typeof resources.read !== 'function')) {
      throw new ContractError('resource_unavailable', 'resources must expose read(id)');
    }

    channelSequence += 1;
    /** 通道身份由 broker 单调分配：每个 activation 独立且不复用。 */
    const channelId = `channel-${String(channelSequence).padStart(3, '0')}`;
    const record = {
      channelId,
      runtime,
      package: pkg,
      binding: Object.freeze(bound),
      grants: Object.freeze({ submit: submitGrant }),
      projection,
      resources,
      seenVersion: bound.baseVersion,
      draft: '',
      view: Object.create(null),
      listeners: new Set(),
      closed: false,
      createdAt: now()
    };
    channels.set(channelId, record);
    onEvent({ type: 'bridge.open', channelId, instanceId: bound.instanceId, activationEpoch: bound.activationEpoch, baseVersion: bound.baseVersion });

    return Object.freeze({
      contract: HOST_BRIDGE_CONTRACT,
      channelId,
      binding: record.binding,
      send: (event) => send(channelId, event),
      draft: () => record.draft,
      view: () => cloneView(record),
      state: () => Object.freeze({
        channelId,
        draft: record.draft,
        view: cloneView(record),
        closed: record.closed,
        seenVersion: record.seenVersion
      }),
      publicView: () => publicView(record),
      readCommitted: (requestId) => readCommitted(record, requestId),
      readResource: (id) => readResource(record, id),
      subscribe: (listener) => subscribe(record, listener),
      close: () => closeChannel(record)
    });
  }

  function cloneView(record) {
    return cloneJson(record.view, 'protocol_invalid');
  }

  function requireChannel(channelId) {
    const record = channels.get(channelId);
    if (record === undefined) {
      throw new ContractError(
        'activation_unknown',
        `no such activation channel: ${String(channelId)}`,
        { channelId: typeof channelId === 'string' ? channelId : null }
      );
    }
    if (record.closed) {
      throw new ContractError('activation_closed', `activation channel "${record.channelId}" is closed`, { channelId: record.channelId });
    }
    return record;
  }

  function assertUsable(record) {
    assertBridgeOpen();
    if (record.closed) {
      throw new ContractError('activation_closed', `activation channel "${record.channelId}" is closed`, { channelId: record.channelId });
    }
    assertBindingValues({
      binding: record.binding,
      runtime: record.runtime,
      pkg: record.package,
      seenVersion: record.seenVersion,
      versionMismatchCode: 'version_conflict'
    });
  }

  function envelope(record, kind, status, extra = {}) {
    return {
      contract: HOST_BRIDGE_CONTRACT,
      channelId: record === null || record === undefined ? null : record.channelId,
      kind: kind ?? null,
      status,
      activation: record === null || record === undefined ? null : {
        instanceId: record.binding.instanceId,
        activationEpoch: record.binding.activationEpoch,
        baseVersion: record.seenVersion
      },
      ...extra
    };
  }

  function localResult(record, event, state) {
    onEvent({ type: 'bridge.local', channelId: record.channelId, kind: event.kind });
    return envelope(record, event.kind, 'local', { state });
  }

  /**
   * 事件入口：契约级结果都返回信封，不向调用方抛异常。
   * 只有真正的宿主失败才在信封里带原始 error。
   * @param {string} channelId
   * @param {unknown} rawEvent
   */
  async function send(channelId, rawEvent) {
    let record = null;
    try {
      // bridge 先于通道判定：bridge.close() 之后任何通道调用都应看到 bridge_closed。
      assertBridgeOpen();
      record = requireChannel(channelId);
      const event = assertClientEvent(rawEvent);
      assertUsable(record);
      return await handleEvent(record, event);
    } catch (error) {
      return envelope(record, typeof rawEvent?.kind === 'string' ? rawEvent.kind : null, 'rejected', {
        error: asBridgeError(error)
      });
    }
  }

  function asBridgeError(error) {
    if (error instanceof Error) return error;
    const wrapped = new ContractError('bridge_internal', `bridge rejected an event: ${String(error)}`);
    wrapped.cause = error;
    return wrapped;
  }

  async function handleEvent(record, event) {
    switch (event.kind) {
      case 'draft.set': {
        record.draft = event.text;
        return localResult(record, event, { draft: record.draft });
      }
      case 'view.local': {
        record.view[event.key] = cloneJson(event.value, 'protocol_invalid');
        return localResult(record, event, { view: cloneView(record) });
      }
      case 'input.submit':
        return submit(record, event);
      case 'game.command':
        throw new ContractError(
          'capability_unavailable',
          `client event "game.command" is not runnable in ${HOST_BRIDGE_CONTRACT}`,
          { capability: 'gameCommands' }
        );
      case 'interaction.reply':
        throw new ContractError(
          'capability_unavailable',
          `client event "interaction.reply" is not runnable in ${HOST_BRIDGE_CONTRACT}`,
          { capability: 'interaction' }
        );
      default:
        throw new ContractError(
          'capability_unavailable',
          `client event "${String(event.kind)}" is not supported by this bridge`,
          { capability: String(event.kind) }
        );
    }
  }

  /**
   * 唯一会推进世界的入口：只在宿主授予时，把输入交给**绑定实例**的普通 runTurn。
   * 原始错误、幂等、异载荷冲突与版本语义都留给 runtime。
   */
  async function submit(record, event) {
    if (record.grants.submit === 'none') {
      throw new ContractError('capability_unavailable', 'this activation has no submit grant', { capability: 'bridge.submit' });
    }
    // 不把 baseVersion 塞进 runTurn：请求指纹包含它，会让同一 requestId 的合法重放
    // 变成 request_id_conflict。版本前置条件由通道 seenVersion 守卫（assertUsable），
    // 同请求的幂等/异载荷冲突/并发 busy 仍由 runtime 原样判定。
    const request = {
      input: event.text,
      requestId: event.requestId,
      ...(record.grants.submit === 'execute-only' ? { commit: false } : {})
    };
    let trace;
    try {
      trace = await record.runtime.runTurn(request);
    } catch (error) {
      const status = PRE_EXECUTION_CODES.has(error?.code) ? 'rejected' : 'failed';
      return envelope(record, 'input.submit', status, { error, receipt: null, bridgeReceipt: null });
    }

    if (trace.committed === true && trace.receipt !== null && trace.receipt !== undefined) {
      record.seenVersion = trace.receipt.version;
      return envelope(record, 'input.submit', 'committed', {
        receipt: trace.receipt,
        bridgeReceipt: mapBridgeReceipt(event.requestId, trace)
      });
    }
    if (trace.replayed === true && trace.receipt !== null && trace.receipt !== undefined) {
      record.seenVersion = Math.max(record.seenVersion, trace.receipt.version);
      return envelope(record, 'input.submit', 'replayed', { receipt: trace.receipt, bridgeReceipt: null });
    }
    // 仅执行未提交：不是桥提交成功。
    return envelope(record, 'input.submit', 'executed-only', { receipt: null, bridgeReceipt: null });
  }

  /** BridgeReceipt 只从真实提交结果映射；重放/仅执行不产生。 */
  function mapBridgeReceipt(requestId, trace) {
    const refs = [];
    const display = trace.display;
    if (display && display.status === 'ok' && typeof display.artifactRef === 'string' && display.artifactRef !== '') {
      refs.push(display.artifactRef);
    }
    if (typeof trace.turnId === 'string' && trace.turnId !== '') refs.push(`turn:${trace.turnId}`);
    return assertBridgeReceipt({
      operationId: requestId,
      version: trace.receipt.version,
      status: 'committed',
      resultRefs: refs
    });
  }

  /** 只读公开视图：显式公开字段、当前版本、克隆边界。 */
  function publicView(record) {
    assertUsable(record);
    let projection;
    try {
      projection = record.projection();
    } catch (error) {
      const wrapped = new ContractError('projection_failed', `host projection failed: ${error?.message ?? error}`);
      wrapped.cause = error;
      throw wrapped;
    }
    let cloned;
    try {
      cloned = cloneJson(projection, 'projection_invalid');
    } catch (error) {
      throw error instanceof ContractError ? error : new ContractError('projection_invalid', 'host projection is not JSON');
    }
    return Object.freeze({
      contract: HOST_BRIDGE_CONTRACT,
      version: currentVersion(record.runtime),
      activation: Object.freeze({
        channelId: record.channelId,
        instanceId: record.binding.instanceId,
        activationEpoch: record.binding.activationEpoch
      }),
      projection: cloned
    });
  }

  /** 原文（已提交正文）与显示派生分开读取；不调用 entry/model/program/tool/commit。 */
  async function readCommitted(record, requestId) {
    assertUsable(record);
    if (typeof requestId !== 'string' || requestId.trim() === '') {
      throw new ContractError('completed_request_missing', 'readCommitted requires a request id');
    }
    const prior = record.runtime.findCompleted(requestId);
    if (prior === null || prior === undefined) {
      throw new ContractError(
        'completed_request_missing',
        `no committed request "${requestId}" in instance "${record.binding.instanceId}"`,
        { requestId }
      );
    }
    const rendered = await record.runtime.renderCommitted(requestId);
    return {
      requestId,
      version: prior.version,
      raw: {
        text: prior.text,
        source: 'committed-turn',
        turnId: prior.turn?.turnId ?? null
      },
      display: {
        status: rendered.display.status,
        text: rendered.display.text,
        artifactRef: rendered.display.artifactRef,
        sourceRef: rendered.display.sourceRef,
        stepReceipts: cloneJson(rendered.display.stepReceipts ?? [], 'protocol_invalid')
      }
    };
  }

  /** 只读声明资源；逻辑 id，不解析路径/URL。 */
  function readResource(record, id) {
    assertUsable(record);
    if (record.resources === null) {
      throw new ContractError('resource_unavailable', 'this activation has no declared resources attached', { id: typeof id === 'string' ? id : null });
    }
    const result = record.resources.read(id);
    return {
      id: result.id,
      hash: result.hash,
      mediaType: result.mediaType ?? null,
      bytes: Buffer.from(result.bytes)
    };
  }

  function subscribe(record, listener) {
    if (typeof listener !== 'function') {
      throw new ContractError('listener_invalid', 'subscribe requires a function');
    }
    assertUsable(record);
    record.listeners.add(listener);
    onEvent({ type: 'bridge.subscribe', channelId: record.channelId, count: record.listeners.size });
    return () => {
      record.listeners.delete(listener);
    };
  }

  /** 关闭释放监听/订阅；不声称撤回已发生的世界提交。 */
  function closeChannel(record) {
    if (record.closed) return;
    record.closed = true;
    record.listeners.clear();
    record.draft = '';
    record.view = Object.create(null);
    onEvent({ type: 'bridge.close', channelId: record.channelId });
  }

  function listenerCount() {
    let total = 0;
    for (const record of channels.values()) total += record.listeners.size;
    return total;
  }

  return Object.freeze({
    contract: HOST_BRIDGE_CONTRACT,
    epochOf,
    invalidateActivation,
    openActivation,
    /**
     * 宿主传输层的入口：真实接收端用**它实际收到的通道 id** 调用这里。
     * 伪造/未知 id 由 `activation_unknown` 拒绝；不按消息里的字符串选实例。
     */
    dispatch: (channelId, event) => send(channelId, event),
    channelCount: () => channels.size,
    listenerCount,
    listActivations: () => [...channels.values()].map((record) => Object.freeze({
      channelId: record.channelId,
      instanceId: record.binding.instanceId,
      activationEpoch: record.binding.activationEpoch,
      baseVersion: record.binding.baseVersion,
      seenVersion: record.seenVersion,
      closed: record.closed,
      listeners: record.listeners.size
    })),
    close() {
      if (closed) return;
      for (const record of channels.values()) closeChannel(record);
      closed = true;
      onEvent({ type: 'bridge.closed' });
    }
  });
}
