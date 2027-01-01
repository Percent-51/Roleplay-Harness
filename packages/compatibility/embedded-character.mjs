import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { isValidBase64 } from './base64.mjs';
import { readZip, utf8 } from './safe-zip-reader.mjs';

const limit = 96 * 1024 * 1024;
function requireCard(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { code: 'CARD_EMBEDDED' });
}

const formats = { json: 'application/json', js: 'text/javascript', css: 'text/css', html: 'text/html',
  mp3: 'audio/mpeg', mp4: 'video/mp4', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' };

function bundle(parts) {
  const size = parts.reduce((total, part) => total + part.length, 0);
  requireCard(size > 0 && size <= limit, '角色工程缺失或超过 96 MiB');
  const entries = readZip(Buffer.concat(parts, size), { maxArchiveBytes: limit }, false, true);
  const files = new Map(entries.map(entry => [entry.id, entry]));
  requireCard(files.has('manifest.json') && files.has('character.json'), '角色工程缺少清单或角色定义');
  const manifest = JSON.parse(utf8(files.get('manifest.json').bytes));
  files.delete('manifest.json');
  requireCard(manifest.format === 'eleckoi.character-bundle' && manifest.version === 1 &&
    Array.isArray(manifest.files) && manifest.files.length === files.size, '角色工程清单版本或数量不符');
  const pending = new Set(files.keys());
  for (const row of manifest.files) {
    requireCard(pending.delete(row.path), '角色工程清单存在重复或缺失文件');
    const { bytes } = files.get(row.path);
    requireCard(row.size === bytes.length && createHash('sha256').update(bytes).digest('hex') === row.sha256,
      '角色工程文件与清单校验值不符');
  }
  const card = JSON.parse(utf8(files.get('character.json').bytes));
  files.delete('character.json');
  const referenced = new Set();
  for (const asset of card.assets ?? []) {
    const file = files.get(asset.data?.file);
    requireCard(file?.id.startsWith('portraits/') && file.bytes.length === asset.bytes, '角色立绘引用无效');
    referenced.add(file.id);
    file.mimeType = asset.media_type === 'image/png' ? 'image/png' : 'application/octet-stream';
  }
  const project = readEmbeddedProject(card.frontends, files, { referenced });
  requireCard(referenced.size === files.size, '存在未绑定至角色或前端的附件');
  for (const file of files.values()) {
    const ext = file.id.split('.').at(-1);
    file.mimeType ??= Object.hasOwn(formats, ext) ? formats[ext] : 'application/octet-stream';
  }
  return { card, assets: [...files.values()], project };
}

// The original project index determines its directory, even when only the
// selected project is being checked against a portable backup.
export function readEmbeddedProject(frontends, files, { referenced = new Set(), selectedOnly = false } = {}) {
  let project;
  for (const [index, item] of (frontends?.projects ?? []).entries()) {
    if (selectedOnly && item.id !== frontends.selectedProjectId) continue;
    const prefix = `frontends/${index}/`;
    const members = item.files.map(row => {
      const file = files.get(row.content?.file);
      requireCard(file?.bytes instanceof Uint8Array && file.id === prefix + row.path &&
        !referenced.has(file.id) && row.encoding === 'base64', '前端附件引用与工程目录不符');
      referenced.add(file.id);
      return { path: row.path, id: file.id };
    });
    if (item.id !== frontends.selectedProjectId) continue;
    const spec = members.find(row => row.path === 'eleckoi.frontend.json');
    requireCard(!project && spec, '所选前端工程不唯一或缺少入口声明');
    if (selectedOnly) {
      for (const id of files.keys()) if (id.startsWith(prefix)) requireCard(referenced.has(id), '所选前端工程含未声明附件');
    }
    const { entryFile, manifestVersion } = JSON.parse(utf8(files.get(spec.id).bytes));
    requireCard(manifestVersion === 1 && members.some(row => row.path === entryFile), '所选前端工程入口无效');
    project = { entryFile, files: members };
  }
  requireCard(!frontends?.selectedProjectId || project, '找不到所选前端工程');
  return project;
}

function regexRule(row, index) {
  requireCard(Array.isArray(row.targets) && typeof row.pattern === 'string' && row.pattern.trim() &&
    typeof row.replacement === 'string', '工程正则缺少作用域、模式或替换文本');
  const placement = [];
  if (row.targets.includes('UserInput')) placement.push(1);
  if (row.targets.includes('AiOutput')) placement.push(2);
  // These are SDK views or source-language templates, not ST replacement HTML.
  const requires = row.replacement.includes('<%') ? 'ejs' :
    /<meta\b[^>]*\bname\s*=\s*["']eleckoi-author-api["']/i.test(row.replacement) ? 'author-api' :
    !placement.length ? 'scope' : null;
  return { id: row.id ?? `embedded-${index}`, scriptName: row.name ?? `导入正则 ${index + 1}`, findRegex: row.pattern, replaceString: row.replacement, placement,
    ...(requires && { embeddedRequirement: requires }),
    disabled: !!requires || row.enabled === false, markdownOnly: row.display_only ?? row.displayOnly ?? false,
    promptOnly: row.prompt_only ?? row.promptOnly ?? false, runOnEdit: row.run_on_edit ?? row.runOnEdit ?? false,
    trimStrings: row.trim_strings ?? [], minDepth: row.min_depth ?? null, maxDepth: row.max_depth ?? null,
    substituteRegex: row.substitute_regex ?? 0 };
}

// An editor's active version is not the seed of every conversation. Keep
// source IDs aligned with the actual greeting slots, even for equal text.
function openingStates(first, alternates, versions) {
  requireCard(Array.isArray(versions), '角色变量版本表无效');
  const available = new Map();
  for (const row of versions) {
    const id = row?.id || row?.active_version_id;
    requireCard(typeof id === 'string' && id.trim() && !available.has(id), '角色变量版本标识缺失或重复');
    available.set(id, row);
  }
  const openings = new Set(), used = new Map();
  function bind(message) {
    const { id, variableVersionId } = message;
    requireCard(typeof id === 'string' && id.trim() && !openings.has(id), '角色开场标识缺失或重复');
    openings.add(id);
    const version = available.get(variableVersionId);
    if (!version) return { openingId: id, variableVersionId: null };
    const state = version.initial_state ?? {};
    requireCard(typeof state === 'object' && !Array.isArray(state), '开场变量初值须为对象');
    used.set(variableVersionId, { id: variableVersionId, initialState: state });
    return { openingId: id, variableVersionId };
  }
  return { first: first ? bind(first) : null, alternates: alternates.map(bind), versions: [...used.values()] };
}

export function readEmbeddedCharacter(marker, parts, validate) {
  let card, assets, project;
  if (marker.keyword === 'eleckoi-card') {
    requireCard(!parts.length && marker.value.length <= 32 * 1024 * 1024 && isValidBase64(marker.value), '角色压缩文本无效');
    const bytes = gunzipSync(Buffer.from(marker.value, 'base64'), { maxOutputLength: 32 * 1024 * 1024 });
    card = JSON.parse(utf8(bytes));
  } else {
    requireCard(marker.value === '1', '不支持此角色包版本');
    ({ card, assets, project } = bundle(parts));
  }
  requireCard(card.format === 'eleckoi.character-card' && card.version === (assets ? 3 : 2) &&
    typeof card.character?.name === 'string' && card.character.name.trim(), '角色定义版本或名称无效');
  validate(card);
  const parse = field => {
    const value = field ? JSON.parse(field) : {};
    validate(value);
    return value;
  };
  const openings = parse(card.character_openings), settings = parse(card.setting_library), variables = parse(card.variable_config);
  const version = settings.versions?.find(row => row.id === settings.active_version_id);
  requireCard(!settings.versions?.length || version, '找不到角色的当前设定版本');
  const entries = (version?.entries ?? []).map((row, id) => {
    const active = row.kind === 'normal' && row.trigger_mode === 'always' && row.content_mode === 'plain_text';
    return { id, comment: row.title ?? '', keys: row.keywords ?? [], content: row.content ?? '',
      enabled: active && row.enabled !== false, constant: active, position: 'before_char', insertion_order: row.order ?? id };
  });
  const choices = openings.openingMessages ?? [];
  const selected = choices.find(row => row.id === openings.defaultOpeningMessageId);
  requireCard(!openings.defaultOpeningMessageId || selected, '默认开场引用不存在');
  const visible = openings.enabled !== false && card.character.show_opening !== false;
  const alternates = visible ? choices.filter(row => row !== selected) : [];
  const rules = (card.regex_rules ?? []).map(regexRule);
  if (card.regex_enabled === false) for (const rule of rules) rule.disabled = true;
  const profile = { version: card.version, ...(project && { project }),
    ...(!visible && { disabledOpenings: choices.map(row => row.content) }),
    scriptTrees: card.script_library?.trees?.length ?? 0, variableCount: variables.variables?.length ?? 0,
    ejsEntries: version?.entries.filter(row => row.content_mode === 'ejs').length ?? 0,
    inactiveEntries: entries.filter(row => !row.enabled).length, unsupportedRules: rules.filter(row => row.embeddedRequirement).length };
  const data = { name: card.character.name, creator: card.character.author_name ?? '',
    first_mes: visible ? selected?.content ?? card.character.opening ?? '' : '',
    alternate_greetings: alternates.map(row => row.content),
    character_book: { entries }, extensions: { regex_scripts: rules, embedded_character: profile,
      initialVariableState: variables.initial_state ?? {} } };
  if (card.version === 3 && visible && choices.length && variables.versions?.length)
    data.extensions.embedded_opening_states = openingStates(selected, alternates, variables.versions);
  return { original: { data }, sourceCard: card, assets };
}
