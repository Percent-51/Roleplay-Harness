/**
 * Phase 10A：`create-game` 脚手架。
 *
 * 一条命令把「空目录」变成「可跑的新游戏骨架」：
 *
 *   node tools/create-game.mjs <target-dir> --template station --profile exploration
 *     [--name "显示名"] [--id package-id] [--mode normal|sandbox]
 *     [--force] [--dry-run]
 *
 * 行为（与 `docs/phase10a-template-create-game.md` §3 的九条一一对应）：
 *
 * 1. 目标目录必须为空或不存在；非空且无 `--force` → `create_game_target_not_empty`
 *    （`--force` 只覆盖本工具会写的文件，不删除作者自己放进去的文件）；
 * 2. `--template` 必须存在于模板根（默认 `<repo>/templates/`），否则
 *    `create_game_template_unknown`；
 * 3. `--profile` 必须是模板 manifest 声明支持的，否则
 *    `create_game_profile_unsupported`（缺省取模板的 `defaultProfile`）；
 * 4. `--id` 缺省从目录名派生：小写、非字母数字转 `-`、折叠连续 `-`、去首尾 `-`，
 *    结果必须匹配 `^[a-z0-9][a-z0-9-]*$`，否则 `create_game_id_invalid`；
 * 5. 生成后自动校验：世界包结构 + Profile（`src/profile-interface.mjs`）+
 *    生成包自带的冒烟测试（`node --test tests/smoke.test.mjs`）；
 * 6. 校验失败保留现场、打印原因、退出码非 0（`create_game_validate_failed`）；
 * 7. `--dry-run` 只打印将要创建的文件，不写盘、不校验；
 * 8. `--mode normal|sandbox` 写进 manifest 与 README（沙盒模式显著提示
 *    「编辑会产生带来源标记的变更」）；本阶段只写标记，不实现编辑 UI/命令；
 * 9. 成功后打印下一步：改哪些文件、怎么跑 demo、怎么存读档。
 *
 * 依赖边界（任务卡第 10 条）：本文件只 import
 *   `node:fs` / `node:path` / `node:url` / `node:child_process`
 *   + `../src/validate.mjs`（`ContractError`）
 *   + `../src/profile-interface.mjs`（`validateProfileDefinition`）。
 * 它**不** import 引擎（`reference/engine.mjs`）、`src/context-*`、存档、Profile
 * 加载器或任何网络模块；世界包的 `createWorldState` / `createContextIndex` /
 * 存档往返由**生成包自带的冒烟测试**用真实运行时证明，而不是在这里复制一份引擎。
 * `node:child_process` 只用于以子进程方式跑那个冒烟测试，不加载任何代码进本进程。
 *
 * 确定性：不读时间、不用随机数；同一 target/参数生成的文件逐字节一致（唯一随位置
 * 变化的是指向运行时仓库的 `runtime.root` 与冒烟测试的 import 前缀）。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ContractError } from '../src/validate.mjs';
import { validateProfileDefinition } from '../src/profile-interface.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
export const DEFAULT_TEMPLATE_ROOT = join(REPO_ROOT, 'templates');

/** 生成包的 manifest 版本字段（内容版本，不是协议版本）。 */
export const PACKAGE_VERSION = '0.1.0';
/** 生成包遵循的世界运行时协议版本。 */
export const PROTOCOL_VERSION = '0.2.0';
export const PACKAGE_FORMAT = 'world-package';
export const PACKAGE_FORMAT_VERSION = '1';
export const TEMPLATE_FORMAT = 'create-game-template';

/** 第一版只做三个 Profile 骨架（规格 §5）。 */
export const KNOWN_PROFILES = Object.freeze(['exploration', 'intimate', 'hybrid']);
export const KNOWN_MODES = Object.freeze(['normal', 'sandbox']);
export const CONFORMANCE_LEVELS = Object.freeze(['core', 'playable', 'knowledge', 'runtime']);
export const CONTENT_RATINGS = Object.freeze(['general', 'mature', 'explicit']);

/** 与 9D-2b `createContextIndex` 同口径的**结构**镜像；语义以冒烟测试为准。 */
const INDEX_KINDS = Object.freeze(['lore', 'place', 'npc', 'rule', 'memory', 'state', 'event']);
const KNOWLEDGE_CLASSES = Object.freeze(['public', 'npc_private', 'truth']);
const TIME_RULE_KEYS = Object.freeze(['dawnStart', 'dayStart', 'duskStart', 'nightStart']);
const WEATHER_KINDS = Object.freeze(['clear', 'overcast', 'rain', 'snow', 'fog', 'storm']);
const DEMO_VERBS = Object.freeze(['move', 'take', 'put', 'unlock', 'open', 'close', 'search']);

const PACKAGE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const PROFILE_ID_PATTERN = /^[a-z][a-z0-9._-]{0,127}$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

/**
 * 三个 Profile 骨架的内容分级。模板 manifest 的 `contentRatings` 必须与这里一致
 * （校验时交叉核对），Profile 文件里的 `contentPolicy.rating` 也必须一致。
 */
export const PROFILE_CONTENT_POLICY = Object.freeze({
  exploration: Object.freeze({ contentRating: 'general', ageGate: false, boundariesRequired: false }),
  intimate: Object.freeze({ contentRating: 'mature', ageGate: true, boundariesRequired: true }),
  hybrid: Object.freeze({ contentRating: 'mature', ageGate: true, boundariesRequired: true })
});

