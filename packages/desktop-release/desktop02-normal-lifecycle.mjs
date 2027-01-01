import { readFileSync } from 'node:fs';
import { createOriginalNormalPrivateCapabilities } from './original-normal-private-capabilities.mjs';
import { attachOriginalNormalMain } from './normal-main-lifecycle.mjs';
import { resolveDesktop02CheckpointMain, createDesktop02CheckpointMainConsumer } from '../desktop-product/checkpoint-main-consumer.mjs';

const CONTRACT = 'desktop02-original-lifecycle@1';
const fail = (code, message) => Object.assign(new Error(message), { code });
const methods = ['assertManagedAdmission', 'beginClose', 'drainRegistrations', 'stopFailed'];

export function assertDesktop02NormalLifecycle(value) {
  if (value === undefined) return undefined;
  if (value?.contract !== CONTRACT || methods.some(method => typeof value[method] !== 'function'))
    throw fail('DESKTOP_02_LIFECYCLE_REQUIRED', '须供应同一原launcher的有限生命周期能力。');
  return value;
}
export function selectDesktop02NormalLifecycle(primary, secondary) {
  if (primary !== undefined && secondary !== undefined && primary !== secondary)
    throw fail('DESKTOP_02_LIFECYCLE_CONFLICT', '同代bootstrap/supervisor不能声明两套生命周期authority。');
  return assertDesktop02NormalLifecycle(primary ?? secondary);
}

/** 只委托原owner/Job channel；不构造authority，不写STATE/ACTIVE。 */
export function createDesktop02NormalLifecycleBinding({ owner, channel }) {
  if (['assertManagedAdmission', 'readPrivateState', 'beginNormalStop', 'stopFailed'].some(method => typeof owner?.[method] !== 'function')
    || typeof channel?.closeProcessAdmissionAndDrain !== 'function') throw fail('DESKTOP_02_LIFECYCLE_REQUIRED', '缺原owner或owned排登记channel。');
  let closing;
  return Object.freeze({ contract: CONTRACT,
    assertManagedAdmission: () => owner.assertManagedAdmission(),
    beginClose() {
      return closing ??= Promise.resolve().then(async () => {
        const state = owner.readPrivateState();
        if (state.attempt) {
          if (state.status !== 'retiring') throw fail('NORMAL_STOP_RETRY_REQUIRED', '失败attempt需原owner明确重试，不能另发Stop。');
          return state.attempt;
        }
        const value = await owner.beginNormalStop(); return value.attempt ?? value;
      });
    },
    drainRegistrations: () => channel.closeProcessAdmissionAndDrain(),
    stopFailed: error => owner.stopFailed(error, owner.readPrivateState().attempt ?? undefined),
  });
}

/** launcher才可调用finish：原main/全部owned退出后，复用原seal/finish。 */
export function reserveDesktop02NormalLifecycle({ authority, activeRecord, channel }) {
  if (typeof authority?.reserveManagedStart !== 'function'
    || ['bindOwner','waitOriginalCompletion','closeProcessAdmissionAndDrain','readOriginalSet','assertCompleteOwnedProcessSet'].some(method => typeof channel?.[method] !== 'function'))
    throw fail('DESKTOP_02_JOB_REQUIRED', '须供应原authority及保留handle的完整Windows Job observer。');
  const owner = authority.reserveManagedStart(activeRecord);
  try { channel.bindOwner(owner); } catch (error) { owner.stopFailed(error); throw error; }
  const normalLifecycle = createDesktop02NormalLifecycleBinding({ owner, channel }); let terminal;
  return Object.freeze({ owner, normalLifecycle,
    finishNormalExit() {
      return terminal ??= (async () => {
        await channel.waitOriginalCompletion();
        await channel.closeProcessAdmissionAndDrain();
        owner.sealOriginalOwnedProcessSet({ identities: channel.readOriginalSet(), assertComplete: () => channel.assertCompleteOwnedProcessSet() });
        return owner.finishNormalExit();
      })();
    },
  });
}

