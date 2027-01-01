import { SlashCommandParser } from '/scripts/slash-commands/SlashCommandParser.js';
import { registerStHelperWorldbookFlush, settleStHelperMessageWrites, pauseStHelperMessageWrites } from '/__managed/unified-execution/unified-browser-runtime.mjs';

// Embedded import already has explicit native confirmation. Use the stock
// single-field update callback, not its full editor FormData/greeting rebuild.
const stUnifiedCharacterWrites = new Map();
async function withStUnifiedCharacterWrite(workId, operation) {
  const previous = stUnifiedCharacterWrites.get(workId) ?? Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(() => {}, () => {});
  stUnifiedCharacterWrites.set(workId, settled);
  try { return await result; }
  finally {
    if (stUnifiedCharacterWrites.get(workId) === settled) stUnifiedCharacterWrites.delete(workId);
  }
}
async function updateStUnifiedImportedWorld(workId, worldName) {
  return withStUnifiedCharacterWrite(workId, async () => {
  const update = SlashCommandParser.commands['char-update']?.callback;
  if (typeof update !== 'function') throw new Error('ST native char-update callback is unavailable');
  const context = getContext();
  const character = context.characters[context.characterId];
  if (character?.avatar !== workId || typeof character.chat !== 'string' || !character.chat) {
    throw new Error('ST native character chat pointer is unavailable for world import');
  }
  const chatName = character.chat;
  // getOneCharacter refreshes the entire card from disk. Persist the existing
  // native pointer first; never reload chat/metadata or regenerate the greeting.
  await st.updateRemoteChatName(context.characterId, chatName);
  const response = await fetch('/api/characters/get', { method: 'POST', headers: context.getRequestHeaders(),
    body: JSON.stringify({ avatar_url: workId }) });
  if (!response.ok || (await response.json()).chat !== chatName) {
    throw new Error('ST native character chat pointer did not persist');
  }
  const before = getContext();
  if (before.characters[before.characterId]?.avatar !== workId || before.characters[before.characterId]?.chat !== chatName) {
    throw new Error('ST native character identity changed before world update');
  }
  const updated = await update({ char: workId, world: worldName });
  if (updated !== workId) throw new Error('ST native character world update did not complete');
  const after = getContext();
  if (after.characters[after.characterId]?.avatar !== workId || after.characters[after.characterId]?.chat !== chatName) {
    throw new Error('ST native character identity changed after world update');
  }
  if (after.characters[after.characterId].data?.extensions?.world !== worldName) {
    throw new Error('ST native character world update did not refresh the current association');
  }
  });
}
async function persistStUnifiedSessionPointer(command) {
  return withStUnifiedCharacterWrite(command.workId, async () => {
  const context = identity(command);
  // Original open only changes the in-memory pointer in the reduced document.
  // Persist the verified native selection before ACK; do not reload its chat.
  await st.updateRemoteChatName(context.characterId, command.sessionId);
  identity(command);
  const response = await fetch('/api/characters/get', { method: 'POST', headers: context.getRequestHeaders(),
    body: JSON.stringify({ avatar_url: command.workId }) });
  if (!response.ok) throw new Error('ST native character chat pointer verification HTTP ' + response.status);
  if ((await response.json()).chat !== command.sessionId) {
    throw new Error('ST native character chat pointer did not persist');
  }
  identity(command);
  });
}
import { assertStUnifiedNativeClose, closeStUnifiedFromNative } from '/__managed/unified-execution/unified-browser-runtime.mjs';
// Managed ST 1.19.0 bridge. Source remains available at /__managed/bridge.js.
import * as st from '/script.js';
import { getContext } from '/scripts/st-context.js';
import { cancelDebounce } from '/scripts/utils.js';
import { Popup, POPUP_RESULT, POPUP_TYPE } from '/scripts/popup.js';
import { worldInfoCache, saveWorldInfo, world_info, selected_world_info, charUpdatePrimaryWorld, setWorldInfoButtonClass } from '/scripts/world-info.js';

const fragment = new URLSearchParams(location.hash.slice(1));
const token = fragment.get('managed') || fragment.get('manager');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let currentCommand = null;
const pendingWorldLinks = new Set();
const worldLinkIntents = new Map();
const nativeWorldImports = new Map();