/** 任务卡列出的六个确定性错误码（另加 CLI 用法错误）。 */
export const CREATE_GAME_ERROR_CODES = Object.freeze([
  'create_game_target_not_empty',
  'create_game_template_unknown',
  'create_game_profile_unsupported',
  'create_game_id_invalid',
  'create_game_write_failed',
  'create_game_validate_failed',
  'create_game_usage_invalid'
]);

export class CreateGameError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CreateGameError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CreateGameError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function toPosix(path) {
  return path.split('\\').join('/');
}

/**
 * 从目录名派生 package id（规格 §3 规则 4）：
 * 小写 → 非字母数字折叠为 `-` → 去首尾 `-`。返回值可能为空串，由调用方判定非法。
 */
export function derivePackageId(targetDir) {
  const normalized = String(targetDir ?? '').replace(/[\\/]+$/, '');
  const segments = normalized.split(/[\\/]/);
  const base = segments[segments.length - 1] || '';
  return base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * `import` 说明符：从 `fromDir` 指向 `toDir` 的模块路径。
 *
 * 同盘 → 相对说明符（`./x` / `../x` 形式）；跨盘（Windows 临时目录在 C:、仓库在
 * D:）无法相对，回退成 `file://` URL。这两种形式 Node 都接受，而且都不含明文
 * 本机路径以外的东西。
 */
export function moduleSpecifier(fromDir, toDir) {
  const rel = relative(resolve(fromDir), resolve(toDir));
  if (!rel) return '.';
  if (isAbsolute(rel)) return pathToFileURL(resolve(toDir)).href.replace(/\/$/, '');
  const posix = toPosix(rel);
  return posix.startsWith('..') ? posix : `./${posix}`;
}

function profileIdFor(packageId, profile) {
  const base = /^[a-z]/.test(packageId) ? packageId : `pkg-${packageId}`;
  const candidate = `${base.slice(0, 100)}.${profile}`;
  return PROFILE_ID_PATTERN.test(candidate) ? candidate : `pkg.${profile}`;
}

function profileSummaryFor(profile) {
  if (profile === 'intimate') {
    return '亲密骨架：`actions` 是关系阶段/同意/边界（approach / propose / accept / '
      + 'withdraw / aftercare / boundary / reset），`stateDomains` 含 `intimate`，'
      + '内容分级 `mature`，`boundariesRequired: true`。';
  }
  if (profile === 'hybrid') {
    return '混合骨架：探索动作与亲密动作的并集，`stateDomains` 覆盖全部 9 个域，'
      + '内容分级 `mature`，`boundariesRequired: true`。';
  }
  return '探索骨架：动作以移动/取放/开门/搜索/询问为主，`stateDomains` 不含 '
    + '`intimate`，内容分级 `general`。';
}

function modeWarningFor(mode) {
  if (mode === 'sandbox') {
    return [
      '> ⚠ **沙盒模式（`mode: "sandbox"`）**：允许显式编辑，但每次编辑都必须带',
      '> `source: \'edit\'` 标记并进入审计；编辑产生的是「作者/玩家编辑」，不是',
      '> 「游戏内经历」，两者在存档与审计里必须可区分。安全不变量（同意、年龄、',
      '> 隐私、边界）在沙盒模式下同样不可关闭。',
      '>',
      '> 本骨架只写入标记与提示，**不实现**编辑 UI/命令（那是 Phase 10D）。',
      ''
    ].join('\n');
  }
  return [
    '> **正常模式（`mode: "normal"`）**：AI 走提案/提交，模型不能直接改 state；',
    '> 只有内核的 `validate → commit` 路径能把提案变成游戏事实。',
    ''
  ].join('\n');
}

function renderContextOf({ id, name, profile, mode, template, policy, conformance, runtimeRoot, testsRuntimeRoot }) {
  return {
    id,
    name,
    profile,
    profileId: profileIdFor(id, profile),
    mode,
    template,
    version: PACKAGE_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    contentRating: policy.contentRating,
    conformance,
    ageGate: String(policy.ageGate),
    boundariesRequired: String(policy.boundariesRequired),
    runtimeRoot,
    testsRuntimeRoot,
    createdBy: 'tools/create-game.mjs',
    modeWarning: modeWarningFor(mode),
    profileSummary: profileSummaryFor(profile)
  };
}

function renderText(text, context, relativePath) {
  return text.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key) => {
    if (!Object.hasOwn(context, key)) {
      fail('create_game_template_unknown', `placeholder:${key}@${relativePath}`);
    }
    return String(context[key]);
  });
}

