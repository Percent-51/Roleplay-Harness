// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/skill/{skill,skill-filesystem,tool-skill}
// to a dependency-free host registry: directory scanning, a small YAML-like
// frontmatter reader, a model-facing catalog and on-demand loading. Cordis
// services, watchers and the scoped provider rank system are intentionally not
// reproduced; duplicate names resolve by first provider, built-ins first.
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { isPathUnder } from './vendor/containment.mjs';

// A skill name is one path segment. Chinese and other non-ASCII names such as
// `/制卡` are valid; separators, NUL, whitespace and the `.`/`..` segments are not.
const SKILL_NAME = /^(?!\.{1,2}$)[^/\\\u0000\s]+$/u;
const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Whether a string is a legal public skill name (one safe path segment). */
export function isSkillName(name) {
  return typeof name === 'string' && SKILL_NAME.test(name);
}

function scalar(raw) {
  const value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).replaceAll("''", "'");
  return value;
}

function booleanField(raw, key) {
  const value = scalar(raw).toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(value)) return true;
  if (['false', 'no', 'off', '0'].includes(value)) return false;
  fail('SKILL_FRONTMATTER_INVALID', `frontmatter 字段 ${key} 须为布尔值`);
}

function listField(value) {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  const text = value.trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    return text.slice(1, -1).split(',').map(item => scalar(item)).filter(Boolean);
  }
  return [scalar(text)].filter(Boolean);
}

/**
 * Parse the small frontmatter subset a SKILL.md needs. Only top-level
 * `key: value` lines and `tags:` dash lists are interpreted; other keys are
 * kept as raw strings so a richer frontmatter does not break discovery.
 */
export function parseSkillFrontmatter(source) {
  if (typeof source !== 'string') fail('SKILL_FRONTMATTER_INVALID', 'SKILL.md 内容须为字符串');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(source);
  if (!match) fail('SKILL_FRONTMATTER_INVALID', 'SKILL.md 缺少 YAML frontmatter');
  const data = {};
  const lines = match[1].split(/\r?\n/u);
  let listKey;
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const listItem = /^\s*-\s+(.*)$/u.exec(line);
    if (listItem && listKey) {
      data[listKey].push(scalar(listItem[1]));
      continue;
    }
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/u.exec(line);
    if (!pair) continue;
    const key = pair[1], raw = pair[2] ?? '';
    if (!raw.trim()) { data[key] = []; listKey = key; continue; }
    listKey = undefined;
    data[key] = raw;
  }
  return { data, body: match[2] };
}

function skillFromParts({ data, body, path, source }) {
  const name = typeof data.name === 'string' ? scalar(data.name).trim() : '';
  const description = typeof data.description === 'string' ? scalar(data.description).trim() : '';
  if (!isSkillName(name)) fail('SKILL_FRONTMATTER_INVALID', `技能名 ${name || '(空)'} 不是单个安全路径段`);
  if (!description) fail('SKILL_FRONTMATTER_INVALID', `技能 ${name} 缺少 description`);
  const disableModelInvocation = data.disableModelInvocation !== undefined
    ? booleanField(data.disableModelInvocation, 'disableModelInvocation')
    : data['disable-model-invocation'] !== undefined
      ? booleanField(data['disable-model-invocation'], 'disable-model-invocation')
      : false;
  return Object.freeze({ name, description, disableModelInvocation, tags: listField(data.tags), content: body.trim(), path, source });
}

function builtInSkill(skill) {
  if (!object(skill)) fail('SKILL_INPUT_INVALID', 'builtInSkills 每项须为对象');
  const name = typeof skill.name === 'string' ? skill.name.trim() : '';
  const description = typeof skill.description === 'string' ? skill.description.trim() : '';
  if (!isSkillName(name) || !description) fail('SKILL_INPUT_INVALID', '内置技能需要合法 name 和非空 description');
  const content = typeof skill.content === 'string' ? skill.content.trim() : '';
  if (!content) fail('SKILL_INPUT_INVALID', `内置技能 ${name} 缺少 content`);
  return Object.freeze({
    name, description, content,
    disableModelInvocation: skill.disableModelInvocation === true,
    tags: Array.isArray(skill.tags) ? skill.tags.map(String) : [],
    path: null, source: 'builtin',
  });
}