function installNativeWorldImportBarrier() {
  const nativeComplete = Popup.prototype.complete;
  Popup.prototype.complete = async function (result) {
    // This stock 1.19.0 confirmation has no semantic id; its first heading is a fixed native literal.
    const embeddedImport = this.type === POPUP_TYPE.CONFIRM &&
      this.content.querySelector('h3')?.textContent === 'This character has an embedded World/Lorebook.';
    let workId, intent;
    if (embeddedImport && result >= POPUP_RESULT.AFFIRMATIVE) {
      const context = getContext();
      const character = context.characters[window.jQuery('#import_character_info').data('chid')];
      if (character) {
        workId = character.avatar;
        intent = { worldName: character.data.character_book.name || `${character.name}'s Lorebook` };
        nativeWorldImports.set(workId, intent);
      }
    }
    try {
      const value = await nativeComplete.call(this, result);
      if (!value && nativeWorldImports.get(workId) === intent) nativeWorldImports.delete(workId);
      return value;
    } catch (error) {
      if (nativeWorldImports.get(workId) === intent) nativeWorldImports.delete(workId);
      throw error;
    }
  };
}

async function settleNativeWorldImports() {
  const deadline = Date.now() + 15000;
  while (nativeWorldImports.size) {
    for (const intent of nativeWorldImports.values()) if (intent.error) throw intent.error;
    if (Date.now() > deadline) throw new Error('ST native embedded world book import is still active; keep the page and retry closing after it finishes');
    await wait(25);
  }
}

async function verifyWorldLink(workId, worldName) {
  const response = await fetch('/api/characters/get', { method: 'POST', headers: getContext().getRequestHeaders(),
    body: JSON.stringify({ avatar_url: workId }) });
  if (!response.ok) throw new Error(`ST world book character verification HTTP ${response.status}`);
  const character = await response.json();
  if (character.data?.extensions?.world !== worldName) throw new Error('ST imported world book association did not persist');
  const context = getContext();
  const active = context.characters[context.characterId];
  if (active?.avatar === workId && active.data?.extensions?.world !== worldName) {
    throw new Error('ST imported world book association is not active in the current character');
  }
}

async function verifyWorldFile(worldName) {
  const expected = worldInfoCache.get(worldName);
  const response = await fetch('/api/worldinfo/get', { method: 'POST', headers: getContext().getRequestHeaders(),
    body: JSON.stringify({ name: worldName }) });
  if (!response.ok || !expected || JSON.stringify(await response.json()) !== JSON.stringify(expected)) {
    throw new Error(`ST imported world book file did not persist (HTTP ${response.status})`);
  }
}

function installNativeWorldImportSave() {
  // ST 1.19.0 emits this change only after the user approves an embedded import and its file is saved.
  // Its importer omits the character-save handler; use the same native path as Link to World Info.
  window.jQuery('#character_world').on('change.managed-world-import', function () {
    const worldName = this.value;
    const context = getContext();
    const character = context.characters[context.characterId];
    if (!worldName || !character) return;
    const importing = [...nativeWorldImports].find(([, intent]) => intent.worldName === worldName);
    if (importing && importing[0] !== character.avatar) {
      importing[1].error = new Error('ST embedded world book target changed during import; return to its character and re-import explicitly');
      document.documentElement.dataset.managedRuntime = 'error';
      window.toastr.error('导入期间角色已变化。请回到原角色，检查同名书的覆盖影响后，通过 More... → Import Card Lore 重新导入。', '世界书关联未保存');
      return;
    }
    if (character.data?.extensions?.world === worldName) { nativeWorldImports.delete(character.avatar); return; }
    const workId = character.avatar;
    const intent = { worldName };
    worldLinkIntents.set(workId, intent);
    const operation = (async () => {
      try {
        await verifyWorldFile(worldName);
        intent.fileVerified = true;
        const active = getContext();
        if (active.characters[active.characterId]?.avatar !== workId) throw new Error('ST world book target changed before association save');
        await updateStUnifiedImportedWorld(workId, worldName);
        await verifyWorldLink(workId, worldName);
        if (worldLinkIntents.get(workId) === intent) worldLinkIntents.delete(workId);
      } catch (error) {
        intent.error = error;
        const current = getContext();
        if (current.characters[current.characterId]?.avatar === workId) setWorldInfoButtonClass(current.characterId, false);
        document.documentElement.dataset.managedRuntime = 'error';
        window.toastr.error(intent.fileVerified
          ? '世界书文件已保存，但角色关联尚未保存。请保留页面，通过 More... → Link to World Info 重试。'
          : '世界书文件尚未核实完整保存。请保留页面，检查同名书的覆盖影响后，通过 More... → Import Card Lore 重试。', '世界书关联未保存');
        console.error('Managed ST world book association:', error);
      }
    })();
    pendingWorldLinks.add(operation);
    nativeWorldImports.delete(workId);
    operation.finally(() => pendingWorldLinks.delete(operation)).catch(() => {});
  });
}

