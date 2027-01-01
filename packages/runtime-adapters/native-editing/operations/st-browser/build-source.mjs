import { readFile } from 'node:fs/promises';
import { buildWorldInfoBindingSource } from '../st-worldbook-binding/source-build.mjs';

const replaceOnce = (source, before, after) => {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) !== -1) throw Object.assign(new Error('准确ST原生操作source锚须唯一'), { code: 'ST_OPERATION_SOURCE_ANCHOR' });
  return source.slice(0, first) + after + source.slice(first + before.length);
};

/** Re-export the original imported getter; never substitutes its implementation. */
export function supplyOriginalGetContextExport(source) {
  const anchor = "import { getContext } from './scripts/st-context.js';";
  if (source.split(anchor).length !== 2) throw Object.assign(new Error('原getContext import锚须唯一'), { code: 'ST_OPERATION_SOURCE_ANCHOR' });
  if (/export\s*\{[^}]*\bgetContext\b[^}]*\}/.test(source)) return source;
  return replaceOnce(source, anchor, anchor + '\nexport { getContext };');
}

/** Return complete fixed sources; never edits vendor/canonical/runtime files. */
export async function supplyOriginalStOperationBrowserSource({ scriptSource, openaiSource, worldInfoSource, regexEngineSource, regexIndexSource, extensionsSource, presetManagerSource, importRoot = '/scripts/native-operations/st-browser', read = readFile }) {
  if ([scriptSource, openaiSource, worldInfoSource, importRoot].some(value => typeof value !== 'string') || !importRoot.startsWith('/')) throw new TypeError('complete accumulated ST script/openai/world-info and fixed module route required');
  const payloadStart = scriptSource.indexOf('    const payload = {', scriptSource.indexOf('export async function saveSettings(loopCounter = 0) {'));
  const payloadEnd = scriptSource.indexOf('\n    };', payloadStart) + '\n    };'.length;
  if (payloadStart < 0 || payloadEnd < payloadStart) throw Object.assign(new Error('原settings完整payload缺失'), { code: 'ST_OPERATION_SOURCE_ANCHOR' });
  const payload = scriptSource.slice(payloadStart, payloadEnd);
  const context = `
let operationStockSavePending = false;
let operationStockSaves = 0;
const captureStOperationSettingsPayload = () => {
${payload}
    return payload;
};
export const stOperationSettingsContext = createStOperationSettingsContext({
    readPayload: captureStOperationSettingsPayload,
    readState: () => ({ ready: settingsReady, temporaryLength: TempResponseLength.isCustomized() }),
    hasPendingStockSave: () => operationStockSavePending || operationStockSaves !== 0,
});
const stockSaveSettingsDebounced = debounce((loopCounter = 0) => {
    operationStockSavePending = false;
    return saveSettings(loopCounter);
}, DEFAULT_SAVE_EDIT_TIMEOUT);
export const saveSettingsDebounced = (loopCounter = 0) => {
    if (stOperationSettingsContext.collect('scheduled')) return;
    operationStockSavePending = true;
    return stockSaveSettingsDebounced(loopCounter);
};`;
  let script = `import { createStOperationSettingsContext } from '${importRoot}/settings-context.mjs';\n` + supplyOriginalGetContextExport(scriptSource);
  script = replaceOnce(script, 'export const saveSettingsDebounced = debounce((loopCounter = 0) => saveSettings(loopCounter), DEFAULT_SAVE_EDIT_TIMEOUT);', context);
  script = replaceOnce(script, 'export async function saveSettings(loopCounter = 0) {', `export async function saveSettings(loopCounter = 0) {
    if (stOperationSettingsContext.collect('direct')) return;
    operationStockSaves++;
    try { return await saveSettingsOriginal(loopCounter); }
    finally { operationStockSaves--; }
}
async function saveSettingsOriginal(loopCounter = 0) {`);
  // Reuse the exact original private payload; old save retains its catch/event behavior.
  script = replaceOnce(script, payload + '\n\n    try {', '    const payload = captureStOperationSettingsPayload();\n\n    try {');
  const openai = openaiSource + '\nexport { migrateChatCompletionSettings };\n';
  let worldInfo = `let stOperationWorldbookContext = null;
export function configureStOperationWorldbookContext(value) {
    if (stOperationWorldbookContext) throw new Error('原文档世界书操作已配置');
    if (typeof value?.commit !== 'function') throw new TypeError('原世界书操作context必需');
    stOperationWorldbookContext = value;
}
` + worldInfoSource;
  worldInfo = replaceOnce(worldInfo, `    await fetch('/api/worldinfo/edit', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ name: name, data: data }),
    });`, `    if (!await stOperationWorldbookContext?.commit(name, data)) {
        await fetch('/api/worldinfo/edit', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ name: name, data: data }),
        });
    }`);
  const bindingRoot = importRoot.replace(/\/st-browser$/,'/st-worldbook-binding');
  worldInfo = buildWorldInfoBindingSource(worldInfo,{bindingImport:bindingRoot+'/browser-context.mjs'});
  const names = ['settings-context.mjs', 'worldbook-context.mjs', 'runtime.mjs', 'original-consumer.mjs', 'commit-owner.mjs'];
  let moduleSources = await Promise.all(names.map(async name => ({ path: importRoot.slice(1) + '/' + name, source: await read(new URL('./' + name, import.meta.url), 'utf8') })));
  moduleSources.find(row=>row.path===importRoot.slice(1)+'/runtime.mjs').source = moduleSources.find(row=>row.path===importRoot.slice(1)+'/runtime.mjs').source
    .replace("from '../st-worldbook-binding/browser.mjs'",`from '${bindingRoot}/browser.mjs'`);
  for (const name of ['browser.mjs','browser-context.mjs']) moduleSources.push({path:importRoot.slice(1).replace(/\/st-browser$/,'/st-worldbook-binding')+'/'+name,
    source:await read(new URL('../st-worldbook-binding/'+name,import.meta.url),'utf8')});
  let regexSources = [];
  if ([regexEngineSource, regexIndexSource, extensionsSource, presetManagerSource].some(value => value !== undefined)) {
    const added = await supplyStRegexBrowserSources({ baseSources: new Map([{ path: 'script.js', source: script }, { path: 'scripts/openai.js', source: openai }, { path: 'scripts/world-info.js', source: worldInfo }, ...moduleSources].map(item => [item.path, item.source])),
      originalSources: { engine: regexEngineSource, index: regexIndexSource, extensions: extensionsSource, presetManager: presetManagerSource }, importRoot, read });
    moduleSources = added.moduleSources.filter(item => !['script.js', 'scripts/openai.js', 'scripts/world-info.js'].includes(item.path));
  }
  return Object.freeze({ contract: 'st-original-operation-browser-source@1', moduleSources: [
    { path: 'script.js', source: script }, { path: 'scripts/openai.js', source: openai }, { path: 'scripts/world-info.js', source: worldInfo }, ...regexSources, ...moduleSources,
  ], registrations: [], runtimeHooks: 0, requirements: ['trusted original document/exclusive operation authorization', 'same-child settings/worldbook CAS writer and committed readback', 'original visible scoped confirmation'], oldUsageUnchanged: true });
}

