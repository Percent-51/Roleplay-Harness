/** ST st-context.js + Helper predefine/event/variables semantics; binds the AT owner. */
export function installHelperHostContext(initial, identity, token) {
  const host = parent;
  let projection = initial, sequence = 0, tail = Promise.resolve(), publishedMessageCount = initial.messages.length;
  const pending = new Map(), events = new Map(), macros = new Map(), tools = new Map();
  const copy = value => JSON.parse(JSON.stringify(value));
  const unsupported = name => { throw Object.assign(Error(`SillyTavern.${name} 该成员未实现`), { code: 'ORIGINAL_HELPER_MEMBER_UNIMPLEMENTED' }); };
  const eventOn = (event, callback) => {
    if (!events.has(event)) events.set(event, []);
    const row = { callback }; events.get(event).push(row);
    return { stop: () => { const list = events.get(event); const index = list?.indexOf(row); if (index >= 0) list.splice(index, 1); } };
  };
  const eventEmit = async (event, ...args) => {
    for (const row of [...(events.get(event) ?? [])]) await row.callback(...args);
  };
  const eventOnce = (event, callback) => { const binding = eventOn(event, (...args) => { binding.stop(); return callback(...args); }); return binding; };
  const eventRemoveListener = (event, callback) => { const list = events.get(event); if (list) events.set(event, list.filter(row => row.callback !== callback)); };
  const eventClearAll = () => events.clear();
  const make = first => (event, callback) => { eventRemoveListener(event, callback); const binding = eventOn(event, callback); if (first) events.get(event).unshift(events.get(event).pop()); return binding; };
  const tavern_events = Object.freeze({ CHAT_CHANGED: 'chat_id_changed', MESSAGE_SENT: 'message_sent', MESSAGE_RECEIVED: 'message_received',
    MESSAGE_DELETED: 'message_deleted', CHARACTER_MESSAGE_RENDERED: 'character_message_rendered', GENERATION_STARTED: 'generation_started',
    GENERATION_ENDED: 'generation_ended', GENERATION_STOPPED: 'generation_stopped', CHAT_COMPLETION_SETTINGS_READY: 'chat_completion_settings_ready',
    WORLDINFO_UPDATED: 'worldinfo_updated' });
  Object.assign(window, { eventOn, eventOnce, eventEmit, eventRemoveListener, eventClearAll, eventMakeFirst: make(true), eventMakeLast: make(false),
    tavern_events, iframe_events: { GENERATION_ENDED: 'js_generation_ended' }, klona: copy });
  const fetch = window.fetch?.bind(window);
  if (fetch) window.fetch = (input, options) => input === '/version'
    ? Promise.resolve(new Response(JSON.stringify({ pkgVersion: '0.2.0', runtime: 'agent-tavern' }), { headers: { 'content-type': 'application/json' } }))
    : fetch(input, options);
  const report = error => parent.postMessage({ type: 'original-ui:error', token, code: error.code ?? 'ORIGINAL_HELPER_WRITE', message: error.message }, '*');
  const apiCall = operation => {
    const work = tail.then(() => new Promise((resolve, reject) => {
      const requestId = `${identity.scriptId}:api:${++sequence}`;
      pending.set(requestId, { resolve, reject });
      parent.postMessage({ type: 'original-ui:command', token, requestId, api: operation, scriptId: identity.scriptId,
        expectedRevision: window.__helperRevision }, '*');
    }));
    tail = work.catch(report); return work;
  };
  window.__helperFlush = () => tail;
  const messageIndex = value => {
    let number = value === undefined || value === 'latest' ? projection.messages.findLastIndex(row => !row.is_hidden) : Number(value);
    if (number < 0) number += projection.messages.length;
    if (!Number.isSafeInteger(number) || !projection.messages[number]) throw Error('写入楼层不存在');
    return number;
  };
  const getVariables = window.getVariables;
  const replaceVariables = (variables, option = { type: 'chat' }) => apiCall({ kind: 'variables', type: option.type,
    ...(option.type === 'message' ? { message_id: messageIndex(option.message_id) } : {}),
    ...(option.type === 'script' ? { script_id: identity.scriptId ?? option.script_id } : {}), variables: copy(variables) });
  window.getVariables = option => option?.type === 'global' ? copy(projection.context.extensionSettings.variables?.global ?? {}) : getVariables(option);
  const updateVariablesWith = async (updater, option = { type: 'chat' }) => { const value = await updater(window.getVariables(option)); await replaceVariables(value, option); return value; };
  const insertOrAssignVariables = (variables, option) => updateVariablesWith(value => Object.assign(value, variables), option);
  const deleteVariable = (key, option) => updateVariablesWith(value => { window._.unset(value, key); return value; }, option);
  const setChatMessages = (messages, options = {}) => {
    if (!['none', 'affected', 'all'].includes(options.refresh ?? 'affected')) throw Error('消息刷新模式无效');
    return apiCall({ kind: 'messages', messages: copy(messages) });
  };
  Object.assign(window, { replaceVariables, updateVariablesWith, insertOrAssignVariables, deleteVariable, setChatMessages,
    getTavernHelperVersion: async () => '4.12.2',
    getScriptInfo: () => projection.context.scriptInfo?.[identity.scriptId] ?? '',
    getCharWorldbookNames: () => ({ primary: projection.context.worldbook.name ?? null, additional: [] }),
    getCharLorebooks: () => ({ primary: projection.context.worldbook.name ?? null, additional: [] }),
    getLorebookEntries: async name => {
      if (name !== projection.context.worldbook.name) throw Error(`世界书未绑定：${name}`);
      const entries = await window.getWorldbook(name);
      return entries.map((row, index) => ({ ...row, uid: row.id ?? index, disable: row.enabled === false }));
    },
    getLorebookSettings: () => ({ selected_global_lorebooks: [], scan_depth: 2, ...(projection.context.extensionSettings.helperWorldbookSettings ?? {}) }),
    setLorebookSettings: settings => apiCall({ kind: 'settings', settings: { ...projection.context.extensionSettings, helperWorldbookSettings: copy(settings) } }),
  });
  const substitudeMacros = source => String(source).replace(/\{\{([^{}]+)\}\}/g, (whole, name) => {
    if (name === 'char') return projection.context.characterName;
    if (name === 'user') return projection.context.userName;
    if (name === 'lastMessageId') return String(window.getLastMessageId());
    return macros.has(name) ? String(macros.get(name)()) : whole;
  });
  window.substitudeMacros = substitudeMacros;
  const rawChat = () => projection.messages.map(row => ({ name: row.name, mes: row.text, is_user: row.role === 'user', is_system: row.is_hidden,
    extra: row.extra, variables: [row.data], swipe_id: 0, swipes: [row.text] }));
  let chat = rawChat(), settings = projection.context.extensionSettings;
  const context = new Proxy({
    get chat() { return chat; }, get chatMetadata() { return { variables: projection.chat }; }, get extensionSettings() { return settings; },
    get name1() { return projection.context.userName; }, get name2() { return projection.context.characterName; },
    getCurrentChatId: () => projection.context.sessionId, getCurrentLocale: () => 'zh-CN',
    get characters() { return [{ name: projection.context.characterName, avatar: projection.context.sessionId }]; }, characterId: 0,
    getCharacterCardFields: () => ({ name: projection.context.characterName }),
    saveSettingsDebounced: () => apiCall({ kind: 'settings', settings: copy(settings) }),
    saveChat: () => apiCall({ kind: 'messages', messages: chat.map((row, message_id) => ({ message_id, message: row.mes, swipes_data: row.variables })) }),
    registerMacro: (name, callback) => macros.set(name, callback), unregisterMacro: name => macros.delete(name),
    registerFunctionTool: definition => { if (typeof definition.action !== 'function') throw Error('工具缺 action'); tools.set(definition.name, definition); },
    unregisterFunctionTool: name => tools.delete(name), ToolManager: { isToolCallingSupported: () => false },
    loadWorldInfo: async name => ({ entries: Object.fromEntries((await window.getLorebookEntries(name)).map((row,index) => [row.uid ?? index,row])) }),
    eventSource: { on: eventOn, once: eventOnce, emit: eventEmit, removeListener: eventRemoveListener }, eventTypes: tavern_events,
    substituteParams: substitudeMacros, substituteParamsExtended: substitudeMacros,
  }, { get(target, key, receiver) { if (typeof key === 'symbol' || key in target) return Reflect.get(target, key, receiver); return unsupported(key); } });
  context.getContext = () => context;
  Object.defineProperty(window, 'SillyTavern', { configurable: true, get: () => context });
  window.TavernHelper = Object.freeze({ ...window.TavernHelper, getVariables: window.getVariables, replaceVariables, updateVariablesWith,
    insertOrAssignVariables, deleteVariable, setChatMessages, eventOn, eventEmit, getTavernHelperVersion: window.getTavernHelperVersion });
  const helper = document.createElement('div'); helper.id = 'tavern_helper'; helper.hidden = true;
  for (const id of projection.context.scriptIds) { const node = document.createElement('div'); node.dataset.scriptId = id; helper.append(node); }
  document.body.append(helper);
  const extensionPanel = document.createElement('div'); extensionPanel.id = 'extensions_settings2'; document.body.append(extensionPanel);
  let scriptButtons = copy(projection.context.extensionSettings.helperScriptButtons?.[identity.scriptId] ?? []);
  window.getScriptButtons = () => copy(scriptButtons);
  window.getButtonEvent = name => `${identity.scriptId}:${name}`;
  window.replaceScriptButtons = buttons => {
    scriptButtons = copy(buttons);
    return apiCall({ kind: 'settings', settings: { ...settings, helperScriptButtons: { ...settings.helperScriptButtons, [identity.scriptId]: scriptButtons } } });
  };
  window.appendInexistentScriptButtons = buttons => window.replaceScriptButtons([...scriptButtons,
    ...buttons.filter(button => !scriptButtons.some(previous => previous.name === button.name))]);
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host) return;
    if (data?.token === token && data.type === 'rph:panel-pagehide') {
      eventClearAll(); pending.clear(); macros.clear(); tools.clear(); return;
    }
    if (data?.token !== token || data.type !== 'original-ui:result') return;
    const task = pending.get(data.requestId); if (!task) return;
    pending.delete(data.requestId);
    if (data.error) task.reject(Object.assign(Error(data.error.message), data.error));
    else {
      const result = data.result?.result;
      if (result?.helperReadState) { projection = result.helperReadState; window.__helperReadProjection(projection); chat = rawChat(); }
      window.__helperRevision = result?.snapshot?.revision ?? window.__helperRevision;
      task.resolve(result);
    }
  });
  window.__helperContextPublish = async next => {
    const firstNewMessage = publishedMessageCount;
    publishedMessageCount = next.messages.length;
    projection = next; chat = rawChat(); window.__helperRevision = next.context.revision;
    if (JSON.stringify(settings) !== JSON.stringify(next.context.extensionSettings)) settings = copy(next.context.extensionSettings);
    for (let index = firstNewMessage; index < next.messages.length; index++)
      await eventEmit(next.messages[index].role === 'user' ? tavern_events.MESSAGE_SENT : tavern_events.MESSAGE_RECEIVED, index);
  };
  window.addEventListener('pagehide', () => { eventClearAll(); pending.clear(); macros.clear(); tools.clear(); });
}