function readJsonAt(filePath, code, detail) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    fail(code, `${detail}:${error.code || error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(code, `${detail}:invalid_json`);
  }
}

/**
 * 读取并校验模板描述符。
 *
 * 模板自己的 `manifest.json` 描述**模板**（支持的 profile、内容分级、数量契约），
 * 不复制进生成包；生成包的 `manifest.json` 由本工具按描述符与参数组装。
 */
export function loadTemplate(templateRoot, templateName) {
  if (!isNonEmptyString(templateName) || !PACKAGE_ID_PATTERN.test(templateName)) {
    fail('create_game_template_unknown', String(templateName));
  }
  const templateDir = join(resolve(templateRoot), templateName);
  const manifestPath = join(templateDir, 'manifest.json');
  if (!existsSync(manifestPath)) fail('create_game_template_unknown', templateName);

  const descriptor = readJsonAt(manifestPath, 'create_game_template_unknown', `manifest@${templateName}`);
  if (!isObject(descriptor)) fail('create_game_template_unknown', `manifest@${templateName}`);
  if (descriptor.format !== TEMPLATE_FORMAT) {
    fail('create_game_template_unknown', `format@${templateName}`);
  }
  if (descriptor.id !== templateName) fail('create_game_template_unknown', `id@${templateName}`);
  if (!isNonEmptyString(descriptor.description)) {
    fail('create_game_template_unknown', `description@${templateName}`);
  }
  if (!Array.isArray(descriptor.supportedProfiles) || descriptor.supportedProfiles.length === 0) {
    fail('create_game_template_unknown', `supportedProfiles@${templateName}`);
  }
  for (const profile of descriptor.supportedProfiles) {
    if (!KNOWN_PROFILES.includes(profile)) {
      fail('create_game_template_unknown', `supportedProfiles:${profile}`);
    }
    if (!isObject(descriptor.profiles) || !isNonEmptyString(descriptor.profiles[profile])) {
      fail('create_game_template_unknown', `profiles:${profile}`);
    }
    const profilePath = join(templateDir, descriptor.profiles[profile]);
    if (!existsSync(profilePath)) fail('create_game_template_unknown', `profiles:${profile}:missing`);
    const rating = descriptor.contentRatings?.[profile];
    if (!CONTENT_RATINGS.includes(rating)) {
      fail('create_game_template_unknown', `contentRatings:${profile}`);
    }
    if (rating !== PROFILE_CONTENT_POLICY[profile].contentRating) {
      fail('create_game_template_unknown', `contentRatings:${profile}:mismatch`);
    }
  }
  if (!descriptor.supportedProfiles.includes(descriptor.defaultProfile)) {
    fail('create_game_template_unknown', `defaultProfile@${templateName}`);
  }
  if (!CONFORMANCE_LEVELS.includes(descriptor.conformance)) {
    fail('create_game_template_unknown', `conformance@${templateName}`);
  }
  const contract = descriptor.contract;
  if (!isObject(contract)) fail('create_game_template_unknown', `contract@${templateName}`);
  for (const key of ['places', 'connections', 'objects', 'items', 'npcs', 'lockedDoors']) {
    if (!Number.isInteger(contract[key]) || contract[key] < 0) {
      fail('create_game_template_unknown', `contract:${key}`);
    }
  }
  return { descriptor, templateDir, manifestPath };
}

function walkTemplateFiles(rootDir, currentDir = rootDir, output = []) {
  const entries = readdirSync(currentDir, { withFileTypes: true })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  for (const entry of entries) {
    const fullPath = join(currentDir, entry.name);
    const relativePath = toPosix(relative(rootDir, fullPath));
    if (entry.isDirectory()) {
      walkTemplateFiles(rootDir, fullPath, output);
    } else if (entry.isFile()) {
      output.push(relativePath);
    }
  }
  return output;
}

function buildPackageManifest({ id, name, profile, mode, template, conformance, runtimeRoot }) {
  const policy = PROFILE_CONTENT_POLICY[profile];
  return {
    format: PACKAGE_FORMAT,
    packageVersion: PACKAGE_FORMAT_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    id,
    name,
    version: PACKAGE_VERSION,
    license: 'CC-BY-4.0',
    conformance,
    profile,
    contentRating: policy.contentRating,
    mode,
    template,
    createdBy: 'tools/create-game.mjs',
    entry: {
      places: 'world/places.json',
      connections: 'world/connections.json',
      objects: 'world/objects.json',
      items: 'world/items.json',
      npcs: 'npcs/npcs.json',
      rules: 'rules/rules.json',
      lore: 'lore/lore.json',
      prompts: 'prompts/style.json',
      index: 'index/index.json',
      profile: 'profile/profile.json',
      loader: 'world/load.mjs',
      demo: 'demo.mjs',
      tests: 'tests/smoke.test.mjs'
    },
    runtime: { engine: '>=0.3.0', root: runtimeRoot },
    worldSeed: id,
    contentRefs: []
  };
}

/**
 * 规划生成物：返回 `[{ path, content }]`（按路径升序）。
 *
 * 只渲染模板里的普通文件；模板描述符 `manifest.json` 与 `profile/<variant>.json`
 * 是模板元数据，不进生成包——后者按所选 profile 复制为 `profile/profile.json`。
 */
export function planPackageFiles(options) {
  const {
    templateRoot = DEFAULT_TEMPLATE_ROOT,
    template,
    profile,
    id,
    name,
    mode,
    conformance,
    runtimeRoot,
    testsRuntimeRoot
  } = options;
  const { descriptor, templateDir } = loadTemplate(templateRoot, template);
  if (!descriptor.supportedProfiles.includes(profile)) {
    fail('create_game_profile_unsupported', `${profile}@${template}`);
  }
  const policy = PROFILE_CONTENT_POLICY[profile];
  const context = renderContextOf({
    id, name, profile, mode, template, policy, conformance, runtimeRoot, testsRuntimeRoot
  });

  const files = [];
  for (const relativePath of walkTemplateFiles(templateDir)) {
    if (relativePath === 'manifest.json') continue;
    if (relativePath === 'profile' || relativePath.startsWith('profile/')) continue;
    const content = readFileSync(join(templateDir, relativePath), 'utf8');
    files.push({ path: relativePath, content: renderText(content, context, relativePath) });
  }

  const profileSource = join(templateDir, descriptor.profiles[profile]);
  const profileContent = renderText(readFileSync(profileSource, 'utf8'), context, descriptor.profiles[profile]);
  files.push({ path: 'profile/profile.json', content: profileContent });

  const manifest = buildPackageManifest({
    id, name, profile, mode, template, conformance: conformance ?? descriptor.conformance, runtimeRoot
  });
  files.push({ path: 'manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n` });

  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return { files, manifest, descriptor };
}

