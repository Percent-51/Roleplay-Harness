import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { resolvePluginDirectory, readPluginPackage, pluginNamespaces } from './manifest.mjs';
import { createPluginRuntime, pluginJson } from './runtime.mjs';

const consoleLog = row => console[row.level === 'warn' ? 'warn' : row.level === 'error' ? 'error' : 'info'](
  `[plugin ${row.id ?? row.directory}] ${row.code ?? row.level}: ${row.message}`);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const processesMessages = pkg => pkg.manifest.capabilities.includes('message.postprocess');

export function createPluginLoader({ dataRoot, directory, enabled = process.env.RPH_PLUGINS === 'on', managed = false,
  isEnabled = async () => true, isGranted = async () => true, logger = consoleLog, timeLimitMs = 200, memoryLimit = 32 * 1024 * 1024 } = {}) {
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(timeLimitMs) || timeLimitMs <= 0
    || !Number.isSafeInteger(memoryLimit) || memoryLimit < 1024 * 1024) throw new TypeError('插件开关或执行限额无效');
  const root = enabled || directory !== undefined || dataRoot !== undefined ? resolvePluginDirectory({ directory, dataRoot }) : undefined, active = new Map();
  let closed = false;
  const report = (cause, { id, directory: path = root, stage }) => {
    const error = { id, directory: path, stage, code: cause.code ?? 'PLUGIN_LOAD_ERROR', message: cause.message ?? String(cause) };
    logger({ ...error, level: 'error' });
    return error;
  };
  const clear = () => { for (const { runtime } of active.values()) runtime.close(); active.clear(); };
  const assertOpen = () => { if (closed) throw Object.assign(new Error('插件宿主已关闭'), { code: 'PLUGIN_HOST_CLOSED' }); };
  const disable = id => {
    const row = active.get(id);
    if (!row) return false;
    row.runtime.close(); active.delete(id); return true;
  };
  const project = async (capability, context, field) => {
    assertOpen();
    const results = [], errors = [];
    for (const [id, { pkg, runtime }] of active) {
      if (!pkg.manifest.capabilities.includes(capability)) continue;
      try { results.push({ id, [field]: await runtime.invoke(capability, context) }); }
      catch (cause) { disable(id); errors.push(report(cause, { id, directory: pkg.directory, stage: capability })); }
    }
    return { results, errors };
  };
  return Object.freeze({
    async load({ only } = {}) {
      assertOpen();
      if (managed && only) disable(only);
      else clear();
      const result = { enabled, loaded: [], disabled: [], errors: [] };
      if (!enabled) return result;
      let entries;
      try { entries = await readdir(root, { withFileTypes: true }); }
      catch (cause) { result.errors.push(report(cause, { stage: 'scan' })); return result; }
      const packages = [], ids = new Set();
      for (const entry of entries.filter(row => row.isDirectory() && row.name !== 'disabled').sort((a, b) => a.name.localeCompare(b.name))) {
        if (managed && only && entry.name !== only) continue;
        const path = join(root, entry.name);
        let id, stage = 'validate';
        try {
          // Managed installations are keyed by directory. Never let a second folder claim a grant by manifest ID.
          if (managed && !await isEnabled(entry.name)) continue;
          const pkg = await readPluginPackage(path);
          if (managed && pkg.manifest.id !== entry.name) throw Object.assign(new Error('插件 ID 与安装目录不匹配'), {code:'PLUGIN_MARKET_ID'});
          id = pkg.manifest.id;
          if (ids.has(id)) throw Object.assign(new Error(`重复插件 id: ${id}`), { code: 'PLUGIN_DUPLICATE_ID' });
          ids.add(id);
          stage = 'enable';
          if (!await isEnabled(id, pkg.manifest, pkg.entrySha256)) { result.disabled.push(pkg.manifest); continue; }
          for (const permission of pkg.manifest.permissions) {
            const namespaces = permission.startsWith('variables.') ? pluginNamespaces(pkg.manifest) : [undefined];
            for (const namespace of namespaces) if (!await isGranted(id, permission, namespace))
              throw Object.assign(new Error(`权限未授权：${permission}${namespace ? ':' + namespace : ''}`), { code: 'PLUGIN_PERMISSION_DENIED' });
          }
          packages.push(pkg);
        } catch (cause) { result.errors.push(report(cause, { id, directory: path, stage })); }
      }
      for (const pkg of packages.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id))) {
        try {
          const runtime = await createPluginRuntime(pkg, { timeLimitMs, memoryLimit, logger });
          active.set(pkg.manifest.id, { pkg, runtime, fragments: new Map() });
          result.loaded.push(pkg.manifest);
        } catch (cause) { result.errors.push(report(cause, { id: pkg.manifest.id, directory: pkg.directory, stage: 'load' })); }
      }
      if (managed && only) {
        const sorted = [...active].sort(([a],[b]) => a.localeCompare(b));
        active.clear();
        for (const [id,row] of sorted) active.set(id,row);
      }
      return result;
    },
    disable,
    isActive: id => active.has(id),
    hasMessagePostprocessor() {
      assertOpen();
      for (const { pkg } of active.values()) if (processesMessages(pkg)) return true;
      return false;
    },
    selectAudio(context) { return project('audio.select', context, 'selection'); },
    projectTranslation(context) { return project('translation.project', context, 'projection'); },
    async composeImagePrompt(input, pluginId) {
      assertOpen();
      if (!object(input) || typeof input.text !== 'string'
        || ['style', 'worldHint'].some(key => input[key] !== undefined && typeof input[key] !== 'string')
        || input.characters !== undefined && (typeof input.characters !== 'string' && !Array.isArray(input.characters)
          || Array.isArray(input.characters) && input.characters.some(value => typeof value !== 'string'))
        || typeof pluginId !== 'string' || !pluginId) throw new TypeError('生图提示词输入须含正文 text，并选择插件 ID');
      const fallback = () => ({ prompt: input.text, negativePrompt: '', style: input.style ?? '',
        notes: '提示词插件未生效，已直接使用本回合正文。' });
      const row = active.get(pluginId);
      if (!row?.pkg.manifest.capabilities.includes('image.prompt')) {
        const cause = Object.assign(new Error(`生图提示词插件未加载或未获授权：${pluginId}`), { code: 'PLUGIN_NOT_LOADED' });
        return { ...fallback(), results: [], errors: [report(cause, { id: pluginId, stage: 'image.prompt' })] };
      }
      try {
        const result = await row.runtime.invoke('image.prompt', { text: input.text,
          ...(input.style !== undefined ? { style: input.style } : {}),
          characters: input.characters === undefined ? [] : typeof input.characters === 'string' ? [input.characters] : input.characters,
          ...(input.worldHint !== undefined ? { worldHint: input.worldHint } : {}) });
        if (!object(result) || typeof result.prompt !== 'string'
          || ['negativePrompt', 'style', 'notes'].some(key => result[key] !== undefined && typeof result[key] !== 'string'))
          throw Object.assign(new Error('生图提示词插件结果须含字符串 prompt，可选 negativePrompt/style/notes 也须为字符串'),
            { code: 'PLUGIN_RESULT_INVALID' });
        return { prompt: result.prompt, negativePrompt: result.negativePrompt ?? '',
          style: result.style ?? input.style ?? '', notes: result.notes ?? '', results: [{ id: pluginId }], errors: [] };
      } catch (cause) {
        disable(pluginId);
        const error = report(cause, { id: pluginId, directory: row.pkg.directory, stage: 'image.prompt' });
        return { ...fallback(), results: [], errors: [error] };
      }
    },
    close() { clear(); closed = true; },
    async postprocessMessage(message) {
      assertOpen();
      if (!object(message) || typeof message.text !== 'string') throw new TypeError('消息须是含字符串 text 的 JSON 对象');
      let current = JSON.parse(pluginJson(message));
      const results = [], errors = [];
      for (const [id, { pkg, runtime }] of active) {
        if (!processesMessages(pkg)) continue;
        try { current = await runtime.invoke('message.postprocess', current); results.push({ id }); }
        catch (cause) { disable(id); errors.push(report(cause, { id, directory: pkg.directory, stage: 'message.postprocess' })); }
      }
      return { message: current, results, errors };
    },
    async provideVariables(context = {}, owners) {
      assertOpen();
      if (!object(context)) throw new TypeError('变量上下文须是 JSON 对象');
      const input = JSON.parse(pluginJson(context)), providers = {}, errors = [];
      for (const [id, { pkg, runtime }] of active) {
        if (!pkg.manifest.capabilities.includes('variables.provide')) continue;
        try {
          const namespaces = pluginNamespaces(pkg.manifest);
          const values = Object.fromEntries(namespaces.map(namespace => [namespace, Object.hasOwn(input, namespace) ? input[namespace] : {}]));
          const provided = {};
          for (const namespace of namespaces) provided[namespace] = await runtime.invoke('variables.provide', { namespace,
            values: pkg.manifest.permissions.includes('variables.read') ? values : {} });
          Object.assign(providers, provided);
          for (const namespace of namespaces) owners?.set(namespace, id);
        }
        catch (cause) { disable(id); errors.push(report(cause, { id, directory: pkg.directory, stage: 'variables.provide' })); }
      }
      return { providers, errors };
    },
    async beforeGeneration(context = {}) {
      assertOpen();
      const fragments = [], errors = [];
      for (const [id, row] of active) {
        const { pkg, runtime } = row;
        if (!pkg.manifest.capabilities.includes('generation.before')) continue;
        try {
          const namespaces = pluginNamespaces(pkg.manifest);
          const variables = pkg.manifest.permissions.includes('variables.read')
            ? Object.fromEntries(namespaces.map(namespace => [namespace, context.variables?.[namespace] ?? {}])) : {};
          const scope = context.scope ?? {}, scopeKey = JSON.stringify(scope);
          const result = await runtime.invoke('generation.before', { fragments: row.fragments.get(scopeKey) ?? [], scope, variables });
          if (!Array.isArray(result.fragments) || result.fragments.some(row => !object(row) || typeof row.id !== 'string'
            || !/^[a-z0-9][a-z0-9._-]*$/.test(row.id) || typeof row.text !== 'string'
            || !['system', 'assistant', 'user'].includes(row.role)) || new Set(result.fragments.map(row => row.id)).size !== result.fragments.length)
            throw Object.assign(new Error('生成片段须含 id、role、text'), { code: 'PLUGIN_RESULT_INVALID' });
          const own = result.fragments.map(row => ({ id: row.id, pluginId: id, role: row.role,
            content: `[plugin:${id}/fragment:${row.id}]\n${row.text}` }));
          const size = rows => rows.reduce((sum, row) => sum + row.content.length, 0);
          if (size(own) > 4096 || size([...fragments, ...own]) > 8192)
            throw Object.assign(new Error('插件提示片段超过字符限额'), { code: 'PLUGIN_PROMPT_LIMIT' });
          fragments.push(...own);
          row.fragments.set(scopeKey, result.fragments.map(({ id, role, text }) => ({ id, role, text })));
        } catch (cause) {
          if (cause.code !== 'PLUGIN_PROMPT_LIMIT') disable(id);
          errors.push(report(cause, { id, directory: pkg.directory, stage: 'generation.before' }));
        }
      }
      return { fragments, errors };
    },
    async emitEvent(name, event) {
      assertOpen();
      const capability = { 'message.arrived': 'event.message', 'settlement.after': 'event.settlement', 'save.after': 'event.save' }[name];
      if (!capability) throw new TypeError('未知插件事件');
      const results = [], errors = [];
      for (const [id, { pkg, runtime }] of active) {
        if (!pkg.manifest.capabilities.includes(capability)) continue;
        try { await runtime.invoke(capability, event); results.push({ id }); }
        catch (cause) { disable(id); errors.push(report(cause, { id, directory: pkg.directory, stage: name })); }
      }
      return { results, errors };
    },
  });
}
