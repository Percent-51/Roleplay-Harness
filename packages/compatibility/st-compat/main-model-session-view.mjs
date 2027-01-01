import { collectOriginalCardUi } from '../../agent-tavern-runtime/original-card-ui.mjs';
import { readLegacyTemplateExtension } from '../legacy-template-namespace.mjs';

// Cache only the original declaration. A grant or a projected value can
// change between two reads of the same frozen compilation.
const views = new WeakMap();

export function mainModelSessionView(compiled) {
  const updates = compiled.sessionUpdates;
  const rule = updates?.objectRule;
  // Only mainModelObjectUpdates can issue this combination, after checking
  // the unique original slot, both author declarations and the initial state.
  if (rule?.single !== 'template' || rule.source !== 'book' || compiled.family !== 'st-card' ||
      !compiled.cardUi.iframe || !compiled.authorScripts?.enabled || compiled.sessionTemplate ||
      compiled.authorState || compiled.surfaces.length || compiled.stageApps.length) return;
  if (views.has(compiled)) return views.get(compiled);
  const source = compiled.original.data ?? compiled.original.character ?? compiled.original;
  const rows = readLegacyTemplateExtension(source.extensions);
  const [declaration] = collectOriginalCardUi({ uiTemplates: rows });
  if (declaration.id !== updates.id || declaration.id === 'original-opening' ||
      typeof declaration.title !== 'string' || !Number.isFinite(declaration.order) ||
      ![declaration.html, declaration.css, declaration.script].every(value => typeof value === 'string' && !value.includes('<%')) ||
      /\bwindow\s*\.\s*variableState\b/.test(declaration.html)) return;
  const view = Object.freeze({ ...declaration, displaySource: 'main-model-snapshot/v1' });
  views.set(compiled, view);
  return view;
}
