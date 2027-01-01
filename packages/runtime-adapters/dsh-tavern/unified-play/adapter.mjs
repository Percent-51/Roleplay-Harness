import { runtimeError } from '../adapter.mjs';
import { projectNativePlay } from './projection.mjs';

const valid = value => typeof value === 'string' && value.length > 0;
const same = (a, b) => a?.workId === b?.workId && a?.sessionId === b?.sessionId;

/** New play methods only: an isolated candidate, not a replacement of the live v1 core. */
export function createPlayAdapter({ runtime, renderer, journal, assertLegacyIdle = async () => {}, onDiagnostic = () => {} }) {
  if (!runtime || !journal) throw new TypeError('Explicit native runtime and durable operation journal required');
  let active = null, operating = false;
  const supported = () => renderer?.complete === true;
  async function exclusive(fn) {
    if (operating) throw runtimeError('DSHT_BUSY', '第三前台正在处理前一操作');
    operating = true;
    try { return await fn(); } finally { operating = false; }
  }
  function requireSupport() {
    if (!supported()) throw runtimeError('UNIFIED_PLAY_UNSUPPORTED', '第三统一作品执行／渲染承载尚未接入');
  }
  async function binding(input) {
    active ??= await journal.readBinding();
    if (!active || !same(active, input)) throw runtimeError('DSHT_VIEW_IDENTITY', '请求与活动第三作品／会话不同');
    return active;
  }
  async function read(input, { initialReady = false } = {}) {
    const current = await binding(input);
    const native = await runtime.read(current);
    const view = current.pendingOpening ? null : await runtime.view({ ...current, native });
    const rendered = await renderer.read({ ...current, native, view });
    const snapshot = projectNativePlay({ ...current, native, view, rendered });
    if (current.openingInput && !initialReady) snapshot.readiness = 'mounting';
    const openingError = current.openingCommandError ?? current.openingInputError;
    if (openingError) {
      snapshot.generation = { state: 'error', runId: null, error: openingError };
      snapshot.actions.push({ actionId: current.openingCommandError ? 'retry-native-opening' : 'retry-native-opening-input',
        label: current.openingCommandError ? '重试原开局命令' : '确认重试原开局初始输入' });
    }
    if (current.pendingOpening && current.openingAbandoned) snapshot.actions = [];
    else if (current.pendingOpening || current.openingInput) snapshot.actions.push({ actionId: 'abandon-native-opening',
      label: current.openingCommand || current.openingInput ? '确认放弃待确认开局操作' : '确认放弃本页未提交开局设置' });
    return snapshot;
  }
  async function saveBinding(value) {
    // Preserve a known allocated session even if the durable metadata write fails.
    active = value;
    await journal.writeBinding(value);
  }
  async function assertNativeIdle(current, { closing = false } = {}) {
    const native = await runtime.read(current);
    if (closing && runtime.activity) {
      if (native?.opening?.header?.id !== current.sessionId || typeof native.state?.running !== 'boolean' ||
          !Array.isArray(native.state.queue) || !Array.isArray(native.state.pendingInput)) {
        throw runtimeError('DSHT_NATIVE_REPLY', '关闭前原生会话状态未确认');
      }
      const activity = current.pendingOpening ? { busy: false } : await runtime.activity(current);
      if (typeof activity?.busy !== 'boolean') throw runtimeError('DSHT_NATIVE_REPLY', '关闭前原后台活动状态未确认');
      if (native.state.running || native.state.queue.length || native.state.pendingInput.length || activity.busy) {
        throw runtimeError('DSHT_BUSY', '请先等待或取消原生执行／分析');
      }
      return;
    }
    const view = current.pendingOpening ? null : await runtime.view({ ...current, native });
    const snapshot = projectNativePlay({ ...current, native, view });
    if (['running', 'cancelling'].includes(snapshot.generation.state) || snapshot.analysis.state === 'running') {
      throw runtimeError('DSHT_BUSY', '请先等待或取消原生执行／分析');
    }
  }
  async function firstRead(current, input) {
    try { return await read(current); }
    catch (error) {
      if (error.code !== 'DSHT_RENDER_CAPABILITY' || input.intent !== 'resume' || !current.rendererTicket ||
          current.pendingOpening || current.preparation || current.openingCommand || current.openingInput ||
          current.openingCommandError || current.openingInputError || !renderer.prepareUnpublishedClose) throw error;
      try {
        await assertNativeIdle(current);
        const prepared = await renderer.prepareUnpublishedClose(current);
        if (prepared?.prepared !== true || prepared.published !== false) throw runtimeError('DSHT_NATIVE_REPLY', '未发布文档关闭屏障未确认');
        try {
          if ((await runtime.flush(current))?.saved !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原生保存未确认');
        } catch (cleanupError) {
          try { await renderer.resume?.(current); }
          catch (resumeError) { cleanupError.resumeError = resumeError; }
          throw cleanupError;
        }
        if ((await renderer.detach(current))?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '作品承载未确认脱离');
        active = { ...current, closed: true };
        await journal.writeBinding(null);
        active = null;
        renderer.releaseClosed?.();
        error.openFailure = { state: 'not-opened', runtimeId: 'dsh-tavern', workId: current.workId,
          intent: 'resume', sessionId: current.sessionId, bindingReleased: true };
      } catch (cleanupError) {
        error.cleanupError = { code: /^[A-Z][A-Z0-9_]{0,79}$/.test(cleanupError.code) ? cleanupError.code : 'DSHT_OPEN_CLEANUP',
          message: '首读失败后的保存退出未确认；保留准确会话恢复记录' };
        // Public details are bounded; the complete original chain stays with the host.
        try { onDiagnostic({ operation: 'first-open-cleanup', error, cleanupError }); } catch {}
      }
      throw error;
    }
  }
  async function attach({ resume = false } = {}) {
    // The ordinary transport exposes the official writer admission. Older
    // injected runtimes without this capability retain their original contract.
    if (resume && !active.closed && !active.pendingOpening && runtime.activate) {
      const receipt = await runtime.activate({ sessionId: active.sessionId });
      if (receipt?.activated !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原生Agent激活未确认');
    }
    const result = await renderer.attach(active, { resume });
    if (result?.ticket && active.rendererTicket !== result.ticket) await saveBinding({ ...active, rendererTicket: result.ticket });
    if (result?.status === 'closed') throw runtimeError('DSHT_ALREADY_CLOSED', '原生文档已确认关闭，请再次保存关闭以恢复控制记录');
  }
  async function prepareOpening() {
    if (!active.preparation) throw runtimeError('DSHT_OPENING_UNKNOWN', '原开场准备回执缺失；保留同一会话，不自动重建准备');
    if (!active.openingInitialized && runtime.initializeOpening) {
      const preparation = await runtime.initializeOpening(active);
      await saveBinding({ ...active, preparation, openingInitialized: true });
    }
    await renderer.prepareOpening({ ...active, preparation: active.preparation });
  }
  async function finishOpeningInput(current) {
    if (!current.openingInput) return read(current);
    if (current.openingInputError) return read(current);
    const snapshot = await read(current, { initialReady: true });
    if (snapshot.readiness !== 'ready' || snapshot.analysis.state === 'running' || ['running', 'cancelling'].includes(snapshot.generation.state)) {
      snapshot.readiness = 'mounting'; return snapshot;
    }
    const initial = current.openingInput;
    await renderer.beforeSubmit(current);
    // Native prompt already deduplicates the same rpcId, including a lost ACK.
    try {
      const receipt = await runtime.submit({ ...current, requestId: initial.requestId, text: initial.text });
      if (receipt?.accepted !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原开局初始输入没有接收确认');
    } catch (error) {
      await saveBinding({ ...current, openingInputError: { code: error.code || 'DSHT_NATIVE_REPLY', message: error.message, retryable: false } });
      throw error;
    }
    const next = { ...current }; delete next.openingInput;
    await saveBinding(next);
    return read(next);
  }
  async function consumeOpening(current) {
    if (current.pendingOpening && current.openingAbandoned) return read(current);
    if (!current.pendingOpening) return finishOpeningInput(current);
    if (current.openingCommandError) return read(current);
    const command = current.openingCommand ?? await renderer.nextOpeningCommand?.(current);
    if (!command) return read(current);
    // Queue ACK has already released the original Helper callback. Saving the
    // old document here cannot wait on the Node start operation itself.
    if (!current.openingCommand) { await saveBinding({ ...current, openingCommand: command }); current = active; }
    const resolved = await renderer.resolveOpeningCommand?.(current, command);
    if (!resolved) throw runtimeError('DSHT_OPENING_UNKNOWN', '原开局命令与准备不符，保留原命令');
    try { return await action({ ...current, requestId: command.requestId }, 'opening-command', command, async bound => {
      const result = await renderer.executeAction({ ...bound, requestId: command.requestId, resolved, runtime });
      if (result?.accepted !== true || !await runtime.verify(bound)) throw runtimeError('DSHT_VIEW_IDENTITY', '开场完成后原作品／会话绑定不符');
      const next = { ...bound, pendingOpening: false, openingInput: result.initialInput };
      delete next.openingCommand;
      await saveBinding(next);
      await renderer.clearOpeningCommand?.(next, command.requestId);
      return result;
    }); } catch (error) {
      // A lost reply may mean start succeeded. Retain its exact native session,
      // command and error; only an explicit retry may reissue the same action.
      if (active.pendingOpening) {
        try { await renderer.resumeOpening?.(active); } catch (resumeError) { error.resumeError = { code: resumeError.code, message: resumeError.message }; }
        await saveBinding({ ...active, openingCommandError: { code: error.code || 'DSHT_NATIVE_REPLY', message: error.message, retryable: false } });
      }
      throw error;
    }
  }
  async function action(input, kind, payload, execute) {
    const current = await binding(input);
    if (!valid(input.requestId)) throw runtimeError('DSHT_INPUT', '玩家操作需要requestId');
    const existing = await journal.readRequest(current, input.requestId);
    const signature = JSON.stringify({ kind, payload });
    if (existing && existing.signature !== signature) throw runtimeError('DSHT_REQUEST_CONFLICT', '同一requestId不能改变玩家操作');
    if (existing?.accepted) return read(current);
    const before = await read(current);
    if (before.readiness !== 'ready' && !['opening', 'opening-command'].includes(kind)) throw runtimeError('DSHT_NOT_READY', '请先完成原生开场及作品承载');
    if (['running', 'cancelling'].includes(before.generation.state) || before.analysis.state === 'running') {
      throw runtimeError('DSHT_BUSY', '原生执行或分析仍在进行');
    }
    if (kind === 'opening-command' && renderer.beforeOpeningCommit) await renderer.beforeOpeningCommit(current);
    else await renderer.beforeSubmit(current);
    await journal.writeRequest(current, input.requestId, { signature, accepted: false });
    const receipt = await execute(current);
    if (receipt?.accepted !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原生操作没有接收确认');
    await journal.writeRequest(current, input.requestId, { signature, accepted: true });
    return read(active);
  }
  async function openingControl(input, execute) {
    const current = await binding(input);
    if (!valid(input.requestId) || input.payload != null && Object.keys(input.payload).length) throw runtimeError('DSHT_INPUT', '原开局恢复操作需要requestId及空payload');
    const signature = JSON.stringify({ kind: 'opening-control', actionId: input.actionId, payload: input.payload });
    const existing = await journal.readRequest(current, input.requestId);
    if (existing && existing.signature !== signature) throw runtimeError('DSHT_REQUEST_CONFLICT', '同一requestId不能改变玩家操作');
    if (existing?.accepted) return read(current);
    await journal.writeRequest(current, input.requestId, { signature, accepted: false });
    const result = await execute(current);
    await journal.writeRequest(current, input.requestId, { signature, accepted: true });
    return result;
  }
  return {
    runtimeId: 'dsh-tavern',
    playStatus: async () => ({ runtimeId: 'dsh-tavern', unifiedPlay: supported() }),
    async assertIdle() {
      active ??= await journal.readBinding();
      if (operating || active) throw runtimeError('DSHT_VIEW_ACTIVE', '请先保存并关闭第三统一作品界面');
    },
    playOpen: input => exclusive(async () => {
      requireSupport();
      if (!valid(input?.workId) || !['new', 'resume'].includes(input.intent) ||
          (input.intent === 'resume' ? !valid(input.sessionId) : Object.hasOwn(input, 'sessionId'))) {
        throw runtimeError('DSHT_INPUT', '必须明确新开或继续准确第三会话');
      }
      await assertLegacyIdle();
      active ??= await journal.readBinding();
      if (active) {
        if (!active.sessionId) throw runtimeError('DSHT_ALLOCATION_UNKNOWN', '原生会话分配结果未确认；保留分配记录，不自动重建');
        if (input.intent !== 'resume' || !same(active, input)) throw runtimeError('DSHT_VIEW_BUSY', '请先保存关闭原活动第三会话');
        if (!active.pendingOpening && !await runtime.verify(input)) {
          throw runtimeError('DSHT_SESSION_NOT_FOUND', '原会话不属于指定第三作品');
        }
        // Rebind only the exact native session; no create/start/continuation.
        await attach({ resume: true });
        if (active.pendingOpening) {
          await prepareOpening();
        }
        return read(active);
      }
      if (input.intent === 'resume') {
        if (!await runtime.verify(input)) throw runtimeError('DSHT_SESSION_NOT_FOUND', '原会话不属于指定第三作品');
        await saveBinding({ workId: input.workId, sessionId: input.sessionId, pendingOpening: false });
      } else {
        if (runtime.verifyWork && !await runtime.verifyWork(input)) throw runtimeError('DSHT_WORK_NOT_FOUND', '指定第三作品不存在，未创建会话');
        await saveBinding({ workId: input.workId, sessionId: null, allocationPending: true });
        const created = await runtime.create();
        if (!valid(created?.sessionId)) throw runtimeError('DSHT_NATIVE_REPLY', '原生Session创建缺少身份');
        await saveBinding({ workId: input.workId, sessionId: created.sessionId, pendingOpening: true });
      }
      await attach({ resume: input.intent === 'resume' });
      if (active.pendingOpening) {
        const preparation = await runtime.openings(active);
        await saveBinding({ ...active, preparation });
        await prepareOpening();
      }
      return firstRead(active, input);
    }),
    playRead: async input => {
      requireSupport(); const current = await binding(input);
      // Concurrent polling may observe the current state but cannot start a
      // second command while a foreground action owns the mutation gate.
      if (operating) return read(current);
      // 没有待提交开局命令时是纯读。周期读不能占用玩家选择开场、
      // 输入或保存关闭的 mutation gate；原 Helper 入队命令仍独占消费。
      const queued = current.openingCommand ?? await renderer.nextOpeningCommand?.(current);
      if (!current.openingInput && !queued) return read(current);
      return exclusive(async () => consumeOpening(await binding(input)));
    },
    playSubmit: input => exclusive(async () => {
      requireSupport();
      if (typeof input.text !== 'string') throw runtimeError('DSHT_INPUT', '玩家行动必须是文本');
      if ((await binding(input)).openingInput) throw runtimeError('DSHT_OPENING_PENDING', '原开局初始输入仍待确认，请保留同会话重试读取');
      return action(input, 'submit', { text: input.text }, async current => {
        const pending = (await read(current)).pendingAction?.text;
        const text = input.text.trim() ? input.text : pending;
        if (!text?.trim()) throw runtimeError('DSHT_INPUT', '请输入玩家行动或先由作品暂存行动');
        const receipt = await runtime.submit({ workId: current.workId, sessionId: current.sessionId, requestId: input.requestId, text });
        if (receipt?.accepted === true && pending) await renderer.clearPending?.(current, pending);
        return receipt;
      });
    }),
    playAction: input => exclusive(async () => {
      requireSupport();
      if (input.actionId === 'abandon-native-opening') {
        return openingControl(input, async current => {
          const next = { ...current };
          // Unknown start may already have committed. Read native ownership,
          // never start or prompt in an abandonment/recovery operation.
          if (next.openingCommand && await runtime.verify(current)) next.pendingOpening = false;
          if (current.pendingOpening) await renderer.beforeOpeningCommit?.(current);
          await renderer.clearOpeningCommand?.(current, next.openingCommand?.requestId);
          await renderer.abandonOpening?.(current);
          for (const key of ['openingCommand', 'openingCommandError', 'openingInput', 'openingInputError']) delete next[key];
          next.openingAbandoned = true;
          await saveBinding(next); return read(next);
        });
      }
      if (['retry-native-opening', 'retry-native-opening-input'].includes(input.actionId)) {
        return openingControl(input, async current => {
          const field = input.actionId === 'retry-native-opening' ? 'openingCommandError' : 'openingInputError';
          if (!current[field]) return read(current);
          const next = { ...current }; delete next[field]; await saveBinding(next);
          return consumeOpening(next);
        });
      }
      if (input.actionId === 'continue-failed') return action(input, 'continue', null,
        current => runtime.continue({ sessionId: current.sessionId, requestId: input.requestId }));
      const current = await binding(input);
      if (current.openingInput || current.openingCommand) throw runtimeError('DSHT_OPENING_PENDING', '请先重试或明确放弃原开局操作');
      const receipt = await journal.readRequest(current, input.requestId);
      if (receipt?.accepted) {
        const previous = JSON.parse(receipt.signature);
        if (JSON.stringify(previous.payload) !== JSON.stringify({ actionId: input.actionId, payload: input.payload })) {
          throw runtimeError('DSHT_REQUEST_CONFLICT', '同一requestId不能改变玩家操作');
        }
        return read(current);
      }
      // Renderer owns the allowed action set and original preparation/Helper
      // semantics; arbitrary RPC names/scripts are never dispatched here.
      const resolved = await renderer.resolveAction({ ...current, actionId: input.actionId, payload: input.payload });
      if (!resolved) throw runtimeError('DSHT_ACTION_UNSUPPORTED', '未知第三作品操作');
      return action(input, resolved.kind, { actionId: input.actionId, payload: input.payload }, async bound => {
        const result = await renderer.executeAction({ ...bound, requestId: input.requestId, resolved, runtime });
        if (resolved.kind === 'opening' && result?.accepted === true && result.openingCompleted !== false) {
          if (!await runtime.verify(bound)) throw runtimeError('DSHT_VIEW_IDENTITY', '开场完成后原作品／会话绑定不符');
          await saveBinding({ ...bound, pendingOpening: false });
        }
        return result;
      });
    }),
    playCancel: input => exclusive(async () => {
      requireSupport();
      const current = await binding(input), snapshot = await read(current);
      if (!valid(input.runId) || input.runId !== snapshot.generation.runId) {
        throw runtimeError('DSHT_RUN_IDENTITY', '取消目标不是当前原生回合');
      }
      if (snapshot.generation.state !== 'running') throw runtimeError('DSHT_RUN_NOT_RUNNING', '该原生回合不在运行');
      const result = await runtime.cancel(current);
      if (result?.accepted !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原生取消未被接收');
      // This can still report running: accepted cancellation is not completed.
      return read(current);
    }),
    playClose: input => exclusive(async () => {
      requireSupport();
      const current = await binding(input);
      // Recover a confirmed closed receipt before querying its retired opening entry.
      const attached = await renderer.attach(current);
      if (current.closed || attached?.status === 'closed') {
        await journal.writeBinding(null); active = null; renderer.releaseClosed?.(); return { status: 'closed' };
      }
      if (current.openingInput || current.openingCommand || await renderer.nextOpeningCommand?.(current)) {
        throw runtimeError('DSHT_OPENING_PENDING', '原开局操作仍待确认，请先完成或明确放弃');
      }
      if (current.pendingOpening && current.openingInitialized && !current.openingAbandoned) throw runtimeError('DSHT_OPENING_PENDING', '请先明确放弃本页未提交开局设置，再保存关闭');
      // Closing must remain possible after an explicit capability refusal;
      // inspect execution without trying to mount that unsupported renderer.
      await assertNativeIdle(current, { closing: true });
      // prepareClose saves real frame/Helper writes without detaching. Only
      // after native persistence succeeds does the original renderer detach.
      await renderer.prepareClose(current);
      try {
        if ((await runtime.flush(current))?.saved !== true) throw runtimeError('DSHT_NATIVE_REPLY', '原生保存未确认');
      } catch (error) {
        // Unlock the same retained documents after a persistence failure. The
        // original error remains primary; no successful detach is implied.
        try { await renderer.resume?.(current); } catch (resumeError) { error.resumeError = { code: resumeError.code, message: resumeError.message }; }
        throw error;
      }
      if ((await renderer.detach(current))?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '作品承载未确认脱离');
      active = { ...current, closed: true };
      await journal.writeBinding(null);
      active = null;
      renderer.releaseClosed?.();
      return { status: 'closed' };
    }),
  };
}
