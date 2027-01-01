import { escapeDisplayHtml, sanitizeDisplayHtml, safeDisplayCss } from '../../play-display-regex.mjs';
import { assertLegacyWorkshopJson, compileLegacyWorkshopVariables, legacyWorkshopError, validateLegacyWorkshopValue } from './variables.mjs';
import { discoverLegacyWorkshopProtocols } from './updates.mjs';
import { uiTemplateUpdateDialect } from './ui-template-updates.mjs';
export { parseLegacyWorkshopUpdate } from './updates.mjs';
export { rollLegacyWorkshopDice, evaluateLegacyWorkshopDice } from './dice.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const textValue = value => value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');

/** Compile original card declarations; caller keeps original bytes and chooses any adaptation. */
export function compileLegacyWorkshopCard(card, { panelBindings = {} } = {}) {
  assertLegacyWorkshopJson(card);
  const data = card.data ?? card.character ?? card;
  if (!object(data)) throw legacyWorkshopError('LEGACY_WORKSHOP_CARD', '卡片须包含数据对象');
  const sources = [];
  for (const name of ['uiTemplates', 'ui_templates']) if (Array.isArray(data[name])) sources.push({ path: name, rows: data[name] });
  for (const [name, value] of Object.entries(data.extensions ?? {})) {
    if (/(?:^|_)ui_templates$/.test(name) && Array.isArray(value)) sources.push({ path: `extensions.${name}`, rows: value });
  }
  const templates = [], byId = new Map(), adaptationItems = [];
  for (const source of sources) for (const [index, row] of source.rows.entries()) {
    if (row.enabled === false || row.disabled) continue;
    const id = row.id ?? `legacy-workshop-template-${templates.length}`;
    const path = `${source.path}[${index}]`;
    const signature = JSON.stringify(row);
    if (byId.has(id)) {
      if (byId.get(id) !== signature) throw legacyWorkshopError('LEGACY_WORKSHOP_TEMPLATE_CONFLICT', '同ID模板镜像声明不一致', { templateId: id });
      templates.find(item => item.id === id).sourcePaths.push(path); continue;
    }
    byId.set(id, signature);
    const variables = compileLegacyWorkshopVariables(row, templates.length);
    const html = row.htmlTemplate ?? row.html ?? '';
    const css = row.css ?? '';
    const order = row.order ?? 100;
    if (typeof html !== 'string' || typeof css !== 'string' || !Number.isFinite(order)) throw legacyWorkshopError('LEGACY_WORKSHOP_TEMPLATE', '模板文本或顺序无效', { templateId: id });
    if (row.updateMode !== undefined && row.updateMode !== 'merge' && row.updateMode !== 'auto') throw legacyWorkshopError('LEGACY_WORKSHOP_UPDATE_MODE', '当前模板更新模式需要额外执行器', { templateId: id, mode: row.updateMode });
    const bindings = panelBindings[id];
    if (bindings && (!Array.isArray(bindings) || bindings.some(binding => !variables.fields.some(field => field.field === binding.field) || typeof binding.label !== 'string')))
      throw legacyWorkshopError('LEGACY_WORKSHOP_BINDING', '显式面板绑定须引用作者变量', { templateId: id });
    const scripted = /<script\b|<iframe\b|\bon\w+\s*=|<svg\b|<link\b|https?:\/\//i.test(html);
    if (scripted) adaptationItems.push({ kind: 'author-script-panel', templateId: id, source: 'author-rule', sourcePath: path,
      reason: '原模板依赖脚本、SVG或外部资源；未执行，显式只读绑定另行生成', status: bindings ? 'declarative-projection' : 'needs-adaptation' });
    templates.push({ id, title: row.name ?? id, source: 'author-rule', sourcePaths: [path], order,
      placement: row.placement ?? 'bottom', updateMode: row.updateMode ?? 'merge', updateDialect: uiTemplateUpdateDialect(row), html: scripted ? '' : html, css,
      originalHtmlPresent: !!html, scripted, panelBindings: bindings ? structuredClone(bindings) : null, ...variables });
  }
  templates.sort((a, b) => a.order - b.order);
  const dice = (data.dice ?? data.extensions?.dice ?? []).map((row, index) => {
    if (!object(row) || typeof row.id !== 'string' || typeof row.notation !== 'string') throw legacyWorkshopError('LEGACY_WORKSHOP_DICE', '骰子声明须有id和notation');
    return { id: row.id, notation: row.notation, source: 'author-rule', sourcePath: `dice[${index}]` };
  });
  return { contract: 'legacy-workshop-card/v1', source: 'author-rule', templates,
    initialState: Object.fromEntries(templates.map(row => [row.id, structuredClone(row.initial)])),
    gauges: templates.flatMap(row => row.gauges.map(item => ({ ...item, templateId: row.id }))),
    flags: templates.flatMap(row => row.flags.map(item => ({ ...item, templateId: row.id }))),
    variables: templates.flatMap(row => row.variables.map(item => ({ ...item, templateId: row.id }))),
    protocols: discoverLegacyWorkshopProtocols(data), dice, adaptationItems };
}