function assertTargetUsable(targetDir, force) {
  if (!existsSync(targetDir)) return;
  const stat = statSync(targetDir);
  if (!stat.isDirectory()) fail('create_game_target_not_empty', 'target_is_file');
  if (readdirSync(targetDir).length === 0) return;
  if (!force) fail('create_game_target_not_empty', targetDir);
}

function writePackageFiles(targetDir, files) {
  const written = [];
  try {
    mkdirSync(targetDir, { recursive: true });
    for (const file of files) {
      const fullPath = join(targetDir, file.path);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, file.content, 'utf8');
      written.push(file.path);
    }
  } catch (error) {
    throw Object.assign(new CreateGameError('create_game_write_failed', `${written.length}/${files.length}`), {
      written,
      cause: error
    });
  }
  return written;
}

// --- 结构校验 ---------------------------------------------------------------

/**
 * 世界包结构校验（`validateWorldPackage`）。
 *
 * 只做**包内一致性与形状**：manifest 字段、世界分片互引、NPC 档案一致性、规则
 * 参数、索引条目、提示词、Profile（委托 `validateProfileDefinition`）、以及模板
 * 声明的数量契约。引擎语义（`createWorldState` / 存档往返 / `createContextIndex`
 * 的完整判定）不在这里复制，由生成包的冒烟测试用真实运行时证明。
 *
 * @returns {string[]} 错误列表；空数组表示通过。
 */
