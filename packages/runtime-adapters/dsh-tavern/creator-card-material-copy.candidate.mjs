import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { isDeepStrictEqual as same } from 'node:util';
import { runtimeError } from './adapter.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pathOf = value => typeof value === 'string' && value === value.normalize('NFC') &&
  /^cards\/[^/\\:*?"<>|\u0000-\u001f]+\.json$/u.test(value);
const reject = (code, text) => { throw runtimeError(code, text); };
const stripped = snapshot => {
  const { workId, ...value } = snapshot;
  return value;
};

/** Same native owner only; snapshots stay private and no second store is made. */
export function createDshCardMaterialCopy({ gate, profileData, castAssets, resources, assetPacks, cardPlugins,
  assertCurrent } = {}) {
  for (const [port, names] of [[gate, ['held']], [profileData, ['readJson', 'readBytes', 'writeBytes', 'list']],
    [castAssets, ['read', 'readFile', 'replaceManifest', 'keyOf']], [resources, ['readCard', 'readText']]]) {
    if (names.some(name => typeof port?.[name] !== 'function')) reject('DSHT_CREATOR_MATERIAL_BINDING', '须绑定同 owner 原素材及文件服务');
  }
  if (typeof assertCurrent !== 'function') reject('DSHT_CREATOR_MATERIAL_BINDING', '须有同作者授权检查');
  async function current() {
    if (!gate.held()) reject('DSHT_CREATOR_MATERIAL_RESERVATION', '素材快照及复制须持同 owner 资源门');
    await assertCurrent();
    if (!gate.held()) reject('DSHT_CREATOR_MATERIAL_RESERVATION', '素材操作期间原资源门已退出');
  }
  async function readSnapshot(workId) {
    if (!pathOf(workId)) reject('DSHT_CREATOR_MATERIAL_BINDING', '素材快照须绑定真实卡路径');
    await current();
    const key = castAssets.keyOf(workId), directory = `cast-assets/${key}`;
    const stored = await profileData.readJson(`${directory}/cast.json`), manifest = await castAssets.read(workId);
    if (!object(manifest) || manifest.version !== 1 || !Array.isArray(manifest.characters) ||
        (stored !== undefined && !same(stored, manifest))) {
      reject('DSHT_CREATOR_MATERIAL_INVALID', '原 cast 清单损坏或原 getter丢弃了真实清单');
    }
    const allowed = new Set(['version', 'characters', 'backgrounds', 'extras', 'packs', 'plugins', 'source', 'startDefaults']);
    if (Object.keys(manifest).some(key => !allowed.has(key)) ||
        ['backgrounds', 'extras', 'packs', 'plugins'].some(key => manifest[key] !== undefined && !Array.isArray(manifest[key]))) {
      reject('DSHT_CREATOR_MATERIAL_INVALID', '原 cast 含尚未覆盖的持久内容');
    }
    const names = new Set();
    for (const character of manifest.characters) {
      if (!object(character) || (character.sprites !== undefined && !object(character.sprites))) reject('DSHT_CREATOR_MATERIAL_INVALID', '原人物素材清单不完整');
      for (const name of [character.avatar, ...Object.values(character.sprites || {})].filter(Boolean)) names.add(name);
    }
    for (const row of [...(manifest.backgrounds || []), ...(manifest.extras || [])]) {
      if (!object(row)) reject('DSHT_CREATOR_MATERIAL_INVALID', '原附属素材清单不完整');
      if (row.file) names.add(row.file);
    }
    const files = new Map();
    for (const name of [...names].sort()) {
      if (typeof name !== 'string' || !/^[0-9a-f]{32}\.[a-z0-9]{1,10}$/u.test(name)) reject('DSHT_CREATOR_MATERIAL_INVALID', '本卡素材不是原存储文件名');
      const bytes = await castAssets.readFile(workId, name);
      if (!bytes?.length) reject('DSHT_CREATOR_MATERIAL_MISSING', '原本卡素材不存在：' + name);
      files.set(name, Buffer.from(bytes));
    }
    const entries = await profileData.list(directory), diskFiles = await profileData.list(`${directory}/files`);
    if (entries.some(row => !((row.name === 'cast.json' && !row.directory) || (row.name === 'files' && row.directory))) ||
        diskFiles.some(row => row.directory || !files.has(row.name)) || diskFiles.length !== files.size) {
      reject('DSHT_CREATOR_MATERIAL_INVALID', '原素材目录有未收齐文件，不能发布不完整副本');
    }
    const packs = [];
    for (const ref of manifest.packs || []) {
      if (typeof assetPacks?.readPack !== 'function' || typeof assetPacks?.file !== 'function') reject('DSHT_CREATOR_MATERIAL_BINDING', '须有同 profile 的原素材包服务');
      const record = await assetPacks.readPack(ref.id, ref.contentHash);
      if (!record || !object(record.files)) reject('DSHT_CREATOR_MATERIAL_MISSING', '原素材包不存在：' + ref.id);
      const members = [];
      for (const name of Object.keys(record.files).sort()) {
        const member = await assetPacks.file(ref.id, ref.contentHash, name);
        if (!member || member.size !== record.files[name].size) reject('DSHT_CREATOR_MATERIAL_MISSING', '原包文件不存在：' + ref.id + '/' + name);
        // The original content-addressed media store validates file size and structure.
        // Retain its identities; do not rehash all media in an ordinary card copy.
        members.push({ name, size: member.size, sha256: member.sha256 });
      }
      packs.push({ record: structuredClone(record), members });
    }
    const workspace = await resources.readCard(workId);
    const boundPackIds = workspace?.raw?.data?.extensions?.dsh_tavern?.assetBindings?.boundPackIds || [];
    if (!Array.isArray(boundPackIds) || boundPackIds.some(id => !(manifest.packs || []).some(ref => ref.id === id))) {
      reject('DSHT_CREATOR_MATERIAL_BINDING', '原包绑定未由同 profile 的已导入包覆盖，须接真实素材库再复制');
    }
    let preset;
    if (manifest.startDefaults?.presetPath) {
      preset = await resources.readText(manifest.startDefaults.presetPath);
      if (typeof preset !== 'string') reject('DSHT_CREATOR_MATERIAL_MISSING', '原推荐预设不存在');
    }
    const pluginFiles = new Map();
    let plugins = [];
    if (manifest.plugins?.length) {
      if (['exportEntries', 'stage', 'enable'].some(name => typeof cardPlugins?.[name] !== 'function')) reject('DSHT_CREATOR_MATERIAL_BINDING', '须有同 owner 原卡内插件服务');
      const exported = await cardPlugins.exportEntries({ cardKey: key, plugins: manifest.plugins });
      plugins = structuredClone(exported.plugins);
      for (const entry of exported.entries) pluginFiles.set(entry.path, await readFile(entry.file));
    }
    await current();
    const after = await profileData.readJson(`${directory}/cast.json`);
    if (!same(stored, after)) reject('DSHT_CREATOR_MATERIAL_STALE', '素材读取期间原清单已变');
    return { workId, manifest: structuredClone(manifest), files, packs, boundPackIds: [...boundPackIds], preset, plugins, pluginFiles };
  }
  function assertRetained(before, after) {
    if (!same(stripped(before), stripped(after))) reject('DSHT_CREATOR_MATERIAL_STALE', '原素材、包、预设或插件快照已变');
  }
  function assertCopied(before, afterSource, draft) {
    assertRetained(before, afterSource);
    const expected = { ...stripped(before), manifest: structuredClone(before.manifest) };
    delete expected.manifest.source;
    if (!same(expected, stripped(draft))) reject('DSHT_CREATOR_MATERIAL_READBACK', '副本未保完整素材、包、预设或插件');
  }
  async function copySnapshot(snapshot, to) {
    if (!pathOf(snapshot?.workId) || !pathOf(to) || to.toLowerCase() === snapshot.workId.toLowerCase()) reject('DSHT_CREATOR_MATERIAL_BINDING', '只向原复制分配的独立卡补带素材');
    await current();
    assertRetained(snapshot, await readSnapshot(snapshot.workId));
    const key = castAssets.keyOf(to), directory = `cast-assets/${key}`;
    if ((await profileData.list(directory)).length || (await profileData.list(`card-plugins/${key}`)).length) reject('DSHT_CREATOR_MATERIAL_TARGET', '副本素材目标已有内容，保留现场，不覆盖');
    for (const [name, bytes] of snapshot.files) {
      await current();
      await profileData.writeBytes(`${directory}/files/${name}`, bytes);
    }
    const manifest = structuredClone(snapshot.manifest);
    delete manifest.source;
    if (manifest.plugins?.length) {
      const entries = new Map([...snapshot.pluginFiles].map(([path, bytes]) => [path, { path, size: bytes.length }]));
      const zip = { entries, async stream(entry) { return Readable.from([snapshot.pluginFiles.get(entry.path)]); } };
      await current();
      const staged = await cardPlugins.stage(zip, { cardKey: key, plugins: snapshot.plugins });
      if (staged.length !== manifest.plugins.length || staged.some((row, index) =>
        ['name', 'folder', 'sha256', 'files', 'bytes'].some(field => row[field] !== manifest.plugins[index][field]))) {
        reject('DSHT_CREATOR_MATERIAL_READBACK', '原插件 stage 未核准同一插件文件身份');
      }
    }
    await current();
    await castAssets.replaceManifest(to, manifest);
    if (manifest.plugins?.some(plugin => plugin.enabled === true)) {
      await current();
      await cardPlugins.enable({ cardKey: key, cardPath: to, plugins: manifest.plugins.filter(plugin => plugin.enabled === true) });
    }
    await current();
    assertCopied(snapshot, await readSnapshot(snapshot.workId), await readSnapshot(to));
  }
  return Object.freeze({ readSnapshot, copySnapshot, assertRetained, assertCopied });
}