/** Electron实际main借用原intent/private pipe；没有intent的旧便携caller不增加前提。 */
export function attachDesktop02NormalMain({ app, session, environment = process.env, checkpointMain, normalQuit = false },
  { createPrivateCapabilities = createOriginalNormalPrivateCapabilities } = {}) {
  const file = environment.RPH_NORMAL_LIFECYCLE_INTENT;
  if (!file) return undefined;
  const intent = JSON.parse(readFileSync(file, 'utf8'));
  const original = createPrivateCapabilities({ app, session, intent, environment });
  return attachDesktop02Checkpoint({ app, session, environment, checkpointMain, normalQuit, intent, original });
}
async function attachDesktop02Checkpoint({ app, session, environment, checkpointMain, normalQuit, intent, original }) {
  const binding = createDesktop02NormalLifecycleBinding({ owner: original.lifecycleOwner, channel: original.channel });
  const checkpoint = checkpointMain ? createDesktop02CheckpointMainConsumer({ checkpointMain: await checkpointMain })
    : await resolveDesktop02CheckpointMain({ app, session, intent, original }, { required: normalQuit });
  if (normalQuit && !checkpoint) throw fail('DESKTOP_02_CHECKPOINT_REQUIRED', 'normalQuit要求原checkpoint owner，不能只用Host close ACK。');
  const main = checkpoint && attachOriginalNormalMain({ app, session, environment, usage: {
    crossProcess: true, lifecycleOwner: original.lifecycleOwner, externalLifecycle: original.externalLifecycle,
    channelReady: original.channelReady, assertTrustedOwner: original.assertTrustedOwner,
    acceptOwnedStart: original.channel.acceptOwnedStart,
    drainOriginalRegistrations: () => original.channel.drainOriginalRegistrations(),
    closeProcessAdmissionAndDrain: () => original.channel.closeProcessAdmissionAndDrain(),
    assertCompleteOwnedProcessSet: () => original.channel.assertCompleteOwnedProcessSet(),
    connectCheckpoint: () => checkpoint,
  } });
  return Object.freeze({ ...binding,
    ...(main && { beforeNormalQuit: (host, browserStorage) => {
      if (!browserStorage?.realm || typeof browserStorage.beforeProductStop !== 'function')
        throw fail('DESKTOP_02_CHECKPOINT_REQUIRED', '已准browser停止projection尚未接入，不能按零资源签正常退出。');
      return main.beforeNormalQuit(host, browserStorage);
    }, session: main.session,
      createOriginalBrowserStorageIntegration: main.createOriginalBrowserStorageIntegration,
      connectOriginalRealm: main.connectOriginalRealm,
      originalPrimaryAvailable: main.originalPrimaryAvailable,
      ...(checkpoint.createNativeFactory && { createNativeFactory: binding => checkpoint.createNativeFactory(binding) }),
      ...(checkpoint.bindNative && { bindNative: binding => checkpoint.bindNative(binding) }),
    }),
    createOwnedHost: child => createDesktop02OwnedHost({ child, readIdentity: () => original.readOriginalJobIdentity(child.pid) }),
    async startHost(spawnOriginal) {
      await original.channelReady;
      const accepted = await original.lifecycleOwner.acceptOriginalManagedStart();
      try {
        const child = spawnOriginal(); await accepted.registerOriginalSpawn(child); await accepted.complete(); return child;
      } catch (error) { await accepted.unknown(error); throw error; }
    },
  });
}

/** main保原child与correlated控制请求；原connector才写product/Host ACK。 */
export function createDesktop02OwnedHost({ child, readIdentity, timeoutMs = 30000 }) {
  let sequence = 0, exited = false, exitCode, exitSignal; const pending = new Map();
  child.once('exit', (code, signal) => {
    exited = true; exitCode = code; exitSignal = signal ?? null;
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(fail('DESKTOP_02_HOST_EXITED', 'Host在确认控制回执前退出。')); }
    pending.clear();
  });
  child.on('message', message => {
    if (message?.type !== 'desktop02-control-response') return;
    const entry = pending.get(message.requestId); if (!entry) return;
    pending.delete(message.requestId); clearTimeout(entry.timer);
    if (message.error) entry.reject(fail(message.error.code, message.error.message)); else entry.resolve(message);
  });
  const request = async (operation, registerOriginalRequest) => {
    const requestId = ++sequence, childIdentity = await readIdentity();
    if (registerOriginalRequest) await registerOriginalRequest({ requestId, childIdentity });
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(requestId); reject(fail('DESKTOP_02_CONTROL_TIMEOUT', '原Host控制回执尚未确认。')); }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      child.send({ type: 'desktop02-control', operation, requestId }, error => { if (error) { clearTimeout(timer); pending.delete(requestId); reject(error); } });
    });
    return { requestId, childIdentity, response: { type: operation, requestId, ...(response.error && { error: response.error }) } };
  };
  return Object.freeze({ get hasOwnedChild() { return !exited; },
    prepareOriginalNormalProductStop: input => request('product-stop', input.registerOriginalRequest),
    prepareProductStop: () => request('product-stop'),
    async stopOriginalNormalGracefully({ attempt, hostShutdown }) {
      const ack = await request('shutdown');
      if (!exited) await new Promise(resolve => child.once('exit', resolve));
      if (exitCode !== 0 || exitSignal !== null) throw fail('DESKTOP_02_HOST_EXIT', '原Host未以exit0正常退出。');
      await hostShutdown({ attempt, childIdentity: ack.childIdentity, shutdownCompleted: true, graceful: true, forcedStop: false });
    },
  });
}

