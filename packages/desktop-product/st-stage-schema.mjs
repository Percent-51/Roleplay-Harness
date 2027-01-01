import { MVU_EVENTS } from '../compatibility/st-compat/mvu-protocol.mjs';

const path = '/gh/StageDog/tavern_resource@a796a5da2cc5993182d2ed44ddefac156e11af1c/dist/util/mvu_zod.js';
export const localStageModules = ['https://cdn.jsdelivr.net', 'https://testingcf.jsdelivr.net']
  .flatMap(origin => [origin + path, origin + path.replace(/@[a-f0-9]{40}/, '')]);

// This function is serialized, never executed in the privileged process.
function installSchema({ chatId, swipes, characterJson, liveMessageSwipes }, events, compatible, specifiers) {
  const root = document.getElementById('rph-stage-app-root');
  if (!root || !window.TavernHelper || !window.z) return;
  const { getVariables: read, replaceVariables: commit, updateVariablesWith: rawUpdate,
    getChatMessages: readMessages, eventOn, eventOff, eventEmit } = window.TavernHelper;
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const record = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
  function validate(value, depth = 0) {
    if (depth > 48) fail('ST_STAGE_SCHEMA_DATA');
    if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)) return;
    if (!record(value) && !Array.isArray(value)) fail('ST_STAGE_SCHEMA_DATA');
    for (const [name, item] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(name)) fail('ST_STAGE_SCHEMA_DATA');
      validate(item, depth + 1);
    }
  }
  function parse(schema, variables) {
    if (!record(variables)) fail('ST_STAGE_SCHEMA_DATA');
    let result;
    try { result = schema.safeParse(structuredClone(variables.stat_data ?? {})); }
    catch { fail('ST_STAGE_SCHEMA_INVALID'); }
    if (!result.success || !record(result.data)) fail('ST_STAGE_SCHEMA_INVALID');
    const next = { ...variables, stat_data: result.data };
    validate(next);
    const json = JSON.stringify(next);
    if (new TextEncoder().encode(json).length > 2 ** 20) fail('ST_STAGE_SCHEMA_DATA');
    return JSON.parse(json);
  }
  let schema, receipt;
  function registerMvuSchema(candidate) {
    if (!(candidate instanceof window.z.ZodType)) fail('ST_STAGE_SCHEMA_TYPE');
    const messageId = window.getLastMessageId();
    parse(candidate, read({ type: 'message', message_id: messageId }));
    schema = candidate;
    receipt = Object.freeze({ protocol: 'stage-schema/v1', registered: true, messageId });
    return receipt;
  }
  const message = options => (options?.type ?? 'message') === 'message';
  const getVariables = options => {
    const value = read(options);
    return schema && message(options) ? parse(schema, value) : value;
  };
  const replaceVariables = async (value, options) => commit(schema && message(options) ? parse(schema, value) : value, options);
  const updateVariablesWith = async (update, options) => {
    // The bootstrap owns the revision at read time. Reading here then invoking
    // replaceVariables after await would stamp an old result with the new slot.
    if (liveMessageSwipes && message(options)) {
      return rawUpdate(async value => {
        const current = schema ? parse(schema, value) : value;
        const next = (await update(current)) ?? current;
        return schema ? parse(schema, next) : next;
      }, options, { returnCommitted: true });
    }
    const current = getVariables(options);
    return replaceVariables((await update(current)) ?? current, options);
  };
  // A single user floor maps to /send only, never to /trigger or an assistant write.
  async function createChatMessages(list) {
    if (!Array.isArray(list) || list.length !== 1 || list[0]?.role !== 'user' ||
        Object.keys(list[0]).some(k => !['role', 'message'].includes(k)) ||
        typeof list[0].message !== 'string' || !list[0].message.trim()) fail('ST_STAGE_MESSAGE_INPUT');
    const text = list[0].message.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return window.triggerSlash('/send "' + text + '"');
  }
  function getChatMessages(range, options) {
    return readMessages(range, options).map(row => ({ ...row,
      swipe_id: (liveMessageSwipes ? row.swipe_id : undefined) ?? swipes[row.message_id] ?? 0 }));
  }
  const api = { getChatMessages, registerMvuSchema, getVariables, replaceVariables, updateVariablesWith, createChatMessages };
  Object.assign(window, api);
  // Author wrappers stay inside this guest. The message port enforces grants independently.
  let slash = window.TavernHelper.triggerSlash;
  window.TavernHelper = Object.freeze({ ...window.TavernHelper, ...api,
    get triggerSlash() { return slash; }, set triggerSlash(fn) { if (typeof fn === 'function') slash = fn; } });
  window.Mvu = Object.freeze({ ...window.Mvu, getMvuData: getVariables, events: Object.freeze(events),
    registerMvuSchema, schemaStatus: () => receipt ?? { registered: false } });
  if (compatible) {
    const url = URL.createObjectURL(new Blob(['export const registerMvuSchema = window.registerMvuSchema;'], { type: 'text/javascript' }));
    const map = document.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({ imports: Object.fromEntries(specifiers.map(name => [name, url])) });
    document.head.append(map);
    window.addEventListener('pagehide', () => URL.revokeObjectURL(url), { once: true });
  }

  // The boot script has already transferred its port. Code looking for a chat
  // container on parent can now only mount on the guest's own document.
  Object.defineProperty(window, 'parent', { value: window });
  // An opaque origin has no lock namespace. Let callers detect that before requesting a lock.
  if (window.origin === 'null') Object.defineProperty(navigator, 'locks', { value: undefined });
  // sandbox blocks even a JS-only form before its submit handler runs. Dispatch
  // the local event only; neither a form action nor a navigation is permitted.
  window.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const button = event.composedPath().find(node =>
      (node instanceof HTMLButtonElement || node instanceof HTMLInputElement) && node.type === 'submit');
    const form = button?.form;
    if (!form || button.disabled) return;
    event.preventDefault();
    if (form.noValidate || button.formNoValidate || form.reportValidity())
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button }));
  });
  const chat = document.createElement('div');
  chat.id = 'chat'; root.append(chat);
  const rows = () => getChatMessages().map(row => Object.freeze({ mes: row.message, name: row.name, swipe_id: row.swipe_id,
    is_user: row.role === 'user', is_system: row.role === 'system', is_hidden: row.is_hidden }));
  const getCurrentCharacterName = () => rows().find(row => !row.is_user && !row.is_system)?.name ?? '';
  const eventTypes = Object.freeze(Object.fromEntries([
    'CHAT_CHANGED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED',
    'CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'GENERATION_STARTED', 'GENERATION_STOPPED', 'GENERATION_ENDED',
    'CHAT_COMPLETION_PROMPT_READY', 'GENERATE_AFTER_COMBINE_PROMPTS',
  ].map(key => [key, key.toLowerCase()])));
  const macros = new Map();
  function currentCharacter() {
    const { name, world } = JSON.parse(characterJson);
    const extensions = Object.freeze(world ? { world } : {});
    const character = Object.freeze({ name, data: Object.freeze({ extensions }) });
    return { characterId: 0, characters: Object.freeze([character]) };
  }
  const context = Object.freeze({ get chat() { return Object.freeze(rows()); }, getCurrentChatId: () => chatId,
    ...(characterJson && currentCharacter()),
    get name2() { return getCurrentCharacterName(); }, eventTypes,
    eventSource: Object.freeze({ on: eventOn, removeListener: eventOff, emit: eventEmit }),
    registerMacro: (name, fn) => { if (typeof fn === 'function') macros.set(name, fn); },
    unregisterMacro: name => macros.delete(name),
    substituteParams: text => String(text).replace(/{{([A-Za-z0-9_.-]+)}}/g, (match, name) => macros.has(name) ? macros.get(name)() : match),
  });
  window.SillyTavern = Object.freeze({ getContext: () => context });
  window.getCurrentCharacterName = getCurrentCharacterName;
  window.tavern_events = eventTypes;
  function render() {
    const messages = rows();
    while (chat.children.length > messages.length) chat.lastElementChild.remove();
    messages.forEach((row, i) => {
      let el = chat.children[i];
      if (!el) {
        el = document.createElement('div'); el.className = 'mes'; el.setAttribute('mesid', i);
        el.innerHTML = '<div class="mes_block"><div class="mes_text" hidden></div></div>';
        chat.append(el);
      }
      const text = el.querySelector('.mes_text');
      if (text && text.textContent !== row.mes) text.textContent = row.mes;
    });
  }
  render();
  eventOn(events.VARIABLE_UPDATE_ENDED, render);
  for (const type of ['message_sent', 'message_received']) eventOn(type, index => {
    render();
    return eventEmit(type === 'message_sent' ? eventTypes.USER_MESSAGE_RENDERED : eventTypes.CHARACTER_MESSAGE_RENDERED, index);
  });
}

export function stageSchemaScript(compatible) {
  return '<script>(' + installSchema.toString() + ')(__STAGE_IDENTITY__,' +
    JSON.stringify(MVU_EVENTS) + ',' + compatible + ',' + JSON.stringify(localStageModules) + ')</script>';
}
