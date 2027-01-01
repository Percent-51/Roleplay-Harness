import { React, ReactDOM, MarkdownText } from './markdown/official-markdown-runtime.mjs';
import { createNativeGalRuntime as createRuntime } from './official-gal-runtime.mjs';
import { createNativeGalRuntime as createServices } from './official-gal-services.mjs';
import { createGalConversationModules } from './gal-conversation-runtime.mjs';
import { createGalRemoteModules } from './gal-remote-runtime.mjs';
import { createNativeStageSetup } from './official-gal-setup.mjs';
import plugin from './official-gal-plugin.mjs';

export function createGalWorkModules() {
  return { React, ReactDOM, MarkdownText, createRuntime, createServices, plugin,
    conversation: createGalConversationModules(), remote: createGalRemoteModules(),
    createNativeStageSetup };
}
