import { isDeepStrictEqual } from 'node:util';
import { assertStJson } from '../../st-shell-semantics.mjs';
import { hasClassicStMvuCore } from '../mvu-helpers.mjs';
import { safeBoundBookEntries, safeJson } from '../../../client/runtime-shell/custom-ui/protocol.mjs';
import { compileStDomAliasDeclaration } from './dom-aliases.mjs';
import { MVU_EVENTS, mvuEventCommand, buildMvuData } from '../mvu-protocol.mjs';
import { projectChatMessage } from '../chat-message-updates.mjs';
import { dispatchStCommand } from '../slash-commands.mjs';
import { projectHelperWorldbook } from './helper-read-contract.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });

// The state alone is not a previous event source: the author can remove
// stat_data from a message without clearing the live session state.
function hasClassicBaseline(before, point) {
  if (!point?.state || !isDeepStrictEqual(point.state, before.state)) return false;
  for (let i = before.messages.length - 1; i >= 0; i--) {
    const row = before.messages[i];
    const data = row.variables ? row.variables[row.swipe_id ?? 0] : row.data;
    if (data?.stat_data !== undefined) return isDeepStrictEqual(data.stat_data, point.state);
  }
  return false;
}

/** Closed over exactly one session: no catalogue, credentials or arbitrary scope parameter. */
export function createStSessionCardApi({ session, currentMessageId = 0, currentScriptId = 'card', iframeType = 'message', card, capabilityGate, handlers = {} } = {}) {
  const original = session.compiled.original;
  const source = original?.data ?? original?.character ?? original;
  const stDomAliases = compileStDomAliasDeclaration(source?.extensions?.rph_st_dom_aliases);
  const assertDomAlias = selector => {
    if (!stDomAliases.includes(selector)) throw fail('ST_API_DOM_SELECTOR_UNSUPPORTED', `该选择器未支持：${selector}`);
    if (!capabilityGate) throw fail('CUSTOM_UI_CAPABILITY_DENIED', '此作品卡尚未明确授权该能力');
    capabilityGate.assertGranted(card, 'card_iframe');
  };
  const capabilities = capabilityGate?.bindScript({ card, handlers: {
    auto_send_message: ({ payload }) => session.send(payload.text), ...handlers,
  } });
  const messages = () => session.readSnapshot().messages;
  const index = value => {
    const list = messages(), n = value === 'latest' || value === undefined ? list.length - 1 : Number(value);
    const resolved = n < 0 ? list.length + n : n;
    if (!Number.isSafeInteger(resolved) || resolved < 0 || resolved >= list.length) throw fail('ST_API_MESSAGE_ID', '当前会话没有该楼层');
    return resolved;
  };
  const options = (value = { type: 'message', message_id: 'latest' }) => {
    if (value?.type === 'global') throw fail('ST_API_SCOPE', '本壳 global 恒为空，不开放跨卡变量；getAllVariables 是作品／会话隔离投影，不是原生 global，见 docs/tavernhelper-first-three-20261130.md');
    const fields = value?.type === 'message' ? ['type', 'message_id'] : value?.type === 'script' ? ['type', 'script_id'] : ['type'];
    if (!value || !['message', 'chat', 'character', 'script'].includes(value.type) || Object.keys(value).some(key => !fields.includes(key)))
      throw fail('ST_API_SCOPE', '卡片只能访问当前作品与当前会话变量');
    return { ...value, ...(value.type === 'message' ? { message_id: index(value.message_id) } : {}),
      ...(value.type === 'script' ? { script_id: value.script_id ?? currentScriptId } : {}) };
  };
  const subscriptions = new Set();
  const promptOwner = Symbol('card-scan-prompts');
  let closed = false, previous, unsubscribe, suppressMessageRefresh = false, writingMessages = false;
  const publish = (event, args, revision) => {
    for (const listener of subscriptions) listener(safeJson({ event, args, revision,
      ...(session.compiled.mvuProtocol?.enabled && Object.values(MVU_EVENTS).includes(event) ? { protocol: 'mvu/v1' } : {}) }));
  };
  const observe = (_state, received) => {
    const next = session.readSnapshot(), before = previous; previous = next;
    if (next.revision === before.revision) return;
    for (const [i, row] of next.messages.entries()) {
      const prior = before.messages.find(item => item.id === row.id);
      if (row.role === 'assistant' && received?.messageId === row.id) publish('message_received', [i, received.type], next.revision);
      else if (!prior) publish(row.role === 'user' ? 'message_sent' : 'message_received', [i], next.revision);
      if (prior && !suppressMessageRefresh && ['content', 'name', 'role', 'is_hidden', 'swipe_id'].some(key => row[key] !== prior[key])) publish('message_updated', [i], next.revision);
      const oldData = prior?.data, data = row.data;
      if (data?.stat_data !== undefined && JSON.stringify(oldData) !== JSON.stringify(data)) {
        if (session.compiled.mvuProtocol?.enabled && next.mvuProtocol) {
          // Regeneration settles against the pre-turn state. The prior reply is a
          // sibling, not the input to this calculation (unlike a continuation).
          const point = received?.type === 'regenerate' && received.messageId === row.id && row.role === 'assistant' &&
            prior?.role === 'assistant' && prior === before.messages.at(-1) && before.messages.at(-2)?.role === 'user'
            ? row.settlementCheckpoint : undefined;
          const old = point?.state && point.mvuProtocol?.registration && JSON.stringify(point.mvuProtocol) === JSON.stringify(next.mvuProtocol)
            ? buildMvuData(point.state, point.state, point.mvuProtocol.registration, before.messages.at(-3)?.data?.initialized_lorebooks ?? {})
            : oldData ?? before.messages.at(-1)?.data ?? buildMvuData(before.state, before.state, before.mvuProtocol?.registration);
          if (!before.mvuProtocol) publish(MVU_EVENTS.VARIABLE_INITIALIZED, [data, row.swipe_id ?? 0], next.revision);
          else {
            publish(MVU_EVENTS.VARIABLE_UPDATE_STARTED, [old], next.revision);
            const commands = (row.variableEvidence ?? []).map(mvuEventCommand);
            publish(MVU_EVENTS.COMMAND_PARSED, [old, commands, row.content], next.revision);
          }
          publish(MVU_EVENTS.VARIABLE_UPDATE_ENDED, [data, old], next.revision);
          publish(MVU_EVENTS.BEFORE_MESSAGE_UPDATE, [{ variables: data, message_content: row.content }], next.revision);
        } else if (!prior && row.role === 'assistant' && row === next.messages.at(-1) &&
            received?.type === 'normal' && received.messageId === row.id && !session.compiled.mvuProtocol?.enabled &&
            !session.compiled.mvuSubmitUpdate?.enabled && hasClassicStMvuCore(session.compiled) &&
            hasClassicBaseline(before, row.settlementCheckpoint)) {
          if (!isDeepStrictEqual(data.stat_data, row.settlementCheckpoint.state))
            publish(MVU_EVENTS.VARIABLE_UPDATE_ENDED, [data], next.revision);
        } else publish(oldData?.stat_data === undefined ? 'mag_variable_initialized' : 'mag_variable_update_ended', [data], next.revision);
      }
    }
  };
  const api = {
    injectPrompts(prompts, option = {}) {
      if (!capabilityGate) throw fail('CUSTOM_UI_CAPABILITY_DENIED', '此作品卡尚未明确授权扫描源注入');
      capabilityGate.assertGranted(card, 'card_iframe');
      if (!Array.isArray(prompts) || Object.keys(option ?? {}).length || prompts.some(row => !row ||
        typeof row.id !== 'string' || !row.id || typeof row.content !== 'string' || row.position !== 'none' ||
        row.should_scan !== true || row.depth !== 0 || !['system', 'user', 'assistant'].includes(row.role) ||
        Object.keys(row).some(key => !['id', 'content', 'position', 'should_scan', 'depth', 'role'].includes(key))))
        throw fail('ST_API_NATIVE_ONLY', '本批只支持数据型 none/should_scan 扫描源；其它注入位置、filter、once 仅原生支持');
      session.injectScanPrompts(promptOwner, safeJson(prompts), () => capabilityGate.isGranted(card, 'card_iframe'));
    },
    'st.prompt.remove': ids => session.removeScanPrompts(promptOwner, ids),
    'mvu.enabled': () => session.compiled.mvuProtocol?.enabled === true,
    'mvu.registerMvuSchema': (input, options) => session.registerMvuSchema(input, options),
    'mvu.getMvuData': () => session.getMvuData(),
    'mvu.parseMessage': (text, oldData) => session.parseMvuMessage(text, oldData ?? undefined),
    'mvu.replaceMvuData'(data, revision, variableOption = { type: 'message', message_id: 'latest' }) {
      const target = options(variableOption ?? { type: 'message', message_id: 'latest' });
      if (target.type !== 'message' || target.message_id !== messages().length - 1)
        throw fail('ST_MVU_SCOPE', 'MVU 完整协议替换只能作用于当前会话最新楼层；历史/其它域请使用原变量 API');
      return session.replaceMvuData(data, revision);
    },
    'st.dom.readMessages'(selector) {
      assertDomAlias(selector);
      if (!['.mes', '.mes_block', '.mes_text'].includes(selector)) throw fail('ST_API_DOM_SELECTOR_UNSUPPORTED', `该选择器未支持：${selector}`);
      return api.getChatMessages('0-').map(({ message_id, message, role }) => ({ message_id, message, role }));
    },
    'st.dom.send'(payload) { assertDomAlias('#send_but'); return api.auto_send_message(payload); },
    'st.command': payload => dispatchStCommand(session, payload.command, { expectedRevision: payload.expectedRevision }),
    network_fetch: payload => capabilities ? capabilities.request({ capability: 'network_fetch', payload }) : Promise.reject(fail('CUSTOM_UI_CAPABILITY_DENIED', '卡片未获网络能力')),
    auto_send_message: payload => capabilities ? capabilities.request({ capability: 'auto_send_message', payload }) : Promise.reject(fail('CUSTOM_UI_CAPABILITY_DENIED', '卡片未获发送能力')),
    invoke_model: payload => capabilities ? capabilities.request({ capability: 'invoke_model', payload }) : Promise.reject(fail('CUSTOM_UI_CAPABILITY_DENIED', '卡片未获模型能力')),
    getVariables(option) { const target = options(option); return safeJson(session.readCardVariables(target)); },
    // 本项目按隔离投影契约独立实现：global 为空，后读的作用域浅覆盖前者。
    getAllVariables() {
      if (!['message', 'script'].includes(iframeType)) throw fail('ST_API_IFRAME_TYPE', '全部变量投影需要消息或脚本 iframe 身份');
      const projection = {};
      Object.assign(projection, session.readCardVariables({ type: 'character' }));
      if (iframeType === 'script') Object.assign(projection,
        session.readCardVariables({ type: 'script', script_id: currentScriptId }));
      Object.assign(projection, session.readCardVariables({ type: 'chat' }));
      if (iframeType === 'message') {
        const current = index(currentMessageId);
        for (const [messageId, row] of messages().entries()) {
          if (messageId > current) break;
          const active = row.variables?.[row.swipe_id ?? 0]
            ?? session.readCardVariables({ type: 'message', message_id: messageId });
          Object.assign(projection, active);
        }
      }
      return safeJson(projection);
    },
    replaceVariables(value, option) { assertStJson(value); return session.writeCardVariables(safeJson(value), options(option), 'replace').then(() => undefined); },
    insertOrAssignVariables(value, option) { assertStJson(value); return session.writeCardVariables(safeJson(value), options(option), 'merge').then(result => safeJson(result)); },
    getLastMessageId: () => messages().length - 1,
    getCurrentMessageId: () => index(currentMessageId),
    async setChatMessages(rows, option = {}) {
      if (writingMessages) throw fail('ST_SESSION_BUSY', '已有脚本消息提交在途');
      writingMessages = true;
      suppressMessageRefresh = option.refresh === 'none';
      try { await session.setChatMessages(rows, option); } finally { suppressMessageRefresh = false; writingMessages = false; }
    },
    getChatMessages(range = '0-{{lastMessageId}}', option = {}) {
      const list = messages(); const source = String(range).replaceAll('{{lastMessageId}}', String(list.length - 1))
        .replaceAll('{{messageId}}', String(currentMessageId));
      let start, end;
      if (/^-?\d+$/.test(source)) start = end = Number(source);
      else { const match = /^(-?\d+)-(-?\d*)$/.exec(source); if (!match) throw fail('ST_API_MESSAGE_RANGE', '消息范围无效'); start = Number(match[1]); end = match[2] ? Number(match[2]) : list.length - 1; }
      if (start < 0) start += list.length; if (end < 0) end += list.length;
      [start, end] = [start, end].map(value => Math.max(0, Math.min(list.length - 1, value))).sort((a, b) => a - b);
      return list.flatMap((row, i) => i < start || i > end || option.role && option.role !== 'all' && row.role !== option.role ||
        option.hide_state === 'hidden' && !row.is_hidden || option.hide_state === 'unhidden' && row.is_hidden ? [] : [projectChatMessage(row, i,
        row.role === 'user' ? '玩家' : session.compiled.card.data.name, session.readCardVariables({ type: 'message', message_id: i }), option.include_swipes)]).map(row => safeJson(row));
    },
    getWorldbookNames: () => [session.compiled.book.name ?? session.compiled.card.data.name],
    getWorldbook(name) {
      const book = projectHelperWorldbook(session.readSessionBook?.() ?? session.compiled.book, session.compiled.card.data.name);
      if (name !== book.name) throw fail('ST_API_SCOPE', '世界书未绑定到当前作品');
      return safeBoundBookEntries(book.entries);
    },
    getCharWorldbookNames(selector = 'current') {
      if (selector !== 'current') throw fail('ST_API_NATIVE_ONLY', '本壳只读取当前作品绑定的世界书；其它角色选择仅原生支持');
      return { primary: session.compiled.book.name ?? session.compiled.card.data.name, additional: [] };
    },
  };
  return Object.freeze({ stDomAliases, async dispatch(method, args = []) {
    if (closed) throw fail('ST_API_CLOSED', '当前卡片 API 已关闭');
    if (!Object.hasOwn(api, method)) throw fail('ST_API_UNIMPLEMENTED', '该卡片 API 尚未接入');
    return await api[method](...args);
  }, subscribeEvents(listener) {
    if (closed) throw fail('ST_API_CLOSED', '当前卡片事件通道已关闭');
    if (!subscriptions.size) { previous = session.readSnapshot(); unsubscribe = session.subscribeState(observe); }
    subscriptions.add(listener);
    return () => { subscriptions.delete(listener); if (!subscriptions.size) { unsubscribe?.(); unsubscribe = undefined; } };
  }, close() { closed = true; unsubscribe?.(); subscriptions.clear(); session.removeScanPrompts(promptOwner); return capabilities?.close(); } });
}

/** This handler runs only behind the existing network_fetch card grant. */
export function createStNetworkFetchHandler({ fetch: fetcher = globalThis.fetch } = {}) {
  return async ({ payload, signal }) => {
    const url = new URL(payload.url);
    if (!['http:', 'https:'].includes(url.protocol)) throw fail('ST_NETWORK_URL', '网络请求须为 HTTP 或 HTTPS');
    const response = await fetcher(url, { method: payload.method ?? 'GET', headers: payload.headers, body: payload.body, credentials: 'omit', signal });
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await response.text() };
  };
}