async function settleWorldLinks() {
  while (pendingWorldLinks.size) await Promise.all([...pendingWorldLinks]);
  for (const [workId, intent] of worldLinkIntents) {
    // A failed native edit is swallowed upstream. Only a verified user retry clears that failure.
    await verifyWorldFile(intent.worldName);
    await verifyWorldLink(workId, intent.worldName);
    worldLinkIntents.delete(workId);
  }
}

async function api(action, body) {
  const response = await fetch(`/__managed/${action}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Managed-Token': token, 'X-Managed-Document': window.__managedDocument.id,
      ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Managed bridge ${action} HTTP ${response.status}`);
  return response.json();
}

function identity(command) {
  const context = getContext();
  if (context.characters[context.characterId]?.avatar !== command.workId ||
      (command.sessionId !== null && context.chatId !== command.sessionId)) {
    throw new Error('ST bridge native identity mismatch');
  }
  return context;
}

async function verifySaved(command) {
  const context = identity(command);
  const expected = JSON.parse(JSON.stringify(context.chat));
  const expectedMetadata = JSON.parse(JSON.stringify(context.chatMetadata));
  const response = await fetch('/api/chats/get', {
    method: 'POST', headers: context.getRequestHeaders(),
    body: JSON.stringify({ avatar_url: command.workId, file_name: command.sessionId }),
  });
  if (!response.ok) throw new Error(`ST save verification HTTP ${response.status}`);
  const records = await response.json();
  if (!Array.isArray(records) || !records[0]?.chat_metadata?.integrity ||
      JSON.stringify(records[0].chat_metadata) !== JSON.stringify(expectedMetadata) ||
      JSON.stringify(records.slice(1)) !== JSON.stringify(expected)) {
    throw new Error('ST native save did not persist the current chat');
  }
  return { messageCount: expected.length, integrity: records[0].chat_metadata.integrity };
}

async function saveEditor(command) {
  identity(command);
  const fields = {
    description: '#description_textarea', personality: '#personality_textarea',
    scenario: '#scenario_pole', first_mes: '#firstmessage_textarea', mes_example: '#mes_example_textarea',
    system_prompt: '#system_prompt_textarea', post_history_instructions: '#post_history_instructions_textarea',
    creator_notes: '#creator_notes_textarea', creator: '#creator_textarea', character_version: '#character_version_textarea',
  };
  const expected = Object.fromEntries(Object.entries(fields).map(([key, selector]) => [key, document.querySelector(selector).value]));
  cancelDebounce(st.saveCharacterDebounced);
  // The native editor swallows HTTP errors. Observe its own request without replacing serialization or saving logic.
  const originalFetch = window.fetch;
  let savedResponse;
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
    if (url.pathname === '/api/characters/edit') savedResponse = response;
    return response;
  };
  try { await st.createOrEditCharacter(); }
  finally { window.fetch = originalFetch; }
  if (!savedResponse?.ok) throw new Error(`ST native character save failed (${savedResponse?.status ?? 'no request'})`);
  const context = identity(command);
  const response = await fetch('/api/characters/get', { method: 'POST', headers: context.getRequestHeaders(),
    body: JSON.stringify({ avatar_url: command.workId }) });
  if (!response.ok) throw new Error(`ST character verification HTTP ${response.status}`);
  const character = await response.json();
  const textareaValue = value => String(value).replace(/\r\n/g, '\n');
  for (const [key, value] of Object.entries(expected)) {
    // HTML multipart serialization uses CRLF, while textarea.value exposes LF.
    if (textareaValue(character.data?.[key] ?? character[key] ?? '') !== textareaValue(value)) {
      throw new Error(`ST native character field did not persist: ${key}`);
    }
  }
  if (document.querySelector('#character_popup').classList.contains('open')) document.querySelector('#character_popup_ok').click();
}