/** Host仅使用现active.close屏障，回执不证明browser/native checkpoint或main退出。 */
export function installDesktop02HostStopProtocol({ ipc = process, closeActive }) {
  ipc.on('message', message => {
    if (message?.type !== 'desktop02-control') return;
    void (async () => {
      if (!Number.isSafeInteger(message.requestId) || message.requestId < 1 || !['product-stop','shutdown'].includes(message.operation))
        throw fail('DESKTOP_02_CONTROL_INPUT', '只接受原product-stop/shutdown请求。');
      await closeActive();
      await new Promise((resolve, reject) => ipc.send({ type: 'desktop02-control-response', requestId: message.requestId }, error => error ? reject(error) : resolve()));
      if (message.operation === 'shutdown') ipc.disconnect();
    })().catch(error => ipc.send({ type: 'desktop02-control-response', requestId: message.requestId, error: { code: error.code, message: error.message } }));
  });
}

/** 同一原main→其Host的有限IPC，无通用RPC/第二writer。 */
export async function respondDesktop02LifecycleRequest(binding, child, message) {
  if (message?.type !== 'desktop02-lifecycle-request') return false;
  let response;
  try {
    assertDesktop02NormalLifecycle(binding);
    if (!Number.isSafeInteger(message.id) || message.id < 1 || !methods.includes(message.method))
      throw fail('DESKTOP_02_LIFECYCLE_REQUEST', '生命周期IPC只能调用原有限接头。');
    const input = message.method === 'stopFailed' ? fail(message.error?.code ?? 'DESKTOP_02_FAILED', String(message.error?.message ?? '原Host关闭失败')) : undefined;
    const result = await binding[message.method](input);
    response = { type: 'desktop02-lifecycle-response', id: message.id, value: message.method === 'beginClose' ? result : null };
  } catch (error) { response = { type: 'desktop02-lifecycle-response', id: message.id, error: { code: error.code, message: error.message } }; }
  child.send(response); return true;
}
export function createDesktop02HostLifecycle({ ipc = process } = {}) {
  if (typeof ipc.send !== 'function' || typeof ipc.on !== 'function') throw fail('DESKTOP_02_LIFECYCLE_IPC', '原Host需要父main的生命周期IPC。');
  let id = 0; const pending = new Map();
  ipc.on('message', message => {
    if (message?.type !== 'desktop02-lifecycle-response') return;
    const entry = pending.get(message.id); if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(fail(message.error.code, message.error.message)); else entry.resolve(message.value);
  });
  ipc.once('disconnect', () => {
    for (const entry of pending.values()) entry.reject(fail('DESKTOP_02_LIFECYCLE_IPC', '原main生命周期IPC已断开。'));
    pending.clear();
  });
  const invoke = (method, error) => new Promise((resolve, reject) => {
    const requestId = ++id; pending.set(requestId, { resolve, reject });
    ipc.send({ type: 'desktop02-lifecycle-request', id: requestId, method,
      ...(error && { error: { code: error.code, message: error.message } }) }, cause => {
      if (cause) { pending.delete(requestId); reject(cause); }
    });
  });
  return Object.freeze({ contract: CONTRACT, ...Object.fromEntries(methods.map(method => [method, error => invoke(method, error)])) });
}
