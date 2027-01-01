import { hasEventStopProjection, reviewedHelperSites } from './unified-helper-event-stop.candidate.mjs';
import { createHelperMessageOwnerCandidate } from './unified-helper-message-owner.candidate.mjs';
import { POKEMON_AUTHOR_WORK_ID, reviewedPokemonAuthorInstallersCandidate, projectPokemonAuthorHtmlCandidate,
  bindPokemonAuthorSendCandidate } from './unified-helper-author-send-source.candidate.mjs';

const marker = '/* world-runtime-helper-message-owner-r1 */';
const drift = message => Object.assign(new Error(message), { code: 'ST_HELPER_MESSAGE_SOURCE_DRIFT' });
function one(source, before, after) {
  if (source.split(before).length !== 2) throw drift('Fixed Helper message source anchor missing or repeated');
  return source.replace(before, after);
}

/** Executed on the parent's inert payload, never on the persisted card. */
export function projectWanyuHelperWorldbookHtmlCandidate(content, Parser) {
  const methods = ['getCharWorldbookNames', 'getWorldbook', 'updateWorldbookWith'];
  if (!methods.some(name => content.includes('window.top?.TavernHelper?.' + name + '?.'))) return content;
  const tree = new Parser().parseFromString(content, 'text/html');
  const scripts = [...tree.querySelectorAll('script:not([src])')].filter(script => script.textContent.includes('const WB = {')
    && script.textContent.includes('世界书通信层') && script.textContent.includes('var DIFF_TABLE = ['));
  if (scripts.length !== 1) throw Object.assign(new Error('Reviewed original WB opening script is missing or ambiguous'), { code: 'ST_HELPER_MESSAGE_CONTENT_DRIFT' });
  const original = scripts[0].textContent;
  let projected = original;
  for (const name of methods) {
    const before = 'window.top?.TavernHelper?.' + name + '?.';
    if (original.split(before).length !== 2 || content.split(before).length !== 2) {
      throw Object.assign(new Error('Reviewed original WB method site changed: ' + name), { code: 'ST_HELPER_MESSAGE_CONTENT_DRIFT' });
    }
    projected = projected.replace(before, 'window.TavernHelper?.' + name + '?.');
  }
  // Keep every byte outside the reviewed script; no HTML serialization repairs.
  if (content.split(original).length !== 2) throw Object.assign(new Error('WB original script text is not a unique payload range'), { code: 'ST_HELPER_MESSAGE_CONTENT_DRIFT' });
  return content.replace(original, projected);
}

