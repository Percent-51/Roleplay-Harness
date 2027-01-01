import { readStGlobalWorldbookBindingState, setStGlobalWorldbookBinding } from '/scripts/world-info.js';
import { getContext, stOperationSettingsContext } from '/script.js';
import { getPresetManager } from '/scripts/preset-manager.js';
import { getChatCompletionPreset, settingsToUpdate, migrateChatCompletionSettings } from '/scripts/openai.js';
import { reloadCurrentChat } from '/script.js';
import { allowScopedScripts, disallowScopedScripts, isScopedScriptsAllowed } from '/scripts/extensions/regex/engine.js';
import { Popup, POPUP_RESULT } from '/scripts/popup.js';
import { loadWorldInfo as loadWorldInfoData, saveWorldInfo, configureStOperationWorldbookContext } from '/scripts/world-info.js';
import { createStOriginalOperationBrowser } from './runtime.mjs';
import { createStOperationWorldbookContext } from './worldbook-context.mjs';

let installed = null;
/** Invoke only from the registered fixed native document with trusted Node bridge capability. */
export function initializeStOriginalOperationBrowser(trusted) {
  if (installed) throw Object.assign(new Error('当前原生操作文档已初始化'), { code: 'ST_OPERATION_CONFIGURED' });
  if (!trusted || ['assertCurrent', 'assertExclusive', 'assertAuthorized', 'saveAndReadBack', 'commitWorldbookAndReadBack'].some(key => typeof trusted[key] !== 'function')) throw new TypeError('trusted same-document identity and same-child commit interfaces required');
  const worldbookContext = createStOperationWorldbookContext({ commitAndReadBack: trusted.commitWorldbookAndReadBack });
  configureStOperationWorldbookContext(worldbookContext);
  installed = createStOriginalOperationBrowser({ ...trusted,
    readWorldbookBindingState: readStGlobalWorldbookBindingState, setGlobalWorldbookBinding: setStGlobalWorldbookBinding,
    getPresetManager, getChatCompletionPreset, settingsToUpdate, migrateChatCompletionSettings, settingsContext: stOperationSettingsContext,
    reloadCurrentChat, allowScopedScripts, disallowScopedScripts, isScopedScriptsAllowed, loadWorldInfoData, saveWorldInfo, worldbookContext,
    readCurrentCharacter() { const context = getContext(); return { character: context.characters[context.characterId], group: !!context.groupId, sessionId: context.chatId }; },
    readScopedActionState() { const context = getContext(), character = context.characters[context.characterId]; return {
      avatar: character?.avatar, sessionId: context.chatId, group: !!context.groupId,
      allowed: isScopedScriptsAllowed(character), allowlist: structuredClone(context.extensionSettings.character_allowed_regex),
    }; },
    async confirmScopedRegex({ scope, character }) {
      trusted.assertCurrent(scope);
      if (trusted.readApprovedScopedGrant?.(scope) === true) return true;
      const result = await Popup.show.confirm('允许该角色卡的正则脚本？', '只允许当前明确角色卡，其它角色及全局设置保持原授权。');
      trusted.assertCurrent(scope);
      return result === POPUP_RESULT.AFFIRMATIVE;
    },
  });
  return installed;
}
