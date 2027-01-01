import { rememberStageModule } from './stage-module-plan.mjs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parse } from './vendor/acorn.mjs';
import { authorAssetSpans, htmlAuthorPanelFences, inlineAuthorFrame, inlinePanelGroup } from '../html-author-panels.mjs';
import { inspectScripts } from './remote-script-diagnostics.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const active = row => row && row.enabled !== false && row.disabled !== true;
const apis = new Set(['eventOn', 'eventOnce', 'eventMakeFirst', 'eventMakeLast', 'eventEmit', 'eventRemoveListener',
  'getVariables', 'getAllVariables', 'replaceVariables', 'updateVariablesWith', 'insertOrAssignVariables', 'getMvuData',
  'replaceMvuData', 'generate', 'generateRaw', 'triggerSlash', 'getChatMessages', 'setChatMessages', 'createChatMessages',
  'getLastMessageId', 'getCurrentMessageId', 'getWorldbook', 'getWorldbookNames', 'getCharWorldbookNames', 'injectPrompts',
  'createWorldbookEntries', 'updateWorldbookWith', 'deleteWorldbookEntries', 'replaceWorldbook']);
const member = node => node?.type === 'Identifier' ? node.name : node?.computed ? node.property?.value : node?.property?.name;

function descriptor(source, entry, text, enabled, hints) {
  const hash = digest(text);
  return { kind: 'stage-app', appId: [source, entry.frame, hash].filter(value => value !== undefined).join(':'), source,
    digest: hash, bytes: Buffer.byteLength(text), enabled, entry, ...hints };
}

