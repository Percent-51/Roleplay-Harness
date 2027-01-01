import { consumeUiTemplateUpdates } from './st-compat/legacy-workshop-card/ui-template-updates.mjs';

/** Display only the ranges already claimed by the card's existing template protocol. */
export function projectCardTemplateOutput(text, protocol, { streaming = false } = {}) {
  if (!protocol?.templates?.length) return { text, diagnostics: [], deferred: '' };
  let consumed;
  try {
    consumed = consumeUiTemplateUpdates(protocol.templates, text, protocol.state,
      { streaming, namespaced: protocol.namespaced === true, lineFences: true });
  }
  catch (cause) {
    return { text, deferred: '', diagnostics: [{ code: cause.code, message: cause.message, rawBlock: cause.rawBlock }] };
  }
  let cursor = 0, visible = '';
  for (const block of consumed.blocks) { visible += text.slice(cursor, block.start); cursor = block.end; }
  const end = text.length - consumed.deferred.length;
  visible += text.slice(cursor, end);
  return { text: visible, diagnostics: [], deferred: consumed.deferred };
}