async function readDirectorySkill(directory, entryName) {
  const file = join(directory, entryName, 'SKILL.md');
  let info;
  try { info = await stat(file); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return undefined; throw error; }
  if (!info.isFile()) return undefined;
  const canonical = await realpath(file);
  if (!await isPathUnder(canonical, directory)) fail('SKILL_PATH_DENIED', 'SKILL.md 位于注册目录之外');
  const source = await readFile(canonical, 'utf8');
  return skillFromParts({ ...parseSkillFrontmatter(source), path: canonical, source: 'filesystem' });
}

/**
 * Build a skill registry from built-ins and one or more `<name>/SKILL.md`
 * directories. First definition wins: built-ins, then directories in order.
 * The function is async because discovery reads the filesystem.
 */
export async function createSkillRegistry({ directories = [], builtInSkills = [] } = {}) {
  if (!Array.isArray(directories) || directories.some(directory => typeof directory !== 'string' || !isAbsolute(directory)))
    throw new TypeError('directories 须为绝对路径数组');
  if (!Array.isArray(builtInSkills)) throw new TypeError('builtInSkills 须为数组');

  const skills = new Map();
  for (const input of builtInSkills) {
    const skill = builtInSkill(input);
    if (!skills.has(skill.name)) skills.set(skill.name, skill);
  }
  for (const directory of directories) {
    const absolute = resolve(directory);
    let entries;
    try { entries = await readdir(absolute, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const entry of entries.filter(row => row.isDirectory()).sort((left, right) => left.name.localeCompare(right.name))) {
      if (skills.has(entry.name)) continue;
      const skill = await readDirectorySkill(absolute, entry.name);
      if (skill && !skills.has(skill.name)) skills.set(skill.name, skill);
    }
  }

  const listSkills = () => [...skills.values()].map(({ name, description, disableModelInvocation, tags, source }) => ({
    name, description, disableModelInvocation, tags, source,
  }));
  const load = name => {
    if (!isSkillName(name)) fail('SKILL_INPUT_INVALID', '技能名须为单个安全路径段（不能含斜杠、反斜杠、NUL 或空白）');
    const skill = skills.get(name);
    if (!skill) fail('SKILL_NOT_FOUND', `没有名为 ${name} 的技能；请先查看可用技能目录`);
    return skill;
  };
  const renderCatalogPrompt = () => {
    // Catalog lines live inside a pseudo-XML frame: escape the description so a
    // frontmatter string containing `</available_skills>` cannot close it.
    const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const visible = [...skills.values()].filter(skill => !skill.disableModelInvocation);
    return ['<available_skills>',
      ...visible.map(skill => `- \`${escape(skill.name)}\`: ${escape(skill.description.replaceAll(/\s+/gu, ' ').trim())}`),
      '</available_skills>'].join('\n');
  };
  const resolveSlashCommand = input => {
    if (typeof input !== 'string') return null;
    const match = /^\s*\/([^/\\\u0000\s]+)(?:\s+([\s\S]*))?$/u.exec(input);
    if (!match) return null;
    const skill = load(match[1]);
    return { name: skill.name, args: match[2] ?? '', content: skill.content, path: skill.path, description: skill.description, tags: skill.tags };
  };
  const loadSkillTool = Object.assign(async input => {
    if (!object(input) || typeof input.name !== 'string') fail('SKILL_INPUT_INVALID', 'load_skill 需要 name');
    const skill = load(input.name.trim());
    return { name: skill.name, description: skill.description, content: skill.content, path: skill.path, tags: skill.tags, disableModelInvocation: skill.disableModelInvocation };
  }, {
    description: '按名称加载一个技能的完整 SKILL.md 正文。先查可用技能目录；任务匹配时再加载，不要凭目录摘要猜测步骤。',
    parameters: { type: 'object', additionalProperties: false, required: ['name'], properties: {
      name: { type: 'string', description: '技能目录中的精确名称' } } },
  });

  return Object.freeze({
    listSkills,
    renderCatalogPrompt,
    resolveSlashCommand,
    get: name => skills.get(name) ?? null,
    load_skill: loadSkillTool,
    tools: Object.freeze({ load_skill: loadSkillTool }),
    directories: Object.freeze(directories.map(directory => resolve(directory))),
  });
}
