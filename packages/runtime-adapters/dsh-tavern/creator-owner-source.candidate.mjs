import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { registerHooks } from 'node:module';

const FILE_MUTATIONS = ['ensure', 'ensureCardWorkspace', 'writeCardImage', 'setCardCover', 'restoreCard', 'copyCard', 'importCard', 'writeWorking',
  'setGlobalWorldBook', 'bindMaterial', 'unbindMaterial', 'bindWorldBook', 'bindWorldBooks', 'unbindWorldBook', 'importText', 'importBoundScript',
  'importWorldBook', 'replaceScript', 'remove', 'rename', 'migrateLegacy'];
const CAST_MUTATIONS = ['replaceManifest', 'movePath', 'setImage', 'removeImage', 'setCharacter', 'setVoice', 'removeCharacter', 'importSpritePack',
  'importCardAssets', 'bindPacks', 'setPlugins', 'setStartDefaults', 'setSource'];

function once(text, before, after) {
  if (text.split(before).length !== 2) throw Object.assign(new Error(`Frozen Tavern owner source differs at: ${before.slice(0, 100)}`), { code: 'DSHT_CREATOR_OWNER_SOURCE' });
  return text.replace(before, after);
}
function wrapFunction(text, name) {
  const pattern = new RegExp(`  async function ${name}\\([^\\n]*\\) \\{\\n`, 'u');
  const match = pattern.exec(text);
  if (!match) throw new Error(`Original owner function missing: ${name}`);
  const start = match.index + match[0].length, end = text.indexOf('\n  }', start);
  if (end < 0) throw new Error(`Original owner function boundary missing: ${name}`);
  return text.slice(0, start) + '    return creatorOwnerGate.run(async () => {\n' + text.slice(start, end) + '\n    })' + text.slice(end);
}

export function transformCreatorOwnerIndex(text) {
  let output = String(text);
  output = `import { createCreatorOwnerGate } from ${JSON.stringify(new URL('./creator-owner-gate.candidate.mjs', import.meta.url).href)};\nimport { registerOriginalCreatorOwner } from ${JSON.stringify(new URL('./creator-owner-registry.candidate.mjs', import.meta.url).href)};\n` + output;
  output = once(output, '  const fileResources = createFileResourceStore({ dataRoot })',
    `  const creatorOwnerGate = createCreatorOwnerGate()\n  const fileResources = creatorOwnerGate.guard(createFileResourceStore({ dataRoot }), ${JSON.stringify(FILE_MUTATIONS)})`);
  output = once(output, '  const profileData = createProfileDataStore({ dataRoot })', '  const profileData = creatorOwnerGate.guardProfile(createProfileDataStore({ dataRoot }))');
  output = once(output, '  const cardStorage = createCardStorage({ dataRoot, profileData })', '  const cardStorage = creatorOwnerGate.guard(createCardStorage({ dataRoot, profileData }), ["withCardLock"])');
  output = once(output, '  const updateCard = createCardEditor({', '  const updateCard = creatorOwnerGate.wrap("updateCard", createCardEditor({');
  output = once(output, 'withCardLock: (id, edit) => cardStorage.withCardLock(id, edit), cardAssetWorkspaceRevision })', 'withCardLock: (id, edit) => cardStorage.withCardLock(id, edit), cardAssetWorkspaceRevision }))');
  output = once(output, '  const castAssets = createCastAssets({ store: profileData })', `  const castAssets = creatorOwnerGate.guard(createCastAssets({ store: profileData }), ${JSON.stringify(CAST_MUTATIONS)})`);
  output = once(output, '  const assetPacks = createAssetPacks({ store: profileData, mediaStore })',
    '  const assetPacks = creatorOwnerGate.guard(createAssetPacks({ store: profileData, mediaStore }), ["importFromZip", "importFiles", "putBlob"])');
  output = once(output, '  const cardPlugins = createCardPlugins({ dataRoot, cardPaths: () => fileResources.list(\'card\'), pluginsDir: userPluginPaths(dataRoot).plugins, keyOf: castAssets.keyOf })',
    '  const cardPlugins = creatorOwnerGate.guardCardPlugins(createCardPlugins({ dataRoot, cardPaths: () => fileResources.list(\'card\'), pluginsDir: userPluginPaths(dataRoot).plugins, keyOf: castAssets.keyOf }))');
  output = once(output, '  resourceGraph = createResourceGraph({\n', '  resourceGraph = createResourceGraph({\n    withOwnerMutation: creatorOwnerGate.run,\n');
  output = once(output, 'presentCardText, exportCardPng, exportCardFile } = createCardFiles({', 'presentCardText, exportCardPng, exportCardFile } = creatorOwnerGate.guard(createCardFiles({');
  output = once(output, "exportRoot: path.join(dataRoot, 'exports')\n  })", "exportRoot: path.join(dataRoot, 'exports')\n  }), [\"replaceCard\", \"importCard\", \"importCardArchiveFile\", \"importPluginCardFile\"])");
  for (const name of ['duplicateCard', 'deleteCard']) output = wrapFunction(output, name);
  output = once(output, "  ctx.provide('tavern', pluginApi.service)", `  ctx.effect(() => registerOriginalCreatorOwner({ gate: creatorOwnerGate, dataRoot, fileResources, profileData, cardStorage, cardPreparation, castAssets, assetPacks, cardPlugins, readRevision: cardProjectionRevision, chatForSession, startChat, exportCardFile }))\n  ctx.provide('tavern', pluginApi.service)`);
  return output;
}

export function transformCreatorResourceGraph(text) {
  return once(String(text), `  function serialize(work) {\n    const current = tail.catch(function () {}).then(work)\n    tail = current\n    return current\n  }`,
    `  function serialize(work) {\n    const enqueue = () => {\n      const current = tail.catch(function () {}).then(work)\n      tail = current\n      return current\n    }\n    return options.withOwnerMutation ? options.withOwnerMutation(enqueue) : enqueue()\n  }`);
}

/** Explicit, process-local opt-in; original files and relative imports stay put. */
export function installCreatorOwnerSource(sourceRoot, observed = () => {}) {
  const root = resolve(sourceRoot, 'tavern-plugin/lib');
  const targets = new Map([[pathToFileURL(resolve(root, 'index.js')).href, transformCreatorOwnerIndex],
    [pathToFileURL(resolve(root, 'domain/resource-graph.js')).href, transformCreatorResourceGraph]]);
  return registerHooks({ load(url, context, nextLoad) {
    const value = nextLoad(url, context);
    const transform = targets.get(url);
    if (!transform) return value;
    if (value.format !== 'module' || value.source == null) throw new Error('Original Tavern owner must load as an ESM source module');
    observed(url);
    return { ...value, source: transform(Buffer.isBuffer(value.source) ? value.source.toString('utf8') : value.source) };
  } });
}