export async function supplyStRegexBrowserSources({ baseSources, originalSources, importRoot = '/scripts/native-operations/st-browser', read = readFile }) {
  if (!(baseSources instanceof Map) || !originalSources) throw new TypeError('exact accumulated baseSources Map and original four sources required');
  for (const name of ['script.js', 'scripts/openai.js', 'scripts/world-info.js', importRoot.slice(1) + '/settings-context.mjs', importRoot.slice(1) + '/worldbook-context.mjs']) {
    if (typeof baseSources.get(name) !== 'string') throw new TypeError('accumulated fixed source missing: ' + name);
  }
  const { engine: regexEngineSource, index: regexIndexSource, extensions: extensionsSource, presetManager: presetManagerSource } = originalSources;
  const regexInputs = [regexEngineSource, regexIndexSource, extensionsSource, presetManagerSource];
  const regex = regexInputs.some(value => value !== undefined);
  if (regex && regexInputs.some(value => typeof value !== 'string')) throw new TypeError('complete four original Regex stock sources required');
  const regexSources = [];
  if (regex) {
    const configure = (name, method) => `let ${name} = null;
export function configure${method}(value) {
    if (${name}) throw new Error('原 Regex 操作文档已配置');
    if (typeof value?.isActive !== 'function') throw new TypeError('原 Regex operation context required');
    ${name} = value;
}
`;
    let extensions = configure('stOperationRegexCardContext', 'StOperationRegexCardContext') + extensionsSource;
    const extensionStart = extensions.indexOf('export async function writeExtensionField(');
    const extensionEnd = extensions.indexOf('\n/**\n * @typedef {object} BulkExtensionFieldResult', extensionStart);
    const extensionBody = extensions.slice(extensionStart, extensionEnd);
    extensions = replaceOnce(extensions, extensionBody, replaceOnce(extensionBody, "\n    const mergeResponse = await fetch('/api/characters/merge-attributes', {", "\n    if (await stOperationRegexCardContext?.commitCard(characterId, key, character)) return;\n    const mergeResponse = await fetch('/api/characters/merge-attributes', {"));
    let presets = configure('stOperationRegexPresetContext', 'StOperationRegexPresetContext') + presetManagerSource;
    presets = replaceOnce(presets, "        const response = await fetch('/api/presets/save', {", "        if (await stOperationRegexPresetContext?.commitPreset(this.apiId, name, preset, skipUpdate)) return;\n        const response = await fetch('/api/presets/save', {");
    let index = configure('stOperationRegexDisplayContext', 'StOperationRegexDisplayContext') + regexIndexSource;
    index = replaceOnce(index, '        if (!script.id) {\n            script.id = uuidv4();\n        }', '        if (!script.id && !stOperationRegexDisplayContext?.isActive()) {\n            script.id = uuidv4();\n        }');
    index = replaceOnce(index, 'async function checkCharEmbeddedRegexScripts() {', `async function checkCharEmbeddedRegexScripts() {
    if (stOperationRegexDisplayContext?.isActive()) {
        RegexProvider.instance.clear();
        await loadRegexScripts();
        return;
    }`);
    index += '\nexport { loadRegexScripts };\n';
    regexSources.push({ path: 'scripts/extensions.js', source: extensions }, { path: 'scripts/preset-manager.js', source: presets },
      { path: 'scripts/extensions/regex/engine.js', source: regexEngineSource }, { path: 'scripts/extensions/regex/index.js', source: index });
  }
  const names = ['runtime.mjs', 'original-consumer.mjs', 'commit-owner.mjs', 'regex-context.mjs', 'regex-consumer.mjs'];
  const moduleSources = await Promise.all(names.map(async name => ({ path: importRoot.slice(1) + '/' + name, source: await read(new URL('./' + name, import.meta.url), 'utf8') })));
  const bindingRoot = importRoot.replace(/\/st-browser$/,'/st-worldbook-binding');
  moduleSources.find(row=>row.path===importRoot.slice(1)+'/runtime.mjs').source = moduleSources.find(row=>row.path===importRoot.slice(1)+'/runtime.mjs').source
    .replace("from '../st-worldbook-binding/browser.mjs'",`from '${bindingRoot}/browser.mjs'`);
  for (const name of ['browser.mjs','browser-context.mjs']) moduleSources.push({path:importRoot.slice(1).replace(/\/st-browser$/,'/st-worldbook-binding')+'/'+name,
    source:await read(new URL('../st-worldbook-binding/'+name,import.meta.url),'utf8')});
  if (regex) {
    const original = moduleSources.find(item => item.path.endsWith('/original-consumer.mjs'));
    original.source = `import { createStOriginalRegexDependencies } from './regex-consumer.mjs';\n` + replaceOnce(original.source,
      '  installed = createStOriginalOperationBrowser({ ...trusted,', '  installed = createStOriginalOperationBrowser({ ...trusted, ...createStOriginalRegexDependencies(trusted),');
  }
  if (!regex) throw new TypeError('complete four original Regex sources required');
  const sources = new Map(baseSources);
  const exportedScript = supplyOriginalGetContextExport(sources.get('script.js'));
  if (exportedScript !== sources.get('script.js')) regexSources.push({path:'script.js',source:exportedScript});
  // A pre-binding immutable base needs the exact fixed world-info counterpart
  // for the current consumer's named imports. Already-built bases stay intact.
  if (!sources.get('scripts/world-info.js').includes('export function readStGlobalWorldbookBindingState()')) {
    sources.set('scripts/world-info.js',buildWorldInfoBindingSource(sources.get('scripts/world-info.js'),{bindingImport:bindingRoot+'/browser-context.mjs'}));
    regexSources.push({path:'scripts/world-info.js',source:sources.get('scripts/world-info.js')});
  }
  for (const item of [...regexSources, ...moduleSources]) sources.set(item.path, item.source);
  return Object.freeze({ contract: 'st-regex-browser-sources@1', moduleSources: [...sources].map(([path, source]) => ({ path, source })), changedPaths: [...regexSources, ...moduleSources].map(item => item.path), runtimeHooks: 0 });
}
