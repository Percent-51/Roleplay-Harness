import * as packModule from './pack.mjs';
import * as storeModule from './store.mjs';
import * as isolationModule from './isolation.mjs';
import * as promptModule from './prompt-builder.mjs';
import * as schedulerModule from './scheduler.mjs';
import { createSocialChatEngine } from './engine.mjs';
import { assertSubjectBindings } from './subjects.mjs';
import { createDshLiveChatQueue } from './dsh-runtime.mjs';
import * as shellModule from './ui/social-chat-shell.mjs';
import * as widgetsModule from './ui/widgets.mjs';

export * from './pack.mjs';
export * from './store.mjs';
export * from './isolation.mjs';
export * from './prompt-builder.mjs';
export * from './scheduler.mjs';
export * from './engine.mjs';
export * from './commit-proposals.mjs';
export * from './relations.mjs';
export * from './clock.mjs';
export * from './idle-progress.mjs';
export * from './active-card.mjs';
export * from './moderation.mjs';
export * from './pack-io.mjs';
export * from './moments.mjs';
export * from './memory-v2-bridge.mjs';
export * from './workshop-draft.mjs';
export * from './ui/social-chat-shell.mjs';
export * from './ui/widgets.mjs';
export * from './examples/registry.mjs';
export { packModule as pack, storeModule as store, isolationModule as isolation,
  promptModule as promptBuilder, schedulerModule as scheduler };
export const ui = Object.freeze({ ...shellModule, ...widgetsModule });
export const SOCIAL_CHAT_RUNTIME_ID = 'social-chat-runtime';

/** 一个作品与一个模型边界即可运行；已有 state 和替换依赖沿用原模块接口。 */
export function createSocialChatRuntime({ pack: inputPack, state, modelClient, memoryBridge, sessionOptions = {}, options = {}, deps = {}, dshStorage }) {
  const pack = packModule.normalizeSocialChatPack(inputPack);
  state ??= storeModule.createSocialChatSession(pack, sessionOptions);
  if (state.workId !== pack.id) throw Object.assign(new Error('会话与作品不匹配'), { code: 'SOCIAL_CHAT_INPUT' });
  assertSubjectBindings(state, pack);
  const store = deps.store ?? storeModule;
  const scheduler = deps.scheduler ?? { ...schedulerModule, prepareTurnState: schedulerModule.syncActiveHours };
  (deps.memoryBridge ?? memoryBridge)?.syncState(state);
  const dshRuntime = options.dshRuntime ?? 'off';
  if (!['on', 'off'].includes(dshRuntime)) throw Object.assign(new Error('dshRuntime 必须是 on 或 off'), { code: 'SOCIAL_CHAT_INPUT' });
  let engine;
  const turnQueue = dshRuntime === 'on' ? createDshLiveChatQueue({ state,
    readState: () => engine.getState(),
    saveSession: (filePath, current) => dshStorage === undefined
      ? store.saveSessionToFile(filePath, current) : store.saveSessionToFile(filePath, current, { dshStorage }),
    sessionFilePath: options.sessionFilePath,
  }) : null;
  engine = createSocialChatEngine({ pack, state, options, deps: {
    store, scheduler, isolation: deps.isolation ?? isolationModule,
    promptBuilder: deps.promptBuilder ?? promptModule, modelClient: deps.modelClient ?? modelClient,
    memoryBridge: deps.memoryBridge ?? memoryBridge,
    commitProposalClient: deps.commitProposalClient ?? deps.modelClient ?? modelClient,
    ...(turnQueue ? { turnQueue } : {}),
  } });
  return { ...engine, runtimeId: SOCIAL_CHAT_RUNTIME_ID, pack,
    ...(turnQueue ? { flush: turnQueue.flush, inspectDshRuntime: turnQueue.inspect } : {}),
    saveSessionToFile: filePath => turnQueue ? turnQueue.saveSessionToFile(filePath) : dshStorage === undefined
      ? store.saveSessionToFile(filePath, engine.getState()) : store.saveSessionToFile(filePath, engine.getState(), { dshStorage }),
    renderPlayerHtml: renderOptions => shellModule.renderSocialChatHtml({ pack, state: engine.getState(), options: renderOptions }),
    mount: (containerEl, callbacks = {}) => shellModule.mountSocialChatShell(containerEl, {
      pack, getState: engine.getState, onSendMessage: engine.sendPlayerMessage,
      onSwitchRoom: engine.switchRoom, onAutonomousTick: engine.runAutonomousChatter,
      onStopAutonomous: engine.stopAutonomousChatter, onPostMoment: engine.postMoment,
      onLikeMoment: engine.likeMoment, onCommentMoment: engine.commentOnMoment, ...callbacks,
    }),
  };
}