export function validateWorldPackage({ packageDir, manifest, template }) {
  const errors = [];
  const push = (message) => errors.push(message);
  const read = (relativePath) => {
    try {
      return JSON.parse(readFileSync(join(packageDir, relativePath), 'utf8'));
    } catch (error) {
      push(`file_invalid:${relativePath}:${error.code || 'parse'}`);
      return null;
    }
  };

  // --- manifest ---
  if (!isObject(manifest)) {
    push('manifest_invalid');
    return errors;
  }
  if (manifest.format !== PACKAGE_FORMAT) push('manifest_format_invalid');
  if (manifest.packageVersion !== PACKAGE_FORMAT_VERSION) push('manifest_package_version_invalid');
  if (manifest.protocolVersion !== PROTOCOL_VERSION) push('manifest_protocol_version_invalid');
  if (!PACKAGE_ID_PATTERN.test(String(manifest.id ?? ''))) push('manifest_id_invalid');
  if (!SEMVER_PATTERN.test(String(manifest.version ?? ''))) push('manifest_version_invalid');
  if (!isNonEmptyString(manifest.name)) push('manifest_name_invalid');
  if (!KNOWN_PROFILES.includes(manifest.profile)) push('manifest_profile_invalid');
  if (!KNOWN_MODES.includes(manifest.mode)) push('manifest_mode_invalid');
  if (!CONFORMANCE_LEVELS.includes(manifest.conformance)) push('manifest_conformance_invalid');
  if (manifest.template !== template.descriptor.id) push('manifest_template_invalid');
  if (manifest.worldSeed !== manifest.id) push('manifest_world_seed_invalid');
  if (!Array.isArray(manifest.contentRefs) || manifest.contentRefs.length !== 0) {
    push('manifest_content_refs_invalid');
  }
  if (!isObject(manifest.entry)) {
    push('manifest_entry_invalid');
  } else {
    for (const key of [
      'places', 'connections', 'objects', 'items', 'npcs', 'rules',
      'lore', 'prompts', 'index', 'profile', 'loader', 'demo', 'tests'
    ]) {
      const relativePath = manifest.entry[key];
      if (!isNonEmptyString(relativePath)) push(`manifest_entry_missing:${key}`);
      else if (!existsSync(join(packageDir, relativePath))) push(`manifest_entry_unresolved:${key}`);
    }
  }
  if (!isObject(manifest.runtime) || !isNonEmptyString(manifest.runtime.engine)) {
    push('manifest_runtime_invalid');
  }
  const expectedRating = PROFILE_CONTENT_POLICY[manifest.profile]?.contentRating;
  if (manifest.contentRating !== expectedRating) push('manifest_content_rating_invalid');

  const places = read('world/places.json') ?? {};
  const connections = read('world/connections.json') ?? [];
  const objects = read('world/objects.json') ?? {};
  const items = read('world/items.json') ?? {};
  const npcsFile = read('npcs/npcs.json') ?? {};
  const rules = read('rules/rules.json') ?? {};
  const lore = read('lore/lore.json') ?? {};
  const prompts = read('prompts/style.json') ?? {};
  const indexFile = read('index/index.json') ?? {};
  const profile = read('profile/profile.json');

  // --- places ---
  if (!isObject(places) || Object.keys(places).length === 0) {
    push('places_invalid');
  } else {
    for (const [id, place] of Object.entries(places)) {
      if (!isObject(place) || place.id !== id) push(`place_invalid:${id}`);
      else if (!isNonEmptyString(place.name)) push(`place_name_invalid:${id}`);
      else if (place.skylight !== undefined && typeof place.skylight !== 'boolean') {
        push(`place_skylight_invalid:${id}`);
      }
    }
  }

  // --- connections ---
  if (!Array.isArray(connections)) {
    push('connections_invalid');
  } else {
    for (const [index, connection] of connections.entries()) {
      if (!isObject(connection)) {
        push(`connection_invalid:${index}`);
        continue;
      }
      if (!Object.hasOwn(places, connection.from)) push(`connection_from_unknown:${index}`);
      if (!Object.hasOwn(places, connection.to)) push(`connection_to_unknown:${index}`);
      if (connection.minutes !== undefined && !isPositiveInteger(connection.minutes)) {
        push(`connection_minutes_invalid:${index}`);
      }
      if (connection.bidirectional !== undefined && typeof connection.bidirectional !== 'boolean') {
        push(`connection_bidirectional_invalid:${index}`);
      }
      if (connection.doorId !== undefined) {
        const door = objects[connection.doorId];
        if (!isObject(door)) push(`connection_door_unknown:${index}:${connection.doorId}`);
        else if (!isObject(door.door)) push(`connection_door_not_door:${index}:${connection.doorId}`);
      }
    }
  }

  // --- objects ---
  if (!isObject(objects)) {
    push('objects_invalid');
  } else {
    for (const [id, object] of Object.entries(objects)) {
      if (!isObject(object) || object.id !== id) {
        push(`object_invalid:${id}`);
        continue;
      }
      if (!isNonEmptyString(object.name)) push(`object_name_invalid:${id}`);
      if (!Object.hasOwn(places, object.place)) push(`object_place_unknown:${id}`);
      if (object.portable !== undefined && typeof object.portable !== 'boolean') {
        push(`object_portable_invalid:${id}`);
      }
      for (const entry of object.initialContents ?? []) {
        if (!isObject(entry)) {
          push(`object_contents_invalid:${id}`);
          continue;
        }
        if (entry.itemId !== undefined) {
          if (!isObject(items[entry.itemId])) push(`object_contents_item_unknown:${id}:${entry.itemId}`);
          if (!isPositiveInteger(entry.quantity)) push(`object_contents_quantity_invalid:${id}:${entry.itemId}`);
        } else if (entry.objectId !== undefined) {
          const inner = objects[entry.objectId];
          if (!isObject(inner)) push(`object_contents_object_unknown:${id}:${entry.objectId}`);
          else if (inner.portable !== true) push(`object_contents_object_not_portable:${id}:${entry.objectId}`);
          if (entry.quantity !== 1) push(`object_contents_object_quantity_invalid:${id}:${entry.objectId}`);
        } else {
          push(`object_contents_target_missing:${id}`);
        }
      }
      if (object.door !== undefined) {
        if (!isObject(object.door)) {
          push(`object_door_invalid:${id}`);
          continue;
        }
        for (const key of ['closed', 'locked']) {
          if (typeof object.door[key] !== 'boolean') push(`object_door_${key}_invalid:${id}`);
        }
        if (!isPositiveInteger(object.door.noiseLevel) || object.door.noiseLevel > 5) {
          push(`object_door_noise_invalid:${id}`);
        }
        if (object.door.keyItemId !== undefined && !isObject(items[object.door.keyItemId])) {
          push(`object_door_key_unknown:${id}:${object.door.keyItemId}`);
        }
      }
    }
  }

  // --- items ---
  if (!isObject(items)) {
    push('items_invalid');
  } else {
    for (const [id, item] of Object.entries(items)) {
      if (!isObject(item) || item.itemId !== id) {
        push(`item_invalid:${id}`);
        continue;
      }
      if (!isNonEmptyString(item.name)) push(`item_name_invalid:${id}`);
      if (typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight < 0) {
        push(`item_weight_invalid:${id}`);
      }
      if (item.tags !== undefined) {
        if (!Array.isArray(item.tags) || item.tags.some((tag) => !isNonEmptyString(tag))) {
          push(`item_tags_invalid:${id}`);
        }
      }
    }
  }

  // --- npcs（世界内最小档案与 npcs/ 作者档案必须一致） ---
  const npcs = npcsFile.npcs;
  if (!isObject(npcs)) {
    push('npcs_invalid');
  } else {
    for (const [id, npc] of Object.entries(npcs)) {
      if (!isObject(npc) || npc.id !== id) push(`npc_invalid:${id}`);
      else if (!isNonEmptyString(npc.name)) push(`npc_name_invalid:${id}`);
    }
    if (npcsFile.defaultNpcLocation !== undefined) {
      if (!Object.hasOwn(places, npcsFile.defaultNpcLocation)) push('npcs_default_location_unknown');
    } else if (Object.keys(npcs).length > 0) {
      push('npcs_default_location_missing');
    }
    if (npcsFile.generation !== undefined) {
      if (!isObject(npcsFile.generation)) {
        push('npcs_generation_invalid');
      } else {
        for (const id of Object.keys(npcsFile.generation)) {
          if (!Object.hasOwn(npcs, id)) push(`npcs_generation_unknown:${id}`);
        }
      }
    }
  }

  // --- rules ---
  const aliases = rules.intentAliases;
  if (!isObject(aliases)) {
    push('rules_aliases_invalid');
  } else {
    for (const [kind, alias] of Object.entries(aliases)) {
      if (!isObject(alias)) {
        push(`rules_alias_invalid:${kind}`);
        continue;
      }
      if (alias.objectId !== undefined && !isObject(objects[alias.objectId])) {
        push(`rules_alias_object_unknown:${kind}:${alias.objectId}`);
      }
      if (alias.itemId !== undefined && !isObject(items[alias.itemId])) {
        push(`rules_alias_item_unknown:${kind}:${alias.itemId}`);
      }
      for (const key of ['objectWords', 'itemWords']) {
        if (alias[key] !== undefined
          && (!Array.isArray(alias[key]) || alias[key].some((word) => !isNonEmptyString(word)))) {
          push(`rules_alias_words_invalid:${kind}:${key}`);
        }
      }
    }
  }
  if (rules.time !== undefined) {
    if (!isObject(rules.time)) {
      push('rules_time_invalid');
    } else {
      for (const key of TIME_RULE_KEYS) {
        const value = rules.time[key];
        if (!Number.isInteger(value) || value < 0 || value > 1440) push(`rules_time_${key}_invalid`);
      }
      if (!(rules.time.dawnStart < rules.time.dayStart
        && rules.time.dayStart < rules.time.duskStart
        && rules.time.duskStart < rules.time.nightStart)) {
        push('rules_time_order_invalid');
      }
    }
  }
  if (rules.weather !== undefined) {
    if (!isObject(rules.weather) || !isPositiveInteger(rules.weather.periodMinutes)
      || !Array.isArray(rules.weather.sequence) || rules.weather.sequence.length === 0) {
      push('rules_weather_invalid');
    } else {
      for (const entry of rules.weather.sequence) {
        if (typeof entry === 'string') {
          if (!WEATHER_KINDS.includes(entry)) push(`rules_weather_kind_invalid:${entry}`);
        } else if (!isObject(entry) || !WEATHER_KINDS.includes(entry.kind)) {
          push('rules_weather_entry_invalid');
        }
      }
    }
  }
  if (!isObject(rules.boundaries)) {
    push('rules_boundaries_invalid');
  } else if (rules.boundaries.rating !== manifest.contentRating) {
    push('rules_boundaries_rating_invalid');
  }
  const demoChain = rules.demoChain;
  if (!Array.isArray(demoChain)) {
    push('rules_demo_chain_invalid');
  } else {
    for (const [index, step] of demoChain.entries()) {
      if (!isNonEmptyString(step)) {
        push(`rules_demo_chain_step_invalid:${index}`);
        continue;
      }
      const [verb, argument] = step.split(':');
      if (!DEMO_VERBS.includes(verb)) push(`rules_demo_chain_verb_invalid:${index}:${verb}`);
      if (verb === 'move' && !Object.hasOwn(places, argument)) {
        push(`rules_demo_chain_place_unknown:${index}:${argument}`);
      }
      if (['open', 'close', 'unlock'].includes(verb) && !isObject(objects[argument])) {
        push(`rules_demo_chain_object_unknown:${index}:${argument}`);
      }
    }
  }

  // --- lore / prompts ---
  if (!isObject(lore) || !Array.isArray(lore.entries)) push('lore_invalid');
  if (!isObject(prompts) || !isObject(prompts.style) || !isObject(prompts.opening)
    || !isNonEmptyString(prompts.opening.text)) {
    push('prompts_invalid');
  } else if (!Object.hasOwn(places, prompts.opening.place)) {
    push('prompts_opening_place_unknown');
  }

  // --- index ---
  const entries = indexFile.entries;
  if (!Array.isArray(entries)) {
    push('index_invalid');
  } else {
    const seen = new Set();
    for (const [index, entry] of entries.entries()) {
      if (!isObject(entry)) {
        push(`index_entry_invalid:${index}`);
        continue;
      }
      if (!isNonEmptyString(entry.id)) push(`index_entry_id_invalid:${index}`);
      else if (seen.has(entry.id)) push(`index_entry_duplicate:${entry.id}`);
      else seen.add(entry.id);
      if (!INDEX_KINDS.includes(entry.kind)) push(`index_entry_kind_invalid:${index}`);
      if (!isNonEmptyString(entry.title)) push(`index_entry_title_invalid:${index}`);
      if (!isNonEmptyString(entry.text)) push(`index_entry_text_invalid:${index}`);
      if (!KNOWLEDGE_CLASSES.includes(entry.knowledgeClass)) push(`index_entry_class_invalid:${index}`);
      if (!CONTENT_RATINGS.includes(entry.rating)) push(`index_entry_rating_invalid:${index}`);
      if (!Number.isInteger(entry.tokens) || entry.tokens < 0) push(`index_entry_tokens_invalid:${index}`);
      if (entry.partialText !== undefined && entry.partialText === entry.text) {
        push(`index_entry_partial_invalid:${index}`);
      }
    }
  }

  // --- profile ---
  let normalizedProfile = null;
  try {
    normalizedProfile = validateProfileDefinition(profile);
  } catch (error) {
    if (error instanceof ContractError) {
      push(`profile_invalid:${error.code}${error.detail ? `:${error.detail}` : ''}`);
    } else {
      push(`profile_invalid:${error.code || 'unknown'}`);
    }
  }
  if (normalizedProfile) {
    if (normalizedProfile.contentPolicy.rating !== manifest.contentRating) {
      push('profile_content_rating_mismatch');
    }
    if (!normalizedProfile.id.endsWith(`.${manifest.profile}`)) {
      push('profile_id_suffix_invalid');
    }
  }

  // --- 模板声明的数量契约 ---
  const contract = template.descriptor.contract;
  const lockedDoors = Object.values(objects).filter((object) => isObject(object?.door) && object.door.locked === true);
  const counts = {
    places: Object.keys(places).length,
    connections: Array.isArray(connections) ? connections.length : 0,
    objects: Object.keys(objects).length,
    items: Object.keys(items).length,
    npcs: isObject(npcs) ? Object.keys(npcs).length : 0,
    lockedDoors: lockedDoors.length
  };
  for (const [key, expected] of Object.entries(contract)) {
    if (counts[key] !== expected) push(`contract_${key}_mismatch:${counts[key]}!=${expected}`);
  }

  return errors;
}