async function loadVerifiedSession(command, characterId) {
  let verifiedRead = false;
  let loadFailure;
  const originalFetch = window.fetch;
  window.fetch = async (...args) => {
    const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
    const body = command.snapshot && url.pathname === '/api/chats/get' ? JSON.parse(args[1].body) : null;
    const targetRead = body?.avatar_url === command.workId && body?.file_name === command.sessionId;
    let expectedSnapshot;
    if (targetRead) {
      verifiedRead = false;
      // Native regex consent may reload and legitimately save a greeting while open is pending.
      // Re-snapshot the last authorized disk state before *each* read, with writes locked during that read.
      expectedSnapshot = await api('read-snapshot', { id: command.id, workId: command.workId, sessionId: command.sessionId });
    }
    try {
      const response = await originalFetch(...args);
      if (targetRead) {
        try {
          if (!response.ok) throw new Error(`ST resume load HTTP ${response.status}`);
          const records = await response.clone().json();
          if (JSON.stringify(records) !== JSON.stringify(expectedSnapshot)) throw new Error('ST resume load differs from the existing native session');
          await api('allow-save', { id: command.id, workId: command.workId, sessionId: command.sessionId });
          verifiedRead = true;
        } catch (error) { loadFailure = error; throw error; }
      }
      return response;
    } catch (error) { if (targetRead) loadFailure = error; throw error; }
  };
  try {
    // Avoid creating an unrelated default chat during the first native character selection.
    getContext().characters[characterId].chat = command.sessionId;
    await st.selectCharacterById(characterId, { switchMenu: true });
    if (loadFailure) throw loadFailure;
    if (!verifiedRead || getContext().chatId !== command.sessionId) await st.openCharacterChat(command.sessionId);
    if (loadFailure) throw loadFailure;
    if (command.snapshot && !verifiedRead) throw new Error('ST resume target was not successfully read');
  } finally { window.fetch = originalFetch; }
}

async function claimConfirmedPreparation(command) {
  if (command.preparationExit !== true) return; // Original native caller's contract is unchanged.
  // APP_READY precedes native card selection. CHAT_CHANGED may await regex
  // consent; checkEmbeddedWorld opens a second Popup without awaiting it.
  // Both original continuations, including approved import persistence, must
  // finish before the adapter commits the writable open/close boundary.
  do {
    while (Popup.util.isPopupOpen()) await wait(25);
    await settleNativeWorldImports();
    await settleWorldLinks();
  } while (Popup.util.isPopupOpen());
  identity(command);
  await api('claim-open', { id: command.id });
}

registerStHelperWorldbookFlush(flushNativeWorlds);
async function flushNativeWorlds() {
  const context = getContext();
  const readWorld = async name => {
    const response = await fetch('/api/worldinfo/get', { method: 'POST', headers: context.getRequestHeaders(), body: JSON.stringify({ name }) });
    if (!response.ok) throw new Error(`ST world book read HTTP ${response.status}`);
    return response.json();
  };
  for (const name of worldInfoCache.keys()) {
    const expected = worldInfoCache.get(name);
    if (JSON.stringify(await readWorld(name)) === JSON.stringify(expected)) continue;
    const originalFetch = window.fetch;
    let savedResponse;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
      if (url.pathname === '/api/worldinfo/edit') savedResponse = response;
      return response;
    };
    try { await saveWorldInfo(name, expected, true); }
    finally { window.fetch = originalFetch; }
    if (!savedResponse?.ok || JSON.stringify(await readWorld(name)) !== JSON.stringify(expected)) {
      throw new Error(`ST world book pending edit did not persist (${savedResponse?.status ?? 'no request'})`);
    }
  }
  // Native world-info's private settings debounce applies this same assignment before saveSettings.
  world_info.globalSelect = selected_world_info;
}

