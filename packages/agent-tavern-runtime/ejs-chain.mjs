import { usesStCharacterFilters, writerLore } from './writer-isolation.mjs';
import { declaresCharacterFilter } from '../compatibility/st-compat/worldbook/character-filter.mjs';
import { createSandboxedEjsRenderer, hasEjsTemplate } from '../compatibility/st-compat/ejs-template-renderer.mjs';
import { promptJson } from '../prompt-cache/prompt-json.mjs';
import { applyStPromptRegex } from '../compatibility/st-compat/regex/index.mjs';
import { applyWorkshopRegex } from '../compatibility/workshop-semantics.mjs';
import { displayHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { bookMacroScope, drawnBookEntry, expandBookMacros, literalTemplateMacros, worldbookTemplateSource } from './worldbook-current-state.mjs';
import { clone, failure } from './protocol.mjs';
import { initialState } from './pack.mjs';
import { savedMessages } from './message-history.mjs';

// 参考/复用自：st-shell-session.mjs 的只读上下文与错误接点；renderer 许可见其 NOTICE。
export const agentEjsRenderer = createSandboxedEjsRenderer();

// A getwi index describes exactly this reader's book. Resolve a row only
// when the template reads it; other entries can contain unrelated draws.
const promptBooks = new WeakMap();
function promptBook(name, visible, entryText) {
  const original = agentEjsRenderer.prepareBook(visible);
  const resolved = new Map();
  const project = row => ({ ...row, content: entryText(row) });
  const book = { name, get entries() {
    // A caller asking for the ordinary array owns that copy from now on.
    const entries = visible.map(row => project(clone(row)));
    Object.defineProperty(book, 'entries', { value: entries, writable: true, enumerable: true, configurable: true });
    promptBooks.delete(book);
    return entries;
  } };
  promptBooks.set(book, { index: original.index, read(i) {
    if (i === -1) return JSON.stringify(visible.map(project));
    if (!resolved.has(i)) resolved.set(i, JSON.stringify(project(JSON.parse(original.read(i)))));
    return resolved.get(i);
  } });
  return book;
}

async function renderTemplate(source, data, renderer, destination) {
  const book = data.worldbooks?.[0];
  const preparedBook = destination === 'prompt' && renderer === agentEjsRenderer && promptBooks.get(book);
  if (!preparedBook) return renderer.render(source, data, { destination });
  // Each template still gets a fresh VM. Only the immutable row strings are shared.
  const prompt = renderer.createPromptSession({ ...data, worldbooks: [{ name: book.name, entries: [] }] }, { preparedBook });
  try { return await prompt.render(source); }
  finally { prompt.close(); }
}

// Conditions read the same starting values without building a history or a VM.
export function agentEjsVariables(pack, session) {
  return { ...clone(session.helperData?.character ?? pack.originalHelper?.character ?? {}),
    ...clone(session.chatVariables ?? {}), stat_data: clone(session.state) };
}

export function agentEjsContext({ pack, session, input, characterFilterContext, userPersonaDesc = '' }) {
  const entries = pack.stCompatibility.worldbook.entries;
  const access = usesStCharacterFilters(pack)
    ? new Set(writerLore(pack, session, undefined, characterFilterContext).map(row => row.id)) : null;
  const visible = access ? entries.filter(row => !declaresCharacterFilter(row) || access.has(row.id)) : entries;
  const rules = pack.workshopSemantics?.enabled ? pack.stCompatibility.regexScripts ?? pack.displayRules : pack.displayRules;
  // Helper indices include commands and omit the synthetic user turn of a trigger.
  // Keep hidden comments as empty slots so a later floor never changes identity.
  const history = savedMessages(session).map(({ messageId, role, text, state, command }) => {
    if (command === 'comment') return { role: 'system', content: '', is_hidden: true };
    const data = clone(session.helperData?.messages?.[messageId] ?? {});
    if (state !== undefined) data.stat_data = clone(state);
    else delete data.stat_data;
    return { role, content: text, data };
  });
  if (input) {
    if (session.pendingInput) history.at(-1).content = input;
    else history.push({ role: 'user', content: input });
  }
  const ordinarySt = pack.cardOrigin?.family === 'legacy-st' && !pack.workshopSemantics?.enabled && !pack.stCompatibility.worldbook.groupIsCategory;
  const macros = displayHostMacros({ rules, char: pack.characters[0].name, user: session.userName,
    messageVariables: false, lastMessageId: history.length - 1 });
  const names = ordinarySt && literalTemplateMacros(bookMacroScope({ ...macros, persona: userPersonaDesc,
    char: pack.characters[0].nickname ?? macros.char }));
  function entryText(row) {
    if (ordinarySt) return expandBookMacros(worldbookTemplateSource(drawnBookEntry(row, session), rules, names), names);
    return applyStPromptRegex(row.content ?? '', rules, { placement: 5, isUser: false, macros }).text
      .replace(/\{\{(user|char)\}\}/gi, (_, key) => macros[key.toLowerCase()]);
  }
  const messages = history.map((row, index) => row.is_hidden ? row : ({ ...row, content: pack.workshopSemantics?.enabled || pack.stCompatibility.worldbook.groupIsCategory
    ? applyWorkshopRegex(row.content, rules, { channel: 'prompt', role: row.role, isUser: row.role === 'user', macros,
      depth: history.length - index - 1 }).text
    : applyStPromptRegex(row.content, rules, { isUser: row.role === 'user', macros, depth: history.length - index - 1 }).text }));
  const name = pack.stCompatibility.worldbook.name ?? pack.title ?? pack.characters[0].name;
  return { variables: agentEjsVariables(pack, session),
    variableScopes: { local: clone(session.chatVariables ?? {}),
      character: clone(session.helperData?.character ?? pack.originalHelper?.character ?? {}), initial: { stat_data: initialState(pack, session) } }, messages,
    worldbooks: [ordinarySt ? promptBook(name, visible, entryText) :
      { name, entries: visible.map(row => ({ ...clone(row), content: entryText(row) })) }],
    userName: macros.user, assistantName: macros.char, charName: macros.char };
}

function requiredOutput(result, location, bound) {
  if (result.ok) return bound ? bound.restore(result.text) : result.text;
  const original = value => bound && typeof value === 'string' ? bound.original(value) : value;
  const error = result.error;
  throw failure(error.code, original(result.text), {
    ejsOriginal: original(result.original), ejsError: bound ? { ...error, message: original(error.message) } : error,
    ...(location ? { ejsLocation: location } : {}),
  });
}

export async function requireAgentEjs(source, context, renderer = agentEjsRenderer, location, destination = 'prompt') {
  return requiredOutput(await renderTemplate(source, context, renderer, destination), location);
}

async function renderJson(value, context, renderer, location) {
  if (typeof value === 'string') return hasEjsTemplate(value) ? requireAgentEjs(value, context, renderer, location) : value;
  if (Array.isArray(value)) return Promise.all(value.map((row, index) => renderJson(row, context, renderer, `${location}[${index}]`)));
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, row] of Object.entries(value)) result[key] = await renderJson(row, context, renderer, `${location}.${key}`);
  return result;
}