// No evaluation, including for strings containing code. Only follow a literal
// referenced by a Blob or an explicit gzip loader, at most one level deep.
function browserHints() {
  const bridge = new Set(), dynamic = new Set(), remotes = new Map();
  let browser = false, unpackedBytes, budget = 4 * 1024 * 1024;
  function remote(value, kind = 'script') {
    if (remotes.size >= 128 || typeof value !== 'string' || value.length > 2048 || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return;
    const url = new URL(value);
    if (!url.username && !url.password && !url.host.includes('{')) remotes.set(kind + ':' + url.hostname, { kind, domain: url.hostname });
  }
  function program(ast, embedded = false) {
    const stack = [ast], strings = new Map(), blobParts = [];
    let gzip = false, compressed;
    while (stack.length) {
      const node = stack.pop();
      if (typeof node.value === 'string' && /^https?:\/\/[^\s]+\.m?js(?:[?#]|$)/i.test(node.value)) remote(node.value, 'script-literal');
      if (node.type === 'MemberExpression') {
        const prop = member(node), root = node.object.name;
        if (root === 'document' || root === 'window' || prop === 'document' && ['parent', 'globalThis', 'top'].includes(root)) browser = true;
        if (apis.has(prop)) bridge.add(prop);
      }
      if (node.type === 'ImportDeclaration' && node.specifiers.some(s => s.imported?.name === 'registerMvuSchema')) browser = true;
      if (node.type === 'ImportExpression') dynamic.add('dynamic-import');
      if (node.type === 'VariableDeclarator' && typeof node.init?.value === 'string') strings.set(node.id.name, node.init.value);
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const name = member(node.callee), arg = node.arguments[0];
        if (['createElement', 'querySelector', 'getElementById'].includes(name)) browser = true;
        if (apis.has(name)) bridge.add(name);
        if (apis.has(arg?.value) && node.arguments.length === 1 && !['log', 'warn', 'error', 'alert'].includes(name))
          bridge.add(arg.value); // possible string-keyed helper lookup
        if (name === 'eval' || name === 'Function') dynamic.add('dynamic-code');
        if (name === 'fetch') { dynamic.add('network'); remote(arg?.value, 'fetch'); }
        if (name === 'Blob' || name === 'createObjectURL') { browser = true; dynamic.add('blob'); }
        if (name === 'Blob' && arg?.type === 'ArrayExpression') {
          const type = node.arguments[1]?.properties?.find(field => field.key?.name === 'type')?.value?.value;
          if (!type || /(?:java|ecma)script/i.test(type)) for (const part of arg.elements) if (part) blobParts.push(part);
        }
        if (name === 'DecompressionStream' && arg?.value === 'gzip') { gzip = true; dynamic.add('gzip'); }
        if (name === 'atob') compressed = arg;
      }
      for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
    }
    inspectScripts([ast], value => remote(value));
    if (embedded) return;
    const literal = node => node?.type === 'Identifier' ? strings.get(node.name) : node?.value;
    for (const part of blobParts) {
      const source = literal(part);
      if (typeof source !== 'string' || source.length > budget || !/\b(?:function|import|const|window|document|eventOn)\b|=>/.test(source)) continue;
      budget -= source.length;
      script(source, true);
    }
    const encoded = literal(compressed);
    if (gzip && compressed) {
      if (typeof encoded !== 'string' || !encoded.startsWith('H4sI') || encoded.length > budget) {
        dynamic.add('opaque-payload'); return;
      }
      let bytes;
      try { bytes = gunzipSync(Buffer.from(encoded, 'base64'), { maxOutputLength: budget }); }
      catch { dynamic.add('opaque-payload'); return; }
      budget -= bytes.length;
      unpackedBytes = (unpackedBytes ?? 0) + bytes.length;
      documentScripts(bytes.toString('utf8'), true);
    }
  }
  function script(source, embedded) {
    let ast;
    try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { dynamic.add('unparsed-script'); return; }
    program(ast, embedded);
  }
  function documentScripts(html, embedded = false) {
    for (const { start, end } of authorAssetSpans(html)) {
      const tag = html.slice(start, end);
      const match = /^<script\b([^>]*)>([\s\S]*?)<\/script\s*>$/i.exec(tag);
      if (!match || /\btype\s*=\s*['"](?:application\/json|text\/plain)/i.test(match[1])) continue;
      const src = /\ssrc\s*=\s*['"]([^'"]+)/i.exec(match[1]);
      if (src) remote(src[1]); else script(match[2], embedded);
    }
  }
  return { program, documentScripts, result: () => browser && {
    bridgeApis: [...bridge].sort(), dynamicHints: [...dynamic].sort(),
    remoteHints: [...remotes.values()].filter(item => item.kind !== 'script-literal' || !remotes.has('script:' + item.domain)),
    ...(unpackedBytes !== undefined && { unpackedBytes }),
  } };
}

export function compileHelperApp(program, index, text, enabled, opening) {
  const scan = browserHints();
  scan.program(program);
  const hints = scan.result();
  if (!hints) return;
  const anchors = new Set();
  for (const [, key] of String(opening).matchAll(/<!--\s*([\w-]{1,80})\s*-->/g)) {
    if (text.includes(key)) anchors.add(key);
    if (anchors.size === 32) break;
  }
  return rememberStageModule(descriptor('scripts.' + index, { kind: 'card-script', index }, text, enabled, { mountHints: [...anchors], ...hints }), program);
}

function documents(template) {
  if (!template || !/\bsrcdoc\s*=/i.test(template) || inlinePanelGroup(template)) return [];
  return htmlAuthorPanelFences(template).filter(row => /^<iframe\b/i.test(row.html)).map(row => inlineAuthorFrame(row.html));
}

export function compilePanelApps(rules) {
  const apps = [];
  for (const [index, rule] of rules.entries()) {
    for (const [frame, { html, viewport }] of documents(rule.replaceString).entries()) {
      if (!/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(html) || !/<script\b/i.test(html)) continue;
      const scan = browserHints();
      scan.documentScripts(html);
      const hints = scan.result();
      if (hints) apps.push(descriptor('regex_scripts.' + index, { kind: 'panel-document', index, frame }, html,
        active(rule), { mountHints: ['srcdoc'], ...hints, ...(viewport && { viewport }) }));
    }
  }
  return apps;
}

export function panelStageAppId(compiled, owner, html) {
  const apps = compiled.stageApps?.filter(app => app.enabled && app.entry.kind === 'panel-document' && compiled.rules[app.entry.index] === owner);
  if (!apps?.length) return;
  const hash = digest(html);
  return apps.find(app => app.digest === hash)?.appId;
}

export function resolveStageAppEntry(compiled, appId) {
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const app = compiled.stageApps?.find(item => item.appId === appId);
  if (!app) fail('ST_STAGE_APP_UNKNOWN');
  const { kind, index, frame } = app.entry;
  const helper = kind === 'card-script';
  const row = helper ? compiled.card.data.extensions.tavern_helper.scripts[index] : compiled.rules[index];
  if (!row) fail('ST_STAGE_APP_STALE');
  if (!app.enabled || !active(row) || helper && !active(row.value ?? row)) fail('ST_STAGE_APP_DISABLED');
  const text = helper ? (row.value ?? row).content : documents(row.replaceString)[frame]?.html;
  if (typeof text !== 'string' || digest(text) !== app.digest) fail('ST_STAGE_APP_STALE');
  return text;
}
