import { renderLegacyWorkshopPanels } from './legacy-workshop-card/index.mjs';
import { stMacros } from '../st-shell-semantics.mjs';
import { renderAuthorStateTemplate } from './author-state-map.mjs';

/** Browser-only renderer: compiler/codec dependencies never enter the card page. */
export function renderDeclarativeShellPanels(compiled, state) {
  const rendered = renderLegacyWorkshopPanels(compiled.legacy, state), surfaces = [...rendered.surfaces], trace = [...rendered.trace];
  if (compiled.cardUi.iframe) for (const template of compiled.legacy.templates) {
    if (!template.scripted || template.panelBindings) continue;
    const values = state[template.id], source = compiled.authorTemplates.find(row => row.id === template.id).html;
    let html;
    try { html = renderAuthorStateTemplate(source, values); }
    catch (error) {
      if (error.code !== 'ST_AUTHOR_STATE_BINDING') throw error;
      throw Object.assign(new Error('作者模板引用未声明变量'), { code: 'LEGACY_WORKSHOP_BINDING', field: error.field, cause: error });
    }
    const id = `legacy-workshop-${template.id}`;
    surfaces.push({ id, kind: 'inline_card', title: template.title, html, css: template.css, actions: [], cardIframe: true });
    trace.push({ surfaceId: id, templateId: template.id, source: 'author-rule', sourcePaths: template.sourcePaths,
      placement: template.placement, order: template.order, mode: 'original-author-bridge', fields: template.fields.map(row => row.field) });
  }
  return { ...rendered, surfaces, trace };
}

/** Passive original markup: source scripts still require the existing explicit full iframe grant. */
export function renderOriginalStatePanels(compiled, state, macros = { user: '你', char: compiled.card.data.name }) {
  renderLegacyWorkshopPanels(compiled.legacy, state); // Existing author-state validation.
  return compiled.legacy.templates.filter(row => row.scripted && !row.panelBindings).map(template => {
    const id = `legacy-original-${template.id}`;
    const values = state[template.id], source = compiled.authorTemplates.find(row => row.id === template.id)?.html;
    if (typeof source !== 'string') return { id, title: template.title, error: { code: 'LEGACY_WORKSHOP_BINDING', message: '原作者模板缺失，需回原环境' } };
    let html;
    try { html = renderAuthorStateTemplate(stMacros(source, macros, { html: true }), values); }
    catch (error) {
      if (error.code !== 'ST_AUTHOR_STATE_BINDING') throw error;
      return { id, title: template.title, error: { code: 'LEGACY_WORKSHOP_BINDING', message: '作者模板引用未接入变量，需回原环境', field: error.field } };
    }
    return { id, title: template.title, html: `<style>${template.css}</style>${html}` };
  });
}
