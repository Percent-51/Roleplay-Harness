// Node 工坊入口。不要让媒体文件依赖进入逐轮正文守卫或浏览器入口。
import { relativeId } from '../compatibility/safe-zip-reader.mjs';
import { mediaCatalog } from '../cooperative-rp-runtime/work-package/media-lease-range.mjs';
import { createPortraitReader, validateComposer } from '../cooperative-rp-runtime/work-package/sdk-v2-protocol.mjs';

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const rows = value => Array.isArray(value) ? value : [];
const normalize = text => text.normalize('NFKC').replace(/[\p{Cf}\s]/gu, '');
const platform = ['rp', 'hub'].join('');
const restricted = text => normalize(text).toLowerCase().replace(/[-_]/g, '').includes(platform);

function walk(value, path, visit) {
  visit(value, path);
  if (Array.isArray(value)) value.forEach((child, i) => walk(child, `${path}[${i}]`, visit));
  else if (record(value)) for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`, visit);
}

function checkSurfaces({ engine, pack, config, catalog, secretLiterals = [] }, issue) {
  const secrets = new Map();
  const remember = (text, path, explicit = false) => {
    if (!nonempty(text)) return;
    const literal = normalize(text);
    if (literal && (explicit || literal.length >= 4)) secrets.set(literal, path);
  };
  secretLiterals.forEach((text, i) => remember(text, `secretLiterals[${i}]`, true));
  for (const [root, data] of [['pack', pack], ['config', config], ['catalog', catalog]]) {
    walk(data, root, (value, path) => {
      if (typeof value === 'string' && restricted(value) || record(value) && Object.keys(value).some(restricted)) {
        issue('restricted-platform', path, '移除禁用参考平台标识');
      }
      if (!record(value) || root !== 'pack') return;
      for (const key of ['leakTestLiteral', 'secretAgenda', 'secret']) remember(value[key], `${path}.${key}`, key !== 'secretAgenda');
      const visibility = value.initialVisibility ?? value.visibility;
      const scope = visibility?.scope ?? visibility;
      const privateLore = engine === 'at' && (path.startsWith('pack.worldbook[') || path.startsWith('pack.stCompatibility.worldbook.entries[')) &&
        (Array.isArray(value.knownBy) && !value.knownBy.includes('player') || rows(value.excludeActors).includes('player') ||
          pack.writerIsolation === true && value.contextRole === 'actor');
      if (privateLore || ['world_only', 'actor_private', 'actors'].includes(scope)) {
        for (const key of ['text', 'content', 'summary', 'fact', 'value', 'initial', 'hardConsequence', 'sentinel']) {
          remember(value[key], `${path}.${key}`, key === 'sentinel' || key === 'fact');
        }
      }
    });
  }
  const check = (text, path) => {
    if (typeof text !== 'string') return;
    const value = normalize(text);
    if (/world_only|actor_private/i.test(value)) issue('private-marker', path, '移除公开字段中的私密标记');
    for (const [literal, sourcePath] of secrets) if (value.includes(literal)) {
      issue('private-literal', path, '公开内容含私密原文，请核对公开范围', 'error', sourcePath);
      break;
    }
  };
  for (const key of ['manifest', 'metadata', 'title', 'name', 'description', 'summary', 'synopsis', 'publicSummary', 'tags', 'openingNarrative']) {
    walk(pack[key], `pack.${key}`, check);
  }
  for (const key of ['title', 'summary', 'description', 'publicSummary', 'openingNarrative']) {
    check(config?.[key], `config.${key}`);
    check(pack.world?.[key], `pack.world.${key}`);
  }
  const opening = (row, path) => {
    if (typeof row === 'string') check(row, path);
    else for (const key of ['label', 'title', 'summary', 'playerOpening', 'openingNarrative', 'text']) check(row?.[key], `${path}.${key}`);
  };
  opening(pack.world?.opening, 'pack.world.opening');
  for (const key of ['openings', 'groupOpenings']) rows(pack[key]).forEach((row, i) => opening(row, `pack.${key}[${i}]`));
  rows(pack.ui?.templates).forEach((row, i) => check(row?.title, `pack.ui.templates[${i}].title`));
}

function checkOpenings({ engine, pack }, issue) {
  if (engine === 'at') {
    for (const [key, states] of [['openings', 'openingStates'], ['groupOpenings', 'groupOpeningStates']]) {
      const list = pack[key];
      if (key === 'openings' ? !rows(list).length : list !== undefined && !Array.isArray(list)) {
        issue('invalid-openings', `pack.${key}`, '检查开场列表');
      }
      rows(list).forEach((row, i) => { if (!nonempty(row)) issue('empty-opening', `pack.${key}[${i}]`, '填写开场正文'); });
      if (pack[states] !== undefined && (!Array.isArray(pack[states]) || pack[states].length !== list?.length)) {
        issue('opening-states', `pack.${states}`, '开场初始状态须按开场顺序一一对应');
      }
    }
    return;
  }
  const locations = new Set(rows(pack.lore?.locations).map(row => row?.id));
  const actors = new Set(rows(pack.characters?.fixed).map(row => row?.id));
  const base = pack.world?.opening, ids = new Set();
  if (pack.openings !== undefined && !Array.isArray(pack.openings)) issue('invalid-openings', 'pack.openings', '开局须为数组');
  const explicit = rows(pack.openings).length > 0;
  (explicit ? pack.openings : [base]).forEach((entry, i) => {
    const path = explicit ? `pack.openings[${i}]` : 'pack.world.opening';
    if (!record(entry)) return issue('invalid-opening', path, '缺少有效开局');
    if (explicit) {
      if (!nonempty(entry.id) || ids.has(entry.id.trim())) issue('opening-id', `${path}.id`, '开局 ID 必须非空且唯一');
      else ids.add(entry.id.trim());
    }
    const location = entry.locationId ?? base?.locationId;
    if (!nonempty(location) || !locations.has(location)) issue('opening-location', `${path}.locationId`, '选择已声明的起始地点');
    if (!nonempty(entry.summary ?? base?.summary)) issue('opening-summary', `${path}.summary`, '填写开局摘要');
    const present = entry.present ?? base?.present ?? [];
    if (!Array.isArray(present)) issue('opening-actors', `${path}.present`, '在场人物须为数组');
    rows(present).forEach((id, j) => {
      if (!nonempty(id) || !actors.has(id)) issue('opening-actor', `${path}.present[${j}]`, '在场人物未登记');
    });
    for (const key of Object.keys(entry.ledgerOverrides ?? {})) {
      if (!Object.hasOwn(pack.ledger?.fields ?? {}, key)) issue('opening-field', `${path}.ledgerOverrides.${key}`, '开局引用了未声明字段');
    }
  });
}

function checkAssets(input, issue) {
  const { engine, pack, config = {}, catalog = { assets: [] }, files, portraitCharacterIds } = input;
  const stage = engine === 'lw' && (pack.ui?.sdkVersion === 2 || pack.ui?.templates?.[0]?.placement === 'stage');
  const inventory = new Set(rows(files));
  if (!record(config) || !record(catalog)) return issue('invalid-json', !record(config) ? 'config' : 'catalog', '需要 JSON 对象');
  if (stage && !Array.isArray(files)) issue('missing-inventory', 'files', '请提供已核验的包内文件清单');
  if (inventory.has('ui/ui-config.json') !== (input.config !== undefined)) issue('config-source', 'config', '配置与文件清单不匹配');
  if (inventory.has('media/catalog.json') !== (input.catalog !== undefined)) issue('catalog-source', 'catalog', '媒体清单与文件清单不匹配');
  const requireFile = (name, path, dir, optional = false) => {
    try { relativeId(name); } catch { return issue('invalid-path', path, '使用合法的包内相对路径'); }
    if (!name.startsWith(dir + '/')) return issue('invalid-path', path, '文件不在规定目录');
    if (!inventory.has(name)) issue(optional ? 'empty-slot' : 'missing-file', path,
      optional ? '可选媒体槽位尚未填充' : '文件清单中缺少该资源', optional ? 'warn' : 'error');
  };
  if (stage) {
    try { validateComposer(config.hostComposer ?? pack.ui.hostComposer ?? 'docked'); }
    catch { issue('invalid-composer', 'config.hostComposer', '选择有效的宿主输入模式'); }
    const entry = pack.ui.templates?.[0]?.entryFile;
    if (!nonempty(entry) || !entry.endsWith('.html')) issue('stage-entry', 'pack.ui.templates[0].entryFile', '指定舞台 HTML 入口');
    else requireFile(entry, 'pack.ui.templates[0].entryFile', 'ui');
    if (config.nestedPage) requireFile(`ui/${config.nestedPage}`, 'config.nestedPage', 'ui');
    for (const [key, asset] of Object.entries(config.assets ?? {})) {
      if (typeof asset === 'string' && asset.includes('/')) requireFile(`ui/${asset}`, `config.assets.${key}`, 'ui');
    }
  }
  const assets = new Map(), paths = new Set();
  for (const key of ['assets', 'slots']) {
    if (key === 'slots' && catalog.slots === undefined) continue;
    if (!Array.isArray(catalog[key])) issue('invalid-catalog', `catalog.${key}`, '媒体清单须为数组');
    rows(catalog[key]).forEach((row, i) => {
      const path = `catalog.${key}[${i}]`;
      let asset;
      try { asset = mediaCatalog([row]).get(row.assetId); }
      catch { return issue('invalid-asset', path, '检查媒体标识、相对路径、格式和可见性'); }
      if (assets.has(row.assetId)) issue('duplicate-asset', `${path}.assetId`, '媒体 ID 重复');
      if (paths.has(asset.path.toLowerCase())) issue('duplicate-path', `${path}.path`, '媒体路径重复');
      paths.add(asset.path.toLowerCase());
      assets.set(row.assetId, asset);
      requireFile(asset.path, `${path}.path`, 'media', key === 'slots');
    });
  }
  const reference = (id, path, type) => {
    const asset = assets.get(id);
    if (!asset || type && !asset.type.startsWith(type + '/') || type === 'audio' && !inventory.has(asset.path)) {
      issue('asset-reference', path, '引用的媒体不存在或类型不匹配');
    }
  };
  for (const [key, id] of Object.entries(config.tracks ?? {})) reference(id, `config.tracks.${key}`, 'audio');
  const checkReference = (value, path) => {
    if (/\.(?:assetId|coverAssetId|avatarAssetId|portraitAssetId)$/.test(path)) {
      reference(value, path, path.startsWith('config.portraitHotspots.') || !path.endsWith('.assetId') ? 'image' : undefined);
    }
  };
  walk(config, 'config', checkReference);
  walk(pack.manifest, 'pack.manifest', checkReference);
  walk(pack.openings, 'pack.openings', checkReference);
  if (!Object.hasOwn(config, 'portraitHotspots')) return;
  try { createPortraitReader(config.portraitHotspots); }
  catch { issue('invalid-hotspots', 'config.portraitHotspots', '检查角色、模板区域、覆写引用、坐标和动作'); }
  if (portraitCharacterIds) for (const id of Object.keys(config.portraitHotspots?.characters ?? {})) {
    if (!portraitCharacterIds.includes(id)) issue('portrait-character', `config.portraitHotspots.characters.${id}`, '未登记的舞台角色');
  }
}

export function auditPublication(input) {
  if (!['lw', 'at'].includes(input?.engine) || !record(input.pack)) throw new TypeError('请选择目标引擎并传入作品对象');
  const issues = [];
  const issue = (code, targetPath, message, severity = 'error', sourcePath) => {
    issues.push({ issueId: `${code}:${targetPath}`, severity, code, targetPath, message, ...(sourcePath && { sourcePath }) });
  };
  checkSurfaces(input, issue);
  checkOpenings(input, issue);
  checkAssets(input, issue);
  return { publishable: !issues.some(row => row.severity === 'error'), issues };
}