/** Fixed 4.12.1 execution-copy projection; supports original event-stop postimage. */
export function projectHelper4121MessageOwnerSource(source, { version, parse, approvedWorkIds, authorSend = false, authorScripts } = {}) {
  if (version !== '4.12.1' || typeof source !== 'string' || source.includes(marker) || typeof parse !== 'function'
    || !Array.isArray(approvedWorkIds) || !approvedWorkIds.length || approvedWorkIds.some(id => typeof id !== 'string' || !id)
    || typeof authorSend !== 'boolean' || (authorSend && (!approvedWorkIds.includes(POKEMON_AUTHOR_WORK_ID)
      || !hasEventStopProjection(source)))) {
    throw drift('Fixed Helper source, installed parser and explicit approved original work IDs are required');
  }
  const [initialize, normal, code, normalRefs, normalView, streaming, doc, streamRefs, streamView] = reviewedHelperSites(source, [
    ['function Eq(', 43], ['a=Yo(`iframe`)', 50], ['let t=lI(i.', 45], ['iframe_ref:a', 46], ['16,dI)', 88, true],
    ['let n=e,r=Yo(`iframe`)', 41], ['let t=lI(n.', 32], ['iframe_ref:r', 46], ['16,z1)', 88, true],
  ], '234a0da8db7e2e23b007691ffd9fa2e2ef78c61f0482f4ac9adcd36695872f9fd681b4b1b28909e2797c4ba8bb4ba06c', drift('Original message components are missing, repeated or changed'));
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  let predefine;
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'VariableDeclarator' && node.id?.name === 'eI') {
      if (predefine) throw drift('Original predefine raw string is ambiguous');
      predefine = node.init;
    }
    for (const [key, child] of Object.entries(node)) if (!['start', 'end', 'loc'].includes(key)) {
      if (Array.isArray(child)) child.forEach(visit); else if (child && typeof child === 'object') visit(child);
    }
  };
  visit(ast);
  if (predefine?.type !== 'TemplateLiteral' || predefine.expressions.length || typeof predefine.quasis[0]?.value.cooked !== 'string') throw drift('Original predefine is not the fixed raw string');
  let raw = predefine.quasis[0].value.cooked;
  const author = authorSend ? reviewedPokemonAuthorInstallersCandidate(parse, authorScripts) : null;
  raw = one(raw, 'result.value();', `result.value();
const worldRuntimeHelperDocumentId = document.querySelector('meta[name="world-runtime-helper-document"]')?.content;
if (worldRuntimeHelperDocumentId) {
  const scoped = window.parent.TavernHelper._bind._worldRuntimeBindWorldbooks.call(window, worldRuntimeHelperDocumentId);
  window.TavernHelper = { ...window.TavernHelper, ...scoped };
  Object.assign(window, scoped);
}`);
  if (authorSend) raw = one(raw, 'result.value();', `result.value();
(() => {
  const id=document.querySelector('meta[name="world-runtime-helper-document"]')?.content;
  const kind=document.querySelector('meta[name="world-runtime-helper-author"]')?.content;
  if (!id && !kind) return;
  const installers={${Object.entries(author.installers).map(([kind, installer]) => JSON.stringify(kind) + ':' + installer).join(',')}};
  const descriptor=Object.getOwnPropertyDescriptor(window.parent.TavernHelper._bind,'_worldRuntimeBindAuthorSend');
  if (!descriptor?.get) throw new Error('Private original author-send supplier is absent');
  descriptor.get().call(window,id,kind,installers[kind]);
})();`);
  let output = source.slice(0, predefine.start) + JSON.stringify(raw).replaceAll('<', '\u003c') + source.slice(predefine.end);
  const imports = `import {worldRuntimeNativeRowIdentity as worldRuntimeHelperRowIdentity} from "../../../../../script.js";
import {getStHelperMessageBinding,subscribeStHelperMessageBinding,retireStHelperMessageBinding,registerStHelperMessageWrites${authorSend ? ',getStHelperAuthorSend' : ''}} from "/__managed/unified-execution/unified-browser-runtime.mjs";
`;
  output = imports + output;
  const setup = `
var worldRuntimeHelperMessageOwners=null;
${authorSend ? 'var worldRuntimeHelperAuthorCredentials=new Map(),worldRuntimeHelperAuthorDocuments=new WeakMap();\n' : ''}function worldRuntimeHelperMount(id) {
  if (!worldRuntimeHelperMessageOwners || !${JSON.stringify(approvedWorkIds)}.includes(ht().characters?.[ht().characterId]?.avatar)) return null;
  const match=/^([0-9]+)--/.exec(id);
  if (!match) throw new Error('Original Helper component message id changed');
  return worldRuntimeHelperMessageOwners.mount({messageIndex:Number(match[1]),iframeId:'TH-message--'+id});
}
`;
  output = one(output, initialize, `${initialize.slice(0, -1)};
worldRuntimeHelperMessageOwners=(${createHelperMessageOwnerCandidate.toString()})({window,document,getContext:ht,
readRuntimeBinding:getStHelperMessageBinding,subscribeRuntimeBinding:subscribeStHelperMessageBinding,
ensureMessageIdentity:(message,uuid)=>worldRuntimeHelperRowIdentity.ensure(message,uuid),uuid:()=>crypto.randomUUID(),
rawWorldbooks:{getCharWorldbookNames:MH,getWorldbook:VH,replaceWorldbook:GH}${authorSend ? `,authorSend:{bindDocument(input){const gate=getStHelperAuthorSend();if(!gate)throw Object.assign(new Error('Installed single-play author-send gate is unavailable'),{code:'ST_HELPER_AUTHOR_BINDING'});return gate.bindDocument(input)}}` : ''}});
registerStHelperMessageWrites(()=>worldRuntimeHelperMessageOwners.settleWrites(),()=>worldRuntimeHelperMessageOwners.pauseWrites());
globalThis.TavernHelper._bind._worldRuntimeBindWorldbooks=function(id){return worldRuntimeHelperMessageOwners.bindWorldbooks(this,id)};
${authorSend ? `Object.defineProperty(globalThis.TavernHelper._bind,'_worldRuntimeBindAuthorSend',{enumerable:false,get:()=>function(id,kind,installer){
const credential=worldRuntimeHelperAuthorCredentials.get(id);
if(!credential&&!kind)return null;
if(ht().characters?.[ht().characterId]?.avatar!==${JSON.stringify(POKEMON_AUTHOR_WORK_ID)}||ht().groupId)throw Object.assign(new Error('Original author work is not admitted'),{code:'ST_HELPER_AUTHOR_BINDING'});
return (${bindPokemonAuthorSendCandidate.toString()})(worldRuntimeHelperMessageOwners,this,id,kind,installer,credential,${JSON.stringify(author.originals)})}});\n` : ''}window.addEventListener('pagehide',()=>{worldRuntimeHelperMessageOwners.retireAll();retireStHelperMessageBinding()${authorSend ? ';worldRuntimeHelperAuthorCredentials.clear()' : ''}});
}` + setup);
  const mount = 'worldRuntimeHelperMountOwner=worldRuntimeHelperMount(n.id),worldRuntimeHelperReady=M(0);worldRuntimeHelperMountOwner?.onReady(()=>worldRuntimeHelperReady.value++);ls(()=>worldRuntimeHelperMountOwner?.retire());';
  output = one(output, normal, normal.replace(';', ';let ' + mount));
  output = one(output, streaming, streaming.replace(';', ',' + mount));
  for (const [body, refs, view] of [[code, normalRefs, normalView], [doc, streamRefs, streamView]]) {
    output = one(output, body, 'worldRuntimeHelperReady.value;if(worldRuntimeHelperMountOwner&&!worldRuntimeHelperMountOwner.isReady())return{srcdoc:``};'
      + body + 'if(worldRuntimeHelperMountOwner)t=worldRuntimeHelperPrepareDocument(t,worldRuntimeHelperMountOwner);');
    output = one(output, refs, refs + ',worldRuntimeHelperMountOwner');
    output = one(output, view, view.replace('onLoad:r.onLoad',
      'onLoad:r.onLoad,onVnodeBeforeMount:v=>r.worldRuntimeHelperMountOwner?.bindElement(v.el),onVnodeBeforeUpdate:v=>r.worldRuntimeHelperMountOwner?.bindElement(v.el)'));
  }
  output += `
function worldRuntimeHelperPrepareDocument(html,owner) {
  const id=owner.createDocument();
${authorSend ? '  const previous=worldRuntimeHelperAuthorDocuments.get(owner);if(previous)worldRuntimeHelperAuthorCredentials.delete(previous);\n' : ''}  ${authorSend ? 'let' : 'const'} content=(${projectWanyuHelperWorldbookHtmlCandidate.toString()})(html,DOMParser);
${authorSend ? `  const author=ht().characters?.[ht().characterId]?.avatar===${JSON.stringify(POKEMON_AUTHOR_WORK_ID)}&&!ht().groupId?(${projectPokemonAuthorHtmlCandidate.toString()})(content,DOMParser,${JSON.stringify(author.originals)}):{content,kind:null};
  content=author.content;
  if(author.kind){worldRuntimeHelperAuthorCredentials.set(id,Object.freeze({documentId:id,owner,kind:author.kind,original:${JSON.stringify(author.originals)}[author.kind],installer:${JSON.stringify(author.installers)}[author.kind]}));worldRuntimeHelperAuthorDocuments.set(owner,id);content=content.replace('<head>','<head><meta name="world-runtime-helper-author" content="'+author.kind+'">');}\n` : ''}  return content.replace('<head>','<head><meta name="world-runtime-helper-document" content="'+id+'">');
}
${marker}
`;
  parse(output, { ecmaVersion: 'latest', sourceType: 'module' });
  return output;
}
