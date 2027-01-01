import { readFileSync } from 'node:fs';

// jQuery 原文件来自 SillyTavern public/lib/jquery-3.5.1.min.js（MIT）；
// Lodash 复用已固定 EJS 资产（MIT）。库和完整许可均进入静态资源图。
const jquery = new URL('../compatibility/st-compat/vendor/original-ui/jquery-3.5.1.min.js', import.meta.url);
const lodash = new URL('../compatibility/st-compat/vendor/ejs-sandbox/lodash.min.js', import.meta.url);
const helperFiles = ['vue.runtime.global.prod.js', 'vue-router.global.prod.js', 'schema-globals.js', 'showdown.min.js', 'toastr.min.js'];
const helperLibraries = helperFiles.map(file => new URL(`../compatibility/st-compat/vendor/helper-globals/${file}`, import.meta.url));
export const ORIGINAL_UI_LIBRARY_RESOURCES = Object.freeze([jquery, lodash,
  new URL('../compatibility/st-compat/vendor/original-ui/LICENSE.jquery', import.meta.url),
  new URL('../compatibility/st-compat/vendor/ejs-sandbox/LICENSE.lodash', import.meta.url), ...helperLibraries,
  ...['vue', 'vue-router', 'zod', 'yaml', 'showdown', 'toastr'].map(name => new URL(`../compatibility/st-compat/vendor/helper-globals/LICENSE.${name}`, import.meta.url)),
  new URL('../compatibility/st-compat/vendor/helper-globals/licenses/toastr-source.txt', import.meta.url),
  new URL('../compatibility/st-compat/vendor/helper-globals/NOTICE.md', import.meta.url)]);
const assets = new Map();

/** 原脚本明确引用的库按需注入，保留原 HTML 与动作入口。 */
export function withOriginalUiLibraries(declaration) {
  const code = declaration.script + '\n' + [...declaration.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(match => match[1]).join('\n');
  const libraries = [];
  if (declaration.placement === 'helper') libraries.push(jquery, lodash, ...helperLibraries);
  else {
    if (/(?:\$|jQuery)\s*\(/.test(code)) libraries.push(jquery);
    if (/\b_\s*\./.test(code)) libraries.push(lodash);
  }
  if (!libraries.length) return declaration;
  const scripts = libraries.map(file => {
    if (!assets.has(file)) assets.set(file, readFileSync(file, 'utf8'));
    return `<script data-original-ui-library>${assets.get(file)}</script>`;
  }).join('');
  const helperSetup = declaration.placement === 'helper'
    ? '<script data-original-ui-library>z.config({jitless:true});window.__VUE_PROD_DEVTOOLS__=true;window.__VUE_OPTIONS_API__=true;window.__VUE_PROD_HYDRATION_MISMATCH_DETAILS__=false;</script>' : '';
  return { ...declaration, html: scripts + helperSetup + declaration.html };
}
