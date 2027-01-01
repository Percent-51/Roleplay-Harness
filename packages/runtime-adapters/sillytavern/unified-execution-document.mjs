// Dedicated execution-only document candidate, not a modified stock index.
// No filesystem access, server startup, installed route, or automatic generation.
const FRAGMENTS = [
  'message_template', 'message_file_template', 'message_image_template',
  'message_video_template', 'message_audio_template', 'message_gallery_controls',
  'popup_template', 'onboarding_template', 'generic_draggable_template', 'user_avatar_template',
  'character_template', 'tag_template', 'tag_view_template', 'background_template',
  'bg_folder_tile_template', 'bg_new_folder_template', 'bogus_folder_template',
  'bogus_folder_back_template', 'inline_avatar_template', 'group_avatars_template',
  'entry_edit_template', 'openai_logit_bias_template', 'logit_bias_template',
  'extensions_settings', 'extensions_settings2',
  'featherless_model_card_block', 'featherless_model_grid_toggle',
  'completion_prompt_manager_popup', 'api_button', 'api_button_novel',
  'api_button_textgenerationwebui', 'api_button_openai',
];
const REQUIRED_CONTROLS = ['main_api', 'openai_max_context', 'openai_max_tokens',
  'main_prompt_quick_edit_textarea', 'nsfw_prompt_quick_edit_textarea',
  'jailbreak_prompt_quick_edit_textarea', 'send_textarea', 'api_key_custom',
  'api_key_openai', 'api_key_claude', 'api_key_novel', 'custom_api_url_text',
  'stscript_autocomplete_width_left', 'stscript_autocomplete_width_right'];