async function execute(command) {
  if (command.operation === 'manager') return { workId: null, sessionId: null, manager: true };
  if (command.operation === 'close-manager') {
    const until = Date.now() + 15000;
    st.stopGeneration();
    while (st.isGenerating() || st.isChatSaving || window.__managedDocument.pending.size) {
      if (Date.now() > until) throw new Error('ST manager still has native operations in progress');
      await wait(50);
    }
    await settleNativeWorldImports();
    await settleWorldLinks();
    await flushNativeWorlds();
    const context = getContext();
    if (context.groupId) throw new Error('Close the active native group chat before completing management');
    if (context.characterId !== undefined) {
      const native = { workId: context.characters[context.characterId].avatar, sessionId: context.chatId };
      if (st.menu_type === 'character_edit') await saveEditor(native);
      await st.saveChatConditional();
      await verifySaved(native);
    }
    cancelDebounce(st.saveSettingsDebounced);
    const originalFetch = window.fetch;
    let savedResponse;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
      if (url.pathname === '/api/settings/save') savedResponse = response;
      return response;
    };
    try { await st.saveSettings(); }
    finally { window.fetch = originalFetch; }
    if (!savedResponse?.ok) throw new Error(`ST manager settings save failed (${savedResponse?.status ?? 'no request'})`);
    if (context.characterId !== undefined && !await st.closeCurrentChat()) throw new Error('ST manager could not detach its current native chat');
    return { workId: null, sessionId: null, closed: true };
  }
  if (command.operation === 'open') {
    const context = getContext();
    const characterId = context.characters.findIndex(character => character.avatar === command.workId);
    if (characterId < 0) throw new Error('ST target character is absent in the native UI');
    if (command.sessionId !== null) {
      await loadVerifiedSession(command, characterId);
      await claimConfirmedPreparation(command);
      await persistStUnifiedSessionPointer(command);
      await st.saveChatConditional();
      const evidence = await verifySaved(command);
      return { ...evidence, workId: command.workId, sessionId: command.sessionId };
    }
    await st.selectCharacterById(characterId, { switchMenu: true });
    st.select_selected_character(characterId, { switchMenu: true });
    identity(command);
    await claimConfirmedPreparation(command);
    const editor = document.querySelector('#character_popup');
    if (!editor.classList.contains('open')) document.querySelector('#advanced_div').click();
    if (!editor.classList.contains('open') || document.querySelector('#character_popup-button-h3').textContent !== getContext().characters[characterId].name) {
      throw new Error('ST advanced definitions did not open for the target character');
    }
    return { workId: command.workId, sessionId: null, editor: true };
  }
  if (command.operation === 'close') {
    identity(command);
    await assertStUnifiedNativeClose(command);
    const resumeHelperWrites = pauseStHelperMessageWrites();
    try {
    await settleStHelperMessageWrites();
    st.stopGeneration();
    const until = Date.now() + 15000;
    while (st.isGenerating() || st.isChatSaving) {
      if (Date.now() > until) throw new Error('ST generation/save is still active');
      await wait(50);
    }
    await settleNativeWorldImports();
    await settleWorldLinks();
    await flushNativeWorlds();
    const unifiedClose = await closeStUnifiedFromNative(command);
    if (unifiedClose) return { workId: command.workId, sessionId: command.sessionId, closed: unifiedClose.status === 'closed' };
    let evidence = {};
    if (command.sessionId !== null) {
      await st.saveChatConditional();
      evidence = await verifySaved(command);
    } else await saveEditor(command);
    if (!await st.closeCurrentChat()) throw new Error('ST refused to detach its current chat');
    return { ...evidence, workId: command.workId, sessionId: command.sessionId, closed: true };
    } finally { resumeHelperWrites(); }
  }
  throw new Error('Unknown managed ST command');
}

async function run() {
  if (!token) return;
  await window.__managedDocument.ready;
  document.documentElement.dataset.managedRuntime = 'waiting-app';
  // ST's EventEmitter replays APP_READY to late subscribers, including cached reloads.
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('ST APP_READY timeout')), 90000);
    st.eventSource.once(st.event_types.APP_READY, () => { clearTimeout(timeout); resolve(); });
  });
  // Native APP_READY listeners include asynchronous welcome rendering. Wait for the emitter's completed latch,
  // not merely our listener invocation, before selecting/rendering the managed chat.
  const appDeadline = Date.now() + 90000;
  while (!st.eventSource.autoFireLastArgs.has(st.event_types.APP_READY)) {
    if (Date.now() > appDeadline) throw new Error('ST APP_READY handlers did not finish');
    await wait(10);
  }
  document.documentElement.dataset.managedRuntime = 'app-ready';
  installNativeWorldImportBarrier();
  installNativeWorldImportSave();
  while (true) {
    const command = await api('command');
    if (command && command.id !== currentCommand) {
      currentCommand = command.id;
      try {
        // The private Group extender owns a separate verified open and returns
        // before the character branch. Preserve its existing claim contract.
        if (command.operation === 'open' && command.group && command.preparationExit === true) {
          await api('claim-open', { id: command.id });
        }
        const value = await execute(command);
        await api('ack', { id: command.id, ok: true, value });
        document.documentElement.dataset.managedRuntime = 'ready';
        // The successful close ACK retires this token. Its original loop must
        // stop here rather than requesting a new command from the closed lease.
        if (value.closed === true && ['close', 'close-manager'].includes(command.operation)) return;
      } catch (error) {
        await api('ack', { id: command.id, ok: false, error: error.message });
        document.documentElement.dataset.managedRuntime = 'error';
      }
    }
    await wait(200);
  }
}

run().catch(error => {
  document.documentElement.dataset.managedRuntime = 'error';
  if (token) api('ack', { ok: false, error: error.message }).catch(() => {});
  console.error('Managed ST bridge:', error);
});
