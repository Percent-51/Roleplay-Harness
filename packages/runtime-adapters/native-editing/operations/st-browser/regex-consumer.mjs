import { getContext, stOperationSettingsContext } from '/script.js';
import { extension_settings, configureStOperationRegexCardContext } from '/scripts/extensions.js';
import { configureStOperationRegexPresetContext } from '/scripts/preset-manager.js';
import { getScriptsByType, saveScriptsByType, getCurrentPresetAPI, getCurrentPresetName, isScopedScriptsAllowed, isPresetScriptsAllowed } from '/scripts/extensions/regex/engine.js';
import { loadRegexScripts, configureStOperationRegexDisplayContext } from '/scripts/extensions/regex/index.js';
import { createStOperationRegexContext } from './regex-context.mjs';

/** Only emitted in the explicit complete Regex source variant. */
export function createStOriginalRegexDependencies(trusted) {
  const regexContext = createStOperationRegexContext(trusted);
  configureStOperationRegexCardContext(regexContext);
  configureStOperationRegexPresetContext(regexContext);
  configureStOperationRegexDisplayContext(regexContext);
  return {
    regexContext, getScriptsByType, saveScriptsByType, loadRegexScripts, settingsContext: stOperationSettingsContext,
    readRegexContext() {
      const context = getContext(), character = context.characters[context.characterId];
      const apiId = getCurrentPresetAPI(), name = getCurrentPresetName();
      const settingsPath = { openai: ['oai_settings'], kobold: ['kai_settings'], koboldhorde: ['kai_settings'], novel: ['nai_settings'], textgenerationwebui: ['textgenerationwebui_settings'], context: ['power_user', 'context'], instruct: ['power_user', 'instruct'], sysprompt: ['power_user', 'sysprompt'], reasoning: ['power_user', 'reasoning'] }[apiId] ?? null;
      return {
        pluginEnabled: !extension_settings.disabledExtensions?.includes('regex'),
        character: { avatar: character?.avatar ?? null, group: !!context.groupId, sessionId: context.chatId ?? null, allowed: isScopedScriptsAllowed(character) },
        preset: { apiId, name, allowed: isPresetScriptsAllowed(apiId, name), settingsPath },
        scripts: { 0: structuredClone(getScriptsByType(0)), 1: structuredClone(getScriptsByType(1)), 2: structuredClone(getScriptsByType(2)) },
      };
    },
  };
}