const ANCHORS = [
  'preloader', 'bg1', 'options_button', 'options', 'export_button',
  'export_format_popup', 'right-nav-panel', 'left-nav-panel',
  'extensionsMenu',
  'completion_prompt_manager', 'quick-edit-container', 'dynatemp_block_ooba',
  'rm_api_block', 'persona_pagination_container', 'rm_print_characters_pagination',
  'world_info_pagination', 'world_popup_entries_list',
];
export const ST119_EXECUTION_REQUIRED_IDS = Object.freeze([
  ...FRAGMENTS, ...REQUIRED_CONTROLS, ...ANCHORS, 'chat',
]);
function fail(message) {
  throw Object.assign(new Error(message), { code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY' });
}
function attr(node, key) { return node.attrs?.find(item => item.name === key)?.value; }
function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
  if (node.content) walk(node.content, visit); // native <template> content
}
function relativeAsset(value) {
  // All paths originate in the fixed upstream HTML. Never turn untrusted boot
  // arguments into an external script, even if the caller builds this server-side.
  if (!value || !/^\/?[\w./-]+$/.test(value) || value.startsWith('//') || value.includes('..')) {
    fail(`Dedicated ST document requires a same-origin static asset path: ${value}`);
  }
  return value.startsWith('/') ? value : `/${value}`;
}

/**
 * htmlParser is the already installed parse5-compatible {parse,serialize} pair.
 * The owner serves projected source at /script.js and supplies a boot module
 * which imports it once, initializes it, then binds the existing lease/RPC.
 */
export function buildSt119ExecutionDocument({ indexHtml, htmlParser, bootPath,
  managedBootstrapPath = '/__managed/bootstrap.js' }) {
  if (typeof indexHtml !== 'string' || typeof htmlParser?.parse !== 'function' ||
      typeof htmlParser?.serialize !== 'function') fail('Fixed ST index and an installed HTML parser are required');
  const tree = htmlParser.parse(indexHtml), ids = new Map(), scripts = [], controls = [];
  const selected = new Set([...FRAGMENTS, ...REQUIRED_CONTROLS]);
  walk(tree, node => {
    const id = attr(node, 'id');
    if (id && selected.has(id)) {
      if (ids.has(id)) fail(`Native ST source has a duplicate id: ${id}`);
      ids.set(id, node);
    }
    // Stock's final inline script only sets the full-client viewport height.
    // This document does not copy or execute full-client inline scripts.
    if (node.tagName === 'script' && attr(node, 'src')) scripts.push(node);
    if (['input', 'select', 'textarea'].includes(node.tagName)) {
      // Do not duplicate controls already carried inside an explicit fragment.
      let ancestor = node.parentNode, inFragment = false;
      while (ancestor) {
        if (ancestor.nodeName === '#document-fragment' || FRAGMENTS.includes(attr(ancestor, 'id'))) {
          inFragment = true; break;
        }
        ancestor = ancestor.parentNode ?? ancestor.host;
      }
      // parse5 template.content has no parent link. Its controls are consumed by
      // the original template, not by global init; never add them to the data DOM.
      if (!inFragment) {
        // Native loadPowerUserSettings dispatches input; these two callbacks
        // set CSS on their exact closest range container, not the input itself.
        if (['stscript_autocomplete_width_left', 'stscript_autocomplete_width_right'].includes(id)) {
          const parent = node.parentNode;
          if (!attr(parent, 'class')?.split(/\s+/).includes('doubleRangeInputContainer')) {
            fail(`Native ST range container is missing: ${id}`);
          }
          controls.push(parent);
        } else controls.push(node);
      }
    }
  });
  for (const id of selected) if (!ids.has(id)) fail(`Native ST execution fragment is missing: ${id}`);
  const outer = node => htmlParser.serialize({ nodeName: '#document-fragment', childNodes: [node] });
  const fragments = FRAGMENTS.map(id => outer(ids.get(id))).join('\n');
  const dataControls = controls.map(outer).join('\n');
  const scriptPaths = scripts.map(node => attr(node, 'src'));
  if (scriptPaths.filter(path => path === 'script.js').length !== 1 || scriptPaths.at(-1) !== 'script.js') {
    fail('Native ST scripts no longer end in the single stock script.js module');
  }
  const libraries = scripts.filter(node => attr(node, 'src') !== 'script.js').map(node => {
    const src = relativeAsset(attr(node, 'src'));
    const type = attr(node, 'type');
    if (type && type !== 'module') fail(`Unexpected ST script type: ${type}`);
    return `<script${type ? ' type="module"' : ''} src="${src}"></script>`;
  }).join('\n');
  // This is an execution document, not a visual client. No original body tree,
  // navigation, library, editors, native send bar, or stock stylesheet is loaded.
  // Work rendering is a separate per-message surface, not a crop of this page.
  return `<!doctype html>
<html><head><meta charset="utf-8"><base href="/"><title>ST execution</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#333"></head><body>
<div id="world-runtime-execution-dependencies" hidden inert>
${ANCHORS.map(id => `<div id="${id}"></div>`).join('\n')}
${fragments}
<div id="world-runtime-native-control-data">${dataControls}</div>
<div id="sheld"><div id="chat"></div><div id="form_sheld"><div id="send_form">
</div></div></div>
<audio id="audio_message_sound"></audio>
</div>
<script src="${relativeAsset(managedBootstrapPath)}"></script>
${libraries}
<script type="module" src="${relativeAsset(bootPath)}"></script>
</body></html>`;
}

export async function initializeSt119ExecutionDocument({ st, document, managedReady }) {
  if (!document?.getElementById || !st?.worldRuntimeExecution?.initialize || !managedReady?.then) {
    fail('Projected ST module, dedicated DOM and original managed attach Promise are required');
  }
  const missing = ST119_EXECUTION_REQUIRED_IDS.filter(id => !document.getElementById(id));
  if (!document.querySelector?.('#message_template .mes')) missing.push('message_template .mes');
  if (missing.length) fail(`Dedicated ST DOM is incomplete: ${missing.join(', ')}`);
  await managedReady; // Preserve native authorization/document lease before API IO.
  await st.worldRuntimeExecution.initialize();
  // Initialization is not accurate session binding, renderer readiness, or an
  // authorization to set getStatus.unifiedPlay:true. Those remain separate gates.
  return { status: 'initialized' };
}