function withWorldInfo(data, author) {
  return { ...data, world_info: { ...clone(author), uid: author.uid ?? author.sourceId ?? author.id,
    world: data.worldbooks[0].name } };
}

// Per writer request, including capacity retries. The same rendered value supplies
// both the recursive buffer and the delivered entry, never a second evaluation.
export function recursiveEntryRenderer({ pack, session, input, characterFilterContext, userPersonaDesc, ejsRenderer = agentEjsRenderer, signal }) {
  const rendered = new Map();
  let data;
  return async (entry, source, bound) => {
    signal?.throwIfAborted();
    const prior = rendered.get(entry.id);
    if (prior?.source === source) return prior.text;
    data ??= agentEjsContext({ pack, session, input, characterFilterContext, userPersonaDesc });
    const output = await renderTemplate(bound?.text ?? source, withWorldInfo(data, entry), ejsRenderer, 'prompt');
    const text = requiredOutput(output, 'worldbook.' + entry.id, bound);
    signal?.throwIfAborted();
    rendered.set(entry.id, { source, text });
    return text;
  };
}

/** Capture authored blocks after selection, before JSON/layout/image projection. No history rewriting. */
export function prepareAgentEjsMessages({ messages, prefix, pack, session, input, characterFilterContext, userPersonaDesc, ejsRenderer = agentEjsRenderer }) {
  if (!pack.stCompatibility) return null;
  const slots = messages.map(() => []);
  const add = (index, source, render, location) => {
    if (!hasEjsTemplate(source)) return;
    let start = messages[index].content.indexOf(source);
    while (start >= 0 && slots[index].some(slot => start < slot.end && start + source.length > slot.start))
      start = messages[index].content.indexOf(source, start + 1);
    if (start < 0) throw failure('ST_EJS_BINDING', '已选择的模板块未进入对应请求消息', { ejsLocation: location });
    slots[index].push({ start, end: start + source.length, source, render, location });
  };
  const context = () => agentEjsContext({ pack, session, input, characterFilterContext, userPersonaDesc });
  const json = (data, location) => async () => JSON.stringify(await renderJson(data, context(), ejsRenderer, location));
  if (hasEjsTemplate(prefix)) {
    const fragment = promptJson(prefix, value => value.format === pack.format && Array.isArray(value.characters));
    const source = prefix.slice(fragment.start, fragment.end);
    const prefixIndex = messages.findIndex(message => message.content.includes(source));
    if (prefixIndex >= 0) add(prefixIndex, source, json(fragment.value, 'card'), 'card');
  }
  const characters = JSON.stringify(pack.characters);
  if (pack.workshopSemantics?.enabled && hasEjsTemplate(characters)) {
    const index = messages.findIndex(message => message.worldbookEntryIds && message.content.includes(characters));
    if (index >= 0) add(index, characters, json(pack.characters, 'characters'), 'characters');
  }
  // uiTemplates is a projection of committed values, not another authored EJS block.
  const authoredKeys = ['currentChapter', 'actionCatalog', 'directory', 'recalledWorldbook', 'uiTemplateDefinitions', 'authoredCard'];
  const tailIndex = messages.findLastIndex(message => message.kind !== 'worldbook' && message.content.includes('{"currentChapter":'));
  if (tailIndex >= 0 && hasEjsTemplate(messages[tailIndex].content)) {
    const fragment = promptJson(messages[tailIndex].content, value => Object.hasOwn(value, 'authoritativeState') && Object.hasOwn(value, 'currentChapter'));
    const keys = [...authoredKeys, 'stateFieldRules', 'opening'];
    const authored = Object.fromEntries(keys.filter(key => fragment.value[key] !== undefined).map(key => [key, fragment.value[key]]));
    authored.currentBeat = { title: fragment.value.currentBeat.title, outline: fragment.value.currentBeat.outline };
    if (hasEjsTemplate(JSON.stringify(authored))) {
      const source = messages[tailIndex].content.slice(fragment.start, fragment.end);
      add(tailIndex, source, async () => {
        const rendered = await renderJson(authored, context(), ejsRenderer, 'card-tail');
        return JSON.stringify({ ...fragment.value, ...rendered, currentBeat: { ...fragment.value.currentBeat, ...rendered.currentBeat } });
      }, 'card-tail');
    }
  }
  const sceneIndex = messages.findIndex(message => message.kind === 'writer-context');
  if (sceneIndex >= 0) {
    for (const match of messages[sceneIndex].content.matchAll(/<([\w]+)>\n([\s\S]*?)\n<\/\1>/gu)) {
      if ((match[1] !== 'currentBeat' && !authoredKeys.includes(match[1])) || !hasEjsTemplate(match[2])) continue;
      const value = JSON.parse(match[2]);
      const authored = match[1] === 'currentBeat' ? { title: value.title, outline: value.outline } : value;
      add(sceneIndex, match[0], async () => {
        const rendered = await renderJson(authored, context(), ejsRenderer, `card-tail.${match[1]}`);
        return `<${match[1]}>\n${JSON.stringify(match[1] === 'currentBeat' ? { ...value, ...rendered } : rendered)}\n</${match[1]}>`;
      }, `card-tail.${match[1]}`);
    }
  }
  for (const [index, message] of messages.entries()) {
    if (message.kind === 'author_note' || message.kind === 'mes_example') add(index, message.content, null, message.kind);
    if (message.id === 'opening' && hasEjsTemplate(session.opening))
      add(index, context().messages[0].content, null, 'opening');
  }
  if (!slots.some(rows => rows.length)) return null;
  return (async () => {
    const data = context(), result = [...messages];
    for (const [index, rows] of slots.entries()) {
      let content = messages[index].content;
      for (const slot of rows.sort((a, b) => b.start - a.start)) {
        const text = slot.render ? await slot.render() : await requireAgentEjs(slot.source, data, ejsRenderer, slot.location);
        content = content.slice(0, slot.start) + text + content.slice(slot.end);
      }
      if (rows.length) result[index] = { ...messages[index], content };
    }
    return result;
  })();
}

/** An un-awaited EJS request must not become an empty JSON/spread request. */
export function awaitableEjsRequest(promise) {
  return new Proxy(promise, {
    get(target, key) {
      if (['then', 'catch', 'finally'].includes(key)) return target[key].bind(target);
      throw failure('ST_EJS_AWAIT_REQUIRED', '含 EJS 的 buildWriterRequest 必须 await 后再使用请求');
    },
    ownKeys() { throw failure('ST_EJS_AWAIT_REQUIRED', '含 EJS 的 buildWriterRequest 必须 await 后再展开请求'); },
  });
}
