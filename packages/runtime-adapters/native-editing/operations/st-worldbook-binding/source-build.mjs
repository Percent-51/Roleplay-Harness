import { readFile } from 'node:fs/promises';
import path from 'node:path';
export const once = (source, before, after) => {
  const at = source?.indexOf(before);
  if (at === undefined || at < 0 || source.indexOf(before, at + before.length) !== -1) throw Object.assign(new Error('原全局世界书构建锚必须唯一'), { code: 'ST_BINDING_SOURCE_ANCHOR' });
  return source.slice(0, at) + after + source.slice(at + before.length);
};
export function buildWorldInfoBindingSource(source, { bindingImport = '/scripts/native-operations/st-worldbook-binding/browser-context.mjs' } = {}) {
  if (typeof bindingImport !== 'string' || !bindingImport.startsWith('/') || /['\r\n]/.test(bindingImport)) throw new TypeError('fixed absolute binding module route required');
  const callback = `    Object.assign(world_info, { globalSelect: selected_world_info });
    saveSettings();`;
  source = once(source, `const saveSettingsDebounced = debounce(() => {
${callback}
}, debounce_timeout.relaxed);`, `const stBindingContext = createStOperationWorldbookBindingContext();
let stBindingStockSavePending = false;
const stBindingOriginalSave = () => {
${callback}
};
const stBindingStockSave = debounce(() => {
    stBindingStockSavePending = false;
    stBindingOriginalSave();
}, debounce_timeout.relaxed);
const saveSettingsDebounced = () => {
    if (stBindingContext.collectSave(stBindingOriginalSave)) return;
    stBindingStockSavePending = true;
    stBindingStockSave();
};`);
  source = once(source, 'export function onWorldInfoChange(args, text) {', 'export function onWorldInfoChange(args, text) {\n    const stExactBinding = stBindingContext.describe(args);');
  source = once(source, "        if (text.trim() !== '') { // and args are provided", "        if (stExactBinding || text.trim() !== '') { // and args are provided");
  source = once(source, "            const slashInputSplitText = text.trim().toLowerCase().split(',');", "            const slashInputSplitText = stExactBinding ? [stExactBinding.name] : text.trim().toLowerCase().split(',');");
  source = once(source, `            slashInputSplitText.forEach((worldName) => {
                const wiElement = getWIElement(worldName);`, `            slashInputSplitText.forEach((worldName) => {
                const wiElement = stExactBinding ? stExactBinding.option : getWIElement(worldName);`);
  source = once(source, `                if (wiElement.length > 0) {
                    const name = wiElement.text();`, `                if (wiElement.length > 0) {
                    const name = stExactBinding ? stExactBinding.name : wiElement.text();`);
  source = once(source, "            $('#world_info').trigger('change');", "            $('#world_info').trigger(stExactBinding ? 'change.select2' : 'change');");
  source = once(source, `    saveSettingsDebounced();
    eventSource.emit(event_types.WORLDINFO_SETTINGS_UPDATED);
    return '';`, `    saveSettingsDebounced();
    if (!stBindingContext.emit(() => eventSource.emit(event_types.WORLDINFO_SETTINGS_UPDATED))) {
        eventSource.emit(event_types.WORLDINFO_SETTINGS_UPDATED);
    }
    return '';`);
  return `import { createStOperationWorldbookBindingContext } from '${bindingImport}';\n` + source + `
export function readStGlobalWorldbookBindingState() {
    return { selected: structuredClone(selected_world_info), persisted: structuredClone(world_info?.globalSelect),
        names: structuredClone(world_names), pending: stBindingStockSavePending };
}
export async function setStGlobalWorldbookBinding({ name, enabled, expectedSelection }) {
    if (typeof name !== 'string' || typeof enabled !== 'boolean' || !Array.isArray(expectedSelection)
        || stBindingStockSavePending || JSON.stringify(selected_world_info) !== JSON.stringify(expectedSelection)
        || JSON.stringify(world_info?.globalSelect) !== JSON.stringify(expectedSelection)) {
        throw Object.assign(new Error('原全局世界书选择已变化或保存未完成'), { code: 'NATIVE_OPERATION_CONFLICT' });
    }
    const index = world_names.indexOf(name);
    const option = $('#world_info').children().filter(function () { return $(this).text() === name; });
    const values = $('#world_info').val();
    const selectedNames = (Array.isArray(values) ? values : values === null ? [] : [values]).map(value => world_names[Number(value)]);
    if (index < 0 || world_names.lastIndexOf(name) !== index || option.length !== 1 || Number(option.val()) !== index
        || new Set(selected_world_info).size !== selected_world_info.length || selectedNames.length !== selected_world_info.length
        || selectedNames.some(value => typeof value !== 'string' || !selected_world_info.includes(value))) {
        throw Object.assign(new Error('准确原世界书或文档选项身份不符'), { code: 'NATIVE_OPERATION_CONFLICT' });
    }
    return stBindingContext.run({ name, option, enabled }, args => onWorldInfoChange(args, name));
}
`;
}
export function buildStBindingOwnerSource(source) {
  source = once(source, "import { createStRegexOperationController } from './st-regex-owner.mjs';", "import { createStRegexOperationController } from './st-regex-owner.mjs';\nimport { createStWorldbookBindingController } from './st-worldbook-binding/owner.mjs';");
  source = once(source, '    context.assertAuthorized?.(phase); return true;', `    if (phase.startsWith('worldbook-binding-') && assertAuthorized({ request: context.request, scope, operation,
      resource: { kind: 'worldbook-global-binding' }, phase }) !== true) throw editingError('NATIVE_OPERATION_PERMISSION', '原全局世界书绑定权限未批准');
    context.assertAuthorized?.(phase); return true;`);
  source = once(source, '  const regexController = createStRegexOperationController({ account, editorFor, current, outcomes });', '  const regexController = createStRegexOperationController({ account, editorFor, current, outcomes });\n  const bindingController = createStWorldbookBindingController({ account, editorFor, current, outcomes });');
  source = once(source, '            storedEnabled: entry.disable !== true, effectiveEnabled: entry.disable !== true,', '            storedEnabled: entry.disable !== true,');
  source = once(source, '      const regex = await regexController.captureOperations({ scope, context, settings, savedScope, resources, browser });', `      const bindingAuthorized = scope.kind === 'settings' && scope.workId === null && scope.sessionId === null
        && assertAuthorized({ request: context.request, scope, operation: 'setWorldbookEnabled', resource: { kind: 'worldbook-global-binding' }, phase: 'binding-catalog' }) === true;
      const binding = await bindingController.captureOperations({ scope, context, settings, savedScope, resources, browser, bindingAuthorized });
      if (binding) targets.push(...binding.targets);
      const regex = await regexController.captureOperations({ scope, context, settings, savedScope, resources, browser });`);
  source = once(source, "      operations.setWorldbookEnabled = scope.kind === 'settings' && targets.some(row => row.kind === 'worldbook-entry') && browser?.capabilities?.setWorldbookEnabled === true;", "      operations.setWorldbookEnabled = scope.kind === 'settings' && (targets.some(row => row.kind === 'worldbook-entry') && browser?.capabilities?.setWorldbookEnabled === true || !!binding?.targets.length);");
  source = once(source, '        regex?.assertCurrent(nextContext);', '        regex?.assertCurrent(nextContext);\n        binding?.assertCurrent(nextContext);');
  source = once(source, 'context: { settings, savedScope, browser, regex }', 'context: { settings, savedScope, browser, regex, binding }');
  source = once(source, '      const { browser, settings, savedScope, regex } = capture.context;', '      const { browser, settings, savedScope, regex, binding } = capture.context;');
  source = once(source, "      if (operation.id === 'setRegexEnabled') {", `      if (operation.id === 'setWorldbookEnabled' && targets[0]?.key?.worldbookBinding) {
        const planned = bindingController.prepareOperation({ scope, context, operation, targets, binding, savedScope, assertCurrent });
        if (planned.noOp) return { committed: false, applied: false, requiresReopen: false, current: await editorFor(context).read(scope) };
        if (typeof browser.withCommitOwner !== 'function') throw editingError('NATIVE_OPERATION_UNAVAILABLE', '当前原文档没有可信同笔提交接口');
        try {
          const result = await browser.withCommitOwner({ scope, operationId, saveAndReadBack: planned.saveAndReadBack,
            commitWorldbookAndReadBack() { throw editingError('NATIVE_OPERATION_TARGET', '全局绑定不可写世界书文件'); } },
          runtime => runtime.setWorldbookEnabled({ scope, target: planned.target, enabled: operation.enabled }));
          return { committed: result.committed === true, applied: result.applied === true, requiresReopen: result.requiresReopen === true,
            current: result.current ?? await editorFor(context).read(scope) };
        } catch (error) { outcomes.inherit(error, account); outcomes.inherit(error, browser); if (planned.readCommitted()) outcomes.markCommitted(error); throw error; }
      }
      if (operation.id === 'setRegexEnabled') {`);
  return source;
}
export function buildStBindingRuntimeSource(source) {
  source = "import { createStWorldbookBindingBrowser } from '../st-worldbook-binding/browser.mjs';\n" + source;
  source = once(source, '  return Object.freeze({\n    capabilities:', '  const globalBinding = createStWorldbookBindingBrowser({ deps, run, check, save, appliedFailures, committedFailures, unknownFailures, carry });\n  return Object.freeze({\n    readWorldbookBindingState: globalBinding.readState,\n    assertWorldbookBindingCurrent: globalBinding.assertCurrent,\n    capabilities:');
  source = once(source, '    capabilities: Object.freeze({', '    capabilities: Object.freeze({\n      worldbookGlobalBinding: globalBinding.supported,');
  source = once(source, '    setWorldbookEnabled({ target, scope, expectedRevision, enabled }) {', `    setWorldbookEnabled({ target, scope, expectedRevision, enabled }) {
      if (target?.kind === 'worldbook-global-binding') return globalBinding.execute({ target, scope, expectedRevision, enabled });`);
  return source;
}
export function buildStBindingAccountSource(source) {
  source = once(source, '  const commitOne = async (request,{scope,capture,native}) => {', '  const commitOne = async (request,{scope,capture,native,assertBeforeWrite}) => {');
  source = once(source, '    try {\n      if ([\'settings\',\'card\'].includes(resource.kind)) {', `    const beforeWrite = () => {
      if (assertBeforeWrite !== undefined) {
        if (typeof assertBeforeWrite !== 'function') throw fail('NATIVE_OPERATION_WRITE_GUARD','原写入guard须可信同步函数');
        const value = assertBeforeWrite();
        if (value?.then) { void Promise.resolve(value).catch(()=>{}); throw fail('NATIVE_OPERATION_WRITE_GUARD','原写入guard不得异步'); }
        if (value !== true) throw fail('NATIVE_OPERATION_PERMISSION','本笔原写入资格已撤销');
      }
    };
    try {
      if (['settings','card'].includes(resource.kind)) {`);
  source = once(source, '          value => writer(request,value,resource),() => reader(request,resource));', '          value => { beforeWrite(); return writer(request,value,resource); },() => reader(request,resource));');
  source = once(source, '      } else {\n        await writer(request,native,resource);', '      } else {\n        beforeWrite();\n        await writer(request,native,resource);');
  source = once(source, '    commitResource(request,{scope,capture,native}) {\n      return track(() => editingAuthority.runAccount(request,() => commitOne(request,{scope,capture,native})));', '    commitResource(request,{scope,capture,native,assertBeforeWrite}) {\n      return track(() => editingAuthority.runAccount(request,() => commitOne(request,{scope,capture,native,assertBeforeWrite})));');
  return source;
}
export async function supplyStWorldbookBinding({ baseSnapshot, parse, read = readFile } = {}) {
  if (!['native-operations-complete-source@1', 'st-stock-committed-metadata-increment@1'].includes(baseSnapshot?.contract) || !Array.isArray(baseSnapshot.moduleSources) || typeof parse !== 'function') throw new TypeError('complete immutable base source and parser required');
  const map = new Map(baseSnapshot.moduleSources.map(item => [item.path, { ...item }]));
  if (map.size !== baseSnapshot.moduleSources.length) throw new TypeError('unique base target required');
  const before = new Map(map), changed = [];
  const put = (path, source) => { if (typeof source !== 'string') throw new TypeError('complete body required'); if (map.get(path)?.source !== source) changed.push(path); map.set(path, { path, source, origin: 'st-worldbook-global-binding@1' }); };
  const own = 'product/packages/runtime-adapters/native-editing/operations/', child = 'product/runtime/sillytavern/src/native-editing/operations/', browser = 'product/runtime/sillytavern/public/scripts/native-operations/';
  for (const prefix of [own, child]) put(prefix + 'st-owner.mjs', buildStBindingOwnerSource(map.get(prefix + 'st-owner.mjs')?.source));
  for (const prefix of [own, child]) put(prefix + 'st-account/authority.mjs', buildStBindingAccountSource(map.get(prefix + 'st-account/authority.mjs')?.source));
  for (const prefix of [own, browser]) {
    put(prefix + 'st-browser/runtime.mjs', buildStBindingRuntimeSource(map.get(prefix + 'st-browser/runtime.mjs')?.source));
    let commit = map.get(prefix + 'st-browser/commit-owner.mjs')?.source;
    commit = once(commit, '    readRegexContext: scope => { trusted.assertCurrent(scope); return runtime.readRegexContext(scope); },', `    readWorldbookBindingState: scope => { trusted.assertCurrent(scope); return runtime.readWorldbookBindingState(scope); },
    assertWorldbookBindingCurrent: input => runtime.assertWorldbookBindingCurrent(input),
    readRegexContext: scope => { trusted.assertCurrent(scope); return runtime.readRegexContext(scope); },`);
    put(prefix + 'st-browser/commit-owner.mjs', commit);
    let original = map.get(prefix + 'st-browser/original-consumer.mjs')?.source;
    original = once(original,
      "import { loadWorldInfoData, saveWorldInfo, configureStOperationWorldbookContext } from '/scripts/world-info.js';",
      "import { loadWorldInfo as loadWorldInfoData, saveWorldInfo, configureStOperationWorldbookContext } from '/scripts/world-info.js';");
    original = "import { readStGlobalWorldbookBindingState, setStGlobalWorldbookBinding } from '/scripts/world-info.js';\n" + original;
    original = once(original, '    getPresetManager, getChatCompletionPreset, settingsToUpdate, migrateChatCompletionSettings, settingsContext: stOperationSettingsContext,', '    readWorldbookBindingState: readStGlobalWorldbookBindingState, setGlobalWorldbookBinding: setStGlobalWorldbookBinding,\n    getPresetManager, getChatCompletionPreset, settingsToUpdate, migrateChatCompletionSettings, settingsContext: stOperationSettingsContext,');
    put(prefix + 'st-browser/original-consumer.mjs', original);
  }
  put('product/runtime/sillytavern/public/scripts/world-info.js', buildWorldInfoBindingSource(map.get('product/runtime/sillytavern/public/scripts/world-info.js')?.source));
  for (const name of ['owner.mjs', 'browser.mjs', 'browser-context.mjs']) {
    const source = await read(new URL(name, import.meta.url), 'utf8');
    put(own + 'st-worldbook-binding/' + name, source);
    put((name === 'owner.mjs' ? child : browser) + 'st-worldbook-binding/' + name, source);
  }
  put(own + 'st-worldbook-binding/source-build.mjs', await read(new URL(import.meta.url), 'utf8'));
  const sourceGraph = (baseSnapshot.sourceGraph ?? []).filter(edge => !changed.includes(edge.from));
  for (const target of changed) {
    const ast = parse(map.get(target).source, { ecmaVersion: 'latest', sourceType: 'module' });
    for (const node of ast.body) if (node.type === 'ImportDeclaration') {
      const specifier = node.source.value;
      const resolved = specifier.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(target), specifier))
        : specifier.startsWith('/') && target.startsWith('product/runtime/sillytavern/public/') ? 'product/runtime/sillytavern/public' + specifier : null;
      if (resolved) sourceGraph.push({ from: target, to: resolved, supplied: map.has(resolved) });
    }
  }
  const moduleSources = [...map.values()];
  return { ...baseSnapshot, moduleSources, changedTargets: changed, sourceGraph,
    inventory: [...moduleSources.map(row => ({ path: row.path, bytes: Buffer.byteLength(row.source) })), ...(baseSnapshot.binaryFiles ?? []).map(({ path, bytes }) => ({ path, bytes }))],
    increment: 'st-worldbook-global-binding@1', sourceDeltas: changed.map(target => ({ target, before: before.get(target)?.source ?? null, after: map.get(target).source })),
    worldbookBinding: { contract: 'st-worldbook-global-binding@1', kind: 'worldbook-global-binding', operation: 'setWorldbookEnabled',
      scope: 'settings; workId/sessionId=null', stored: 'world_info_settings.world_info.globalSelect', effective: 'current document global selection only',
      permission: 'original same-account binding authority plus approved exact file and registered same-document browser',
      entry: 'storedEnabled only; no effectiveEnabled', oldReadSaveUnchanged: true, actualConnected: false },
    actualInstalled: false, actualBrowserConnected: false };
}