// --- 生成 -------------------------------------------------------------------

function normalizeOptions(options = {}) {
  const {
    targetDir,
    template = null,
    profile = null,
    name = null,
    id = null,
    mode = null,
    force = false,
    dryRun = false,
    templateRoot = DEFAULT_TEMPLATE_ROOT,
    repoRoot = REPO_ROOT,
    verify = true
  } = options;

  if (!isNonEmptyString(targetDir)) fail('create_game_usage_invalid', 'target_missing');
  if (!isNonEmptyString(template)) fail('create_game_usage_invalid', 'template_missing');
  if (mode !== null && !KNOWN_MODES.includes(mode)) fail('create_game_usage_invalid', `mode:${mode}`);
  if (name !== null && (!isNonEmptyString(name) || name.trim().length === 0)) {
    fail('create_game_usage_invalid', 'name');
  }
  return {
    targetDir: resolve(targetDir),
    template,
    profile,
    name,
    id,
    mode: mode ?? 'normal',
    force,
    dryRun,
    templateRoot: resolve(templateRoot),
    repoRoot: resolve(repoRoot),
    verify
  };
}

function tailOf(text, max = 1200) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `…${value.slice(-max)}` : value;
}

/**
 * 冒烟测试子进程的环境：必须摘掉 `NODE_TEST_CONTEXT`。
 *
 * 若 `create-game` 自己是被 `node --test` 拉起的（测试里就是这样），这个变量会
 * 被继承下去，子进程再跑 `node --test` 时会以为“正在测试文件里递归调用 run()”，
 * **跳过所有文件并返回 0**——那会变成一次假绿。摘掉它，子进程才是真正的独立
 * 测试运行。
 */
function smokeTestEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** 测试运行器的总结行：spec reporter 是 `ℹ pass 6`，tap reporter 是 `# pass 6`。 */
const PASS_SUMMARY_PATTERN = /(?:ℹ|#) pass (\d+)/;

function runSmokeTest(packageDir) {
  const result = spawnSync(process.execPath, ['--test', 'tests/smoke.test.mjs'], {
    cwd: packageDir,
    encoding: 'utf8',
    timeout: 120000,
    env: smokeTestEnv(),
    windowsHide: true
  });
  const stdout = result.stdout ?? '';
  const summary = PASS_SUMMARY_PATTERN.exec(stdout);
  const passed = summary ? Number(summary[1]) : 0;
  // 光看 exit code 不够：被跳过的运行也返回 0，但没有任何 `pass N` 总结。
  const ok = result.status === 0 && passed > 0;
  return {
    ran: true,
    ok,
    passed,
    detail: ok ? '' : tailOf(`status=${result.status} ${stdout} ${result.stderr ?? ''}`)
  };
}

function createGameInternal(options) {
  const settings = normalizeOptions(options);
  const {
    targetDir, template, templateRoot, repoRoot, mode, force, dryRun, verify
  } = settings;

  assertTargetUsable(targetDir, force);

  const loaded = loadTemplate(templateRoot, template);
  const { descriptor } = loaded;
  const profile = settings.profile ?? descriptor.defaultProfile;
  if (!descriptor.supportedProfiles.includes(profile)) {
    fail('create_game_profile_unsupported', `${profile}@${template}`);
  }

  const packageId = settings.id === null ? derivePackageId(targetDir) : settings.id;
  if (!PACKAGE_ID_PATTERN.test(packageId)) fail('create_game_id_invalid', String(packageId));
  const displayName = settings.name ?? packageId;
  const conformance = descriptor.conformance;

  const { files, manifest } = planPackageFiles({
    templateRoot,
    template,
    profile,
    id: packageId,
    name: displayName,
    mode,
    conformance,
    runtimeRoot: moduleSpecifier(targetDir, repoRoot),
    testsRuntimeRoot: moduleSpecifier(join(targetDir, 'tests'), repoRoot)
  });

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      targetDir,
      template,
      profile,
      mode,
      id: packageId,
      name: displayName,
      files: files.map((file) => file.path),
      manifest
    };
  }

  const written = writePackageFiles(targetDir, files);
  const structural = validateWorldPackage({ packageDir: targetDir, manifest, template: loaded });
  const smoke = structural.length === 0 && verify
    ? runSmokeTest(targetDir)
    : { ran: false, ok: structural.length === 0, detail: '' };
  const errors = [...structural];
  if (smoke.ran && !smoke.ok) errors.push(`smoke_test_failed:${smoke.detail}`);

  if (errors.length > 0) {
    throw Object.assign(new CreateGameError('create_game_validate_failed', errors.join('; ')), {
      errors,
      written,
      verification: { structural, smoke }
    });
  }

  return {
    ok: true,
    dryRun: false,
    targetDir,
    template,
    profile,
    mode,
    id: packageId,
    name: displayName,
    files: written,
    manifest,
    verification: { structural, smoke }
  };
}