function checkedTemplateState(template, state) {
  const values = state[template.id];
  if (!object(values)) throw legacyWorkshopError('LEGACY_WORKSHOP_STATE', '状态缺少模板变量', { templateId: template.id });
  for (const field of template.fields) validateLegacyWorkshopValue(field, values[field.field]);
  return values;
}

/** Generate passive surfaces from committed state. No author scripts or actions are returned. */
export function renderLegacyWorkshopPanels(compiled, state = compiled.initialState) {
  assertLegacyWorkshopJson(state);
  const surfaces = [], trace = [], adaptationItems = structuredClone(compiled.adaptationItems);
  for (const template of compiled.templates) {
    const values = checkedTemplateState(template, state);
    if (!template.originalHtmlPresent && !template.panelBindings) continue;
    let html = template.html, css = template.css;
    if (template.panelBindings) {
      html = `<section class="legacy-workshop-panel"><dl>${template.panelBindings.map(binding =>
        `<div><dt>${escapeDisplayHtml(binding.label)}</dt><dd data-card-state="${escapeDisplayHtml(binding.field)}">${escapeDisplayHtml(textValue(values[binding.field]))}</dd></div>`).join('')}</dl></section>`;
      css = '.legacy-workshop-panel{font:16px/1.6 system-ui;color:#2c2c2a;background:#f7f0e2;padding:16px}.legacy-workshop-panel dl{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}.legacy-workshop-panel dt{color:#6b6354}.legacy-workshop-panel dd{margin:0;overflow-wrap:anywhere;font-weight:600}';
    } else if (template.scripted) continue;
    else html = html.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, field) => {
      if (!Object.hasOwn(values, field)) throw legacyWorkshopError('LEGACY_WORKSHOP_BINDING', '模板引用未声明变量', { templateId: template.id, field });
      return escapeDisplayHtml(textValue(values[field]));
    });
    const safe = sanitizeDisplayHtml(html);
    if (safe.removed.length) {
      adaptationItems.push({ templateId: template.id, kind: 'unsafe-static-template', source: 'author-rule', removed: safe.removed, status: 'needs-adaptation' }); continue;
    }
    css = [safe.css, safeDisplayCss(css)].filter(Boolean).join('\n');
    const surface = { id: `legacy-workshop-${template.id}`, kind: 'inline_card', title: template.title, html: safe.html, css, actions: [] };
    surfaces.push(surface);
    trace.push({ surfaceId: surface.id, templateId: template.id, source: 'author-rule', sourcePaths: template.sourcePaths,
      placement: template.placement, order: template.order,
      mode: template.panelBindings ? 'explicit-declarative-projection' : 'original-static-template',
      fields: (template.panelBindings ?? template.fields).map(row => row.field) });
  }
  return { surfaces, trace, adaptationItems, source: 'author-rule', requiresIsolation: true };
}

/** Register ready declarations with the existing sandbox registry; owner controls mount/unmount. */
export function registerLegacyWorkshopPanels(compiled, state, registry) {
  if (typeof registry?.register !== 'function') throw legacyWorkshopError('LEGACY_WORKSHOP_SURFACE', '须提供既有隔离表面注册器');
  const result = renderLegacyWorkshopPanels(compiled, state);
  for (const surface of result.surfaces) registry.register(surface);
  return result;
}
