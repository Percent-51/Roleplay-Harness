import { createHelperMessageOwnerCandidate } from './unified-helper-message-owner.candidate.mjs';
import { createHelperCharacterConfirmationRegistry } from './helper-character-confirmation.mjs';
import { prepareHelperWorldbookDocument } from './helper-worldbook-document.mjs';

// Called by the compiled Helper's real initializer, not an HTTP response patch.
export function createCompiledHelperIntegration({ window, document, getContext, rowIdentity, runtime, rawWorldbooks }) {
  const options = runtime.getStHelperIntegrationOptions();
  if (!options?.enabled) return null;
  const owners = createHelperMessageOwnerCandidate({ window, document, getContext,
    readRuntimeBinding: runtime.getStHelperMessageBinding, subscribeRuntimeBinding: runtime.subscribeStHelperMessageBinding,
    ensureMessageIdentity: (message, uuid) => rowIdentity.ensure(message, uuid), uuid: () => window.crypto.randomUUID(), rawWorldbooks });
  runtime.registerStHelperMessageWrites(() => owners.settleWrites(), () => owners.pauseWrites());
  const confirmations = options.characterConfirmation ? createHelperCharacterConfirmationRegistry({ window, document, getContext,
    readRuntimeBinding: runtime.getStHelperMessageBinding, subscribeRuntimeBinding: runtime.subscribeStHelperMessageBinding,
    approvedWorkIds: options.approvedWorkIds }) : null;
  const admitted = () => options.approvedWorkIds.includes(getContext().characters?.[getContext().characterId]?.avatar);
  window.addEventListener('pagehide', () => { owners.retireAll(); confirmations?.close(); runtime.retireStHelperMessageBinding(); });
  return Object.freeze({
    mount(id) {
      if (!admitted()) return null;
      const match = /^([0-9]+)--/.exec(id);
      if (!match) throw new Error('Original Helper component message id changed');
      return owners.mount({ messageIndex: Number(match[1]), iframeId: 'TH-message--' + id });
    },
    prepareDocument(html, owner) {
      return prepareHelperWorldbookDocument(html, window.DOMParser).replace('<head>', '<head><meta name="world-runtime-helper-document" content="' + owner.createDocument() + '">');
    },
    bindWorldbooks(child, id) { return owners.bindWorldbooks(child, id); },
    openCharacterModal(factory, avatar, modalOptions) {
      return confirmations ? confirmations.open(factory, avatar, modalOptions) : factory(modalOptions);
    },
    resolveScript(source) {
      if (!options.mvu || !admitted() || !options.mvuSourceUrl) return source;
      return source.replaceAll(options.mvuSourceUrl,
        '/__managed/unified-execution/vendor/mvu/bundle.js');
    },
  });
}