/**
 * 生成一个可跑的新游戏骨架。
 *
 * 失败**不抛异常**（除编程错误外）：返回 `{ ok:false, code, detail }`，已写文件
 * 保留（`written` 里有清单），便于作者查看现场。
 *
 * `templateRoot` / `verify` 是程序化接缝（测试用来注入坏模板、跳过子进程冒烟），
 * CLI 不暴露。
 */
export function createGame(options = {}) {
  try {
    return createGameInternal(options);
  } catch (error) {
    if (error instanceof CreateGameError) {
      return {
        ok: false,
        code: error.code,
        detail: error.detail,
        message: error.message,
        targetDir: isNonEmptyString(options?.targetDir) ? resolve(options.targetDir) : null,
        written: error.written ?? [],
        errors: error.errors ?? null,
        verification: error.verification ?? null
      };
    }
    throw error;
  }
}

// --- CLI --------------------------------------------------------------------

export function parseCliArgs(argv = []) {
  const options = {
    targetDir: null,
    template: null,
    profile: null,
    name: null,
    id: null,
    mode: null,
    force: false,
    dryRun: false,
    help: false
  };
  const positional = [];
  const valueFlags = {
    '--template': 'template',
    '--profile': 'profile',
    '--name': 'name',
    '--id': 'id',
    '--mode': 'mode'
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--force') {
      options.force = true;
    } else if (argument === '--dry-run') {
      options.dryRun = true;
    } else if (Object.hasOwn(valueFlags, argument)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        fail('create_game_usage_invalid', `missing_value:${argument}`);
      }
      options[valueFlags[argument]] = value;
      index += 1;
    } else if (argument.startsWith('--')) {
      fail('create_game_usage_invalid', `unknown_argument:${argument}`);
    } else {
      positional.push(argument);
    }
  }

  if (positional.length > 1) fail('create_game_usage_invalid', 'too_many_targets');
  options.targetDir = positional[0] ?? null;
  return options;
}

const USAGE = [
  'usage: node tools/create-game.mjs <target-dir> --template <station|empty> \\',
  '         [--profile <exploration|intimate|hybrid>] [--name <display-name>] \\',
  '         [--id <package-id>] [--mode <normal|sandbox>] [--force] [--dry-run]',
  '',
  '  空目录 → 一条命令 → 可跑的新游戏骨架。生成后自动校验，失败保留现场。'
].join('\n');

export function runCli(argv = [], { stdout = console.log, stderr = console.error } = {}) {
  let options;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    stderr(error.message);
    stderr(USAGE);
    return 1;
  }
  if (options.help) {
    stdout(USAGE);
    return 0;
  }
  if (!options.targetDir) {
    stderr('create_game_usage_invalid:target_missing');
    stderr(USAGE);
    return 1;
  }

  const result = createGame(options);
  if (!result.ok) {
    stderr(result.code === undefined ? 'create_game_failed' : `${result.code}${result.detail ? `:${result.detail}` : ''}`);
    if (result.errors?.length) {
      for (const error of result.errors) stderr(`  - ${error}`);
    }
    if (result.written?.length) {
      stderr(`已写入 ${result.written.length} 个文件（现场保留）：${result.targetDir}`);
    }
    return 1;
  }

  const header = `template=${result.template} profile=${result.profile} mode=${result.mode} id=${result.id}`;
  if (result.dryRun) {
    stdout(`dry-run: ${result.targetDir}`);
    stdout(header);
    stdout(`would create ${result.files.length} files:`);
    for (const path of result.files) stdout(`  ${path}`);
    return 0;
  }

  stdout(`created: ${result.targetDir}`);
  stdout(`${header} files=${result.files.length}`);
  stdout('verified: world package / profile / context index / smoke test');
  stdout('next:');
  stdout('  1) 改内容：world/*.json、npcs/npcs.json、rules/rules.json、lore/lore.json、index/index.json');
  stdout(`  2) 跑演示：cd ${result.targetDir} && node demo.mjs`);
  stdout(`  3) 跑骨架测试：cd ${result.targetDir} && node --test tests/smoke.test.mjs`);
  stdout('  4) 存读档：见生成包 README「存档与读档」一节（saveSeedState → prepareReferenceSaveImport → applyPreparedSave）');
  return 0;
}

const invokedDirectly = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url
  : false;

if (invokedDirectly) {
  process.exitCode = runCli(process.argv.slice(2));
}
