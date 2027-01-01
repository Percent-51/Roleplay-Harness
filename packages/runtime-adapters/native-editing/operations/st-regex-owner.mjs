import { isDeepStrictEqual } from 'node:util';
import { editingError } from '../fields.mjs';

const failure = message => editingError('NATIVE_OPERATION_REGEX_STATE', message);
const settingsPaths = Object.freeze({
  openai: ['oai_settings'], kobold: ['kai_settings'], koboldhorde: ['kai_settings'],
  novel: ['nai_settings'], textgenerationwebui: ['textgenerationwebui_settings'],
  context: ['power_user', 'context'], instruct: ['power_user', 'instruct'],
  sysprompt: ['power_user', 'sysprompt'], reasoning: ['power_user', 'reasoning'],
});
const readPath = (native, path) => path.reduce((value, key) => value?.[key], native);
const listOf = value => value === undefined || value === null ? [] : Array.isArray(value) ? value : (() => { throw failure('原Regex列表不是数组'); })();
const changedList = (scripts, key, enabled) => {
  const next = structuredClone(scripts);
  if (!next[key.index] || typeof next[key.index] !== 'object') throw failure('准确Regex条目已不存在');
  next[key.index].disabled = !enabled;
  return next;
};

/** Private same-child resource captures; the browser cannot select a CAS token or grant. */
export function createStRegexOperationController({ account, editorFor, current, outcomes }) {
  const captureOperations = async ({ scope, context, settings, savedScope, resources, browser }) => {
    if (typeof browser?.readRegexContext !== 'function' || browser?.capabilities?.setRegexEnabled !== true
      || scope.kind === 'card' && account.supportsResource?.('card') !== true) return null;
    const live = await browser.readRegexContext(scope);
    if (!live || typeof live.pluginEnabled !== 'boolean' || !live.scripts || typeof browser.assertRegexCurrent !== 'function') throw failure('原文档未供完整Regex身份');
    const captures = { settings }, targets = [], descriptor = { pluginEnabled: live.pluginEnabled, scripts: {} };
    const add = (type, scripts, allowed, resource, identity) => {
      descriptor.scripts[type] = structuredClone(scripts);
      // The public catalog has no per-target grant field. Only expose targets
      // this operation may edit; effectiveEnabled still describes plugin state.
      if (allowed !== true) return;
      scripts.forEach((script, index) => {
        if (!script || typeof script !== 'object' || Array.isArray(script)) throw failure('原Regex条目结构无效');
        targets.push({ kind: `st-regex-${type === 0 ? 'global' : type === 1 ? 'scoped' : 'preset'}`,
          label: typeof script.scriptName === 'string' ? script.scriptName : `Regex #${index + 1}`,
          storedEnabled: !script.disabled, effectiveEnabled: live.pluginEnabled && allowed && !script.disabled,
          key: { regex: true, type, index, resource, identity, expectedScripts: structuredClone(scripts), allowed } });
      });
    };
    if (scope.kind === 'settings') {
      const global = listOf(settings.native.extension_settings?.regex);
      if (!isDeepStrictEqual(global, listOf(live.scripts[0]))) throw failure('当前GLOBAL列表未与原保存状态一致');
      add(0, global, true, { kind: 'settings' }, {});
      if (live.preset && typeof live.preset.apiId === 'string' && typeof live.preset.name === 'string' && settingsPaths[live.preset.apiId]) {
        const { apiId, name, allowed } = live.preset, path = settingsPaths[apiId];
        if (typeof name !== 'string' || typeof allowed !== 'boolean' || !path || !isDeepStrictEqual(live.preset.settingsPath, path)) throw failure('原当前预设身份或settings路径无效');
        descriptor.preset = { apiId, name, allowed, settingsPath: [...path] };
        const selected = resources.find(row => row.resource.kind === 'preset' && row.resource.apiId === apiId && row.resource.name === name);
        if (selected) {
          const scripts = listOf(readPath(settings.native, path)?.extensions?.regex_scripts);
          if (!isDeepStrictEqual(scripts, listOf(live.scripts[2]))) throw failure('当前PRESET列表未与原保存状态一致');
          const nativeAllowed = settings.native.extension_settings?.preset_allowed_regex?.[apiId]?.includes(name) === true;
          if (nativeAllowed !== allowed) throw failure('原当前预设许可未与settings一致');
          captures.preset = selected.capture;
          add(2, scripts, allowed, selected.resource, descriptor.preset);
        }
      }
    } else {
      const character = live.character;
      if (!character || character.group !== false || character.avatar !== scope.workId || character.sessionId !== scope.sessionId || typeof character.allowed !== 'boolean') throw failure('当前原单卡/会话身份不符');
      const nativeAllowed = settings.native.extension_settings?.character_allowed_regex?.includes(scope.workId) === true;
      if (nativeAllowed !== character.allowed) throw failure('原单卡许可未与settings一致');
      descriptor.character = { avatar: character.avatar, group: false, sessionId: character.sessionId, allowed: character.allowed };
      const card = await account.captureResource(context.request, { scope, resource: { kind: 'card', workId: scope.workId } });
      const scripts = listOf(card.native.data?.extensions?.regex_scripts);
      if (!isDeepStrictEqual(scripts, listOf(live.scripts[1]))) throw failure('当前SCOPED列表未与原卡保存状态一致');
      captures.card = card;
      add(1, scripts, character.allowed, { kind: 'card', workId: scope.workId }, descriptor.character);
    }
    const nativeWitness = nextContext => {
      account.assertResourceCurrent(nextContext.request, { scope: savedScope, capture: settings });
      if (captures.card) account.assertResourceCurrent(nextContext.request, { scope, capture: captures.card });
      if (captures.preset) account.assertResourceCurrent(nextContext.request, { scope: savedScope, capture: captures.preset });
    };
    const assertCurrent = (nextContext = context) => {
      current(scope, nextContext, 'setRegexEnabled', 'regex-witness'); nativeWitness(nextContext);
      if (browser.assertRegexCurrent({ scope, descriptor }) !== true) throw failure('原Regex文档身份或许可已变化');
      return true;
    };
    const assertCommitCurrent = (nextContext = context) => {
      current(scope, nextContext, 'setRegexEnabled', 'regex-commit-witness'); nativeWitness(nextContext);
      const { scripts, ...identityDescriptor } = descriptor;
      if (browser.assertRegexCurrent({ scope, descriptor: identityDescriptor }) !== true) throw failure('原Regex提交文档身份或许可已变化');
      return true;
    };
    assertCurrent();
    return { targets, enabled: targets.some(target => target.key.allowed), captures, descriptor, assertCurrent, assertCommitCurrent };
  };

  const prepareOperation = ({ scope, context, operation, targets, regex, savedScope, assertCurrent }) => {
    const key = targets[0]?.key;
    if (targets.length !== 1 || !key?.regex || !regex || !regex.targets.includes(targets[0]) || key.allowed !== true) throw editingError('NATIVE_OPERATION_PERMISSION', '该Regex目标没有原许可或准确资源资格');
    regex.assertCurrent(context); assertCurrent();
    const scripts = changedList(key.expectedScripts, key, operation.enabled);
    const native = structuredClone(key.type === 1 ? regex.captures.card.native : key.type === 2 ? regex.captures.preset.native : regex.captures.settings.native);
    const equalRequestedList = input => {
      if (!isDeepStrictEqual(input, scripts)) throw failure('原提交必须只采用准确条目的disabled差额');
    };
    let attempted = false, committed = false;
    const begin = () => {
      if (attempted) throw editingError('NATIVE_OPERATION_COMMIT_REUSE', '同Regex操作不能重复提交');
      // The original browser has now applied this exact list in memory. Native
      // CAS/identity and the payload guard remain current; the old live list is
      // checked before execution, not reimposed on the operation's own mutation.
      regex.assertCommitCurrent(context); attempted = true;
    };
    const complete = async result => {
      committed ||= result.committed === true;
      try { return { committed: result.committed === true, current: await editorFor(context).read(scope) }; }
      catch (error) { if (result.committed) outcomes.markCommitted(error); throw error; }
    };
    const noOp = !key.expectedScripts[key.index].disabled === operation.enabled;
    return {
      readCommitted: () => committed,
      noOp, target: { type: key.type, index: key.index, expectedScripts: structuredClone(key.expectedScripts),
        ...(typeof key.expectedScripts[key.index].id === 'string' ? { scriptId: key.expectedScripts[key.index].id } : {}), ...key.identity },
      async saveAndReadBack(input) {
        if (key.type !== 0) throw failure('本Regex不是GLOBAL目标');
        equalRequestedList(input.native?.extension_settings?.regex); begin();
        native.extension_settings ??= {}; native.extension_settings.regex = scripts;
        return complete(await account.commitResource(context.request, { scope: savedScope, capture: regex.captures.settings, native }));
      },
      async commitCardAndReadBack(input) {
        if (key.type !== 1 || input.target?.avatar !== scope.workId) throw failure('原SCOPED写入目标不符');
        equalRequestedList(input.native?.data?.extensions?.regex_scripts); begin();
        native.data ??= {}; native.data.extensions ??= {}; native.data.extensions.regex_scripts = scripts;
        return complete(await account.commitResource(context.request, { scope, capture: regex.captures.card, native }));
      },
      async commitPresetAndReadBack(input) {
        if (key.type !== 2 || input.target?.apiId !== key.identity.apiId || input.target?.name !== key.identity.name) throw failure('原PRESET写入目标不符');
        equalRequestedList(input.presetNative?.extensions?.regex_scripts);
        const path = settingsPaths[key.identity.apiId];
        equalRequestedList(readPath(input.settingsNative, path)?.extensions?.regex_scripts); begin();
        const settingsNative = structuredClone(regex.captures.settings.native), selected = readPath(settingsNative, path);
        if (!selected || typeof selected !== 'object') throw failure('原预设settings对象不存在');
        selected.extensions ??= {}; selected.extensions.regex_scripts = scripts;
        native.extensions ??= {}; native.extensions.regex_scripts = scripts;
        return complete(await account.commitCapturedResourcesInOrder(context.request, { scope, resources: [
          { scope: savedScope, capture: regex.captures.settings, native: settingsNative },
          { scope: savedScope, capture: regex.captures.preset, native },
        ] }));
      },
    };
  };
  return Object.freeze({ captureOperations, prepareOperation });
}
