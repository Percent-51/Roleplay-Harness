import { clone, failure, object } from './protocol.mjs';
import { savedMessages } from './message-history.mjs';
import { displayHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { helperCharacterSettings, helperScriptEntries } from '../compatibility/st-compat/helper-character-settings.mjs';

export function collectOriginalHelper(source) {
  const settings = helperCharacterSettings(source.extensions ?? {});
  const scripts = [];
  for (const { script: row, enabled } of helperScriptEntries(settings.scripts ?? [])) {
    if (!enabled) continue;
    if (typeof row.id !== 'string' || !row.id || typeof row.content !== 'string')
      throw failure('ORIGINAL_HELPER_DECLARATION', '启用的 Helper 脚本缺少 ID 或代码');
    if (scripts.some(script => script.id === row.id)) throw failure('ORIGINAL_HELPER_DECLARATION', 'Helper 脚本 ID 重复');
    scripts.push({ id: row.id, name: row.name ?? row.id, content: row.content, data: clone(row.data ?? {}) });
  }
  const character = settings.variables ?? {};
  if (!scripts.length && !Object.keys(character).length) return undefined;
  return { scripts: scripts.sort((left, right) => left.id.localeCompare(right.id)), character: clone(character) };
}

export function activeHelperScripts(pack) {
  return (pack.originalHelper?.scripts ?? []).filter(row => row.enabled !== false && row.disabled !== true);
}

export function validateOriginalHelper(value) {
  if (!object(value) || !Array.isArray(value.scripts) || !object(value.character))
    throw failure('ORIGINAL_HELPER_DECLARATION', 'Helper 声明需要脚本列表与角色变量');
  const ids = new Set();
  for (const script of value.scripts) {
    if (!object(script) || typeof script.id !== 'string' || !script.id || ids.has(script.id) ||
      typeof script.name !== 'string' || typeof script.content !== 'string' || !object(script.data))
      throw failure('ORIGINAL_HELPER_DECLARATION', 'Helper 脚本声明无效');
    ids.add(script.id);
  }
}

/** Saved checkpoints own history; never substitute the newest state for an older message. */
export function projectHelperReadState(pack, session) {
  const helper = pack.originalHelper;
  const name = pack.characters[0].name, { user } = displayHostMacros({ user: session.userName, messageVariables: false });
  const row = (messageId, role, text, state) => ({ messageId, role, text, name: role === 'user' ? user : name,
    is_hidden: false, data: { stat_data: clone(state) }, extra: {} });
  const messages = savedMessages(session).map(message => ({ ...row(message.messageId, message.role, message.text, message.state),
    ...(message.command ? { name: message.name, extra: message.command === 'send' ? {} : { type: message.command === 'sys' ? 'narrator' : 'comment' },
      is_hidden: message.command === 'comment' } : {}) }));
  for (const message of messages) message.data = { ...clone(session.helperData?.messages?.[message.messageId] ?? {}), stat_data: message.data.stat_data };
  return { character: clone(session.helperData?.character ?? helper?.character ?? {}), chat: clone(session.chatVariables ?? {}),
    scripts: Object.fromEntries(activeHelperScripts(pack).map(script => [script.id, clone(session.helperData?.scripts?.[script.id] ?? script.data)])), messages };
}
