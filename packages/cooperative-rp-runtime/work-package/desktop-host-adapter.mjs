// Living-World 标准作品包（lw-work/v1）桌面端正式接入适配器：
// - 只依赖 packages/cooperative-rp-runtime/ 内部模块，零侵入桌面端宿主目录，可供 desktop-product 与 v17-desktop-ui 零胶水直连。
// - 统一封装：内置三部曲静态目录 + 模型传输桥接 + SQLite 持久化 + lwPresets 动态热切换 + 5 类 lw:* 面板动作 + 受限 UI 静态资源读取。

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { BUILTIN_LW_STANDARD_PACKAGES } from './builtin-package-registry.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { openSqlite } from '../../storage-port/sqlite-file.mjs';

import { compileLwWork, validateNarrationMode } from './schema.mjs';
import { lintLwWork } from './linter.mjs';
import { describeStage, supportsAnchorStage } from './stage-session.mjs';
import { adaptDossierAsset, dossierStage } from './apocalypse-anchor-stage.mjs';
import { buildDefaultLwPanelTemplate } from './ledger-and-ui.mjs';
import { createTeamStore, readTeamSaveSummary } from '../team-engine/store.mjs';
import { guardNarratorBackend } from './narrator-output.mjs';
import { createLivingWorldTeamEngine } from '../team-engine/engine.mjs';
import { recoveryView } from '../team-engine/foreground-recovery.mjs';
import { BUILTIN_LW_PRESETS, normalizeLwPreset } from '../team-engine/presets.mjs';
import { toOpenAiTools, toOpenAiMessages, fromOpenAiToolCalls } from '../team-engine/tool-protocol.mjs';


const SAFE_MIME_BY_EXT = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
});

function adapterError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// 辅助调用只跨边界返回固定安全信息，不能把上游 body、请求头或 Error.cause 交给作品。
function assistError(code, message, status = undefined) {
  return { code, ...(Number.isInteger(status) ? { status } : {}), message };
}

function safeAssistFailure(error) {
  const status = Number.isInteger(error?.status) ? error.status : undefined;
  const code = error?.code;
  if (['content_filter', 'CONTENT_FILTERED', 'CONTENT_BLOCKED', 'MODEL_CONTENT_FILTERED'].includes(code)
      || error?.finishReason === 'content_filter') {
    return assistError('CONTENT_BLOCKED', '内容被模型服务阻挡，未生成辅助文本', status);
  }
  if (code === 'MODEL_NOT_CONFIGURED') {
    return assistError(code, '请配置宿主可用的模型', status);
  }
  if (status !== undefined) {
    return assistError(`HTTP_${status}`, `辅助模型请求失败：HTTP ${status}`, status);
  }
  if (['MODEL_TOOL_CALL_INVALID', 'UPSTREAM_EMPTY_COMPLETION', 'MODEL_EMPTY_RESPONSE', 'UPSTREAM_REASONING_TRUNCATED'].includes(code)) {
    return assistError(code, '辅助模型未返回可用文本');
  }
  return assistError('ASSIST_LLM_FAILED', '辅助模型调用失败');
}

function safeSegment(raw, fallback = 'default') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

// 安全化后的旧后缀可能把不同中文 ID 都改成 '-'，在 Windows 也不能靠大小写区分。
// 冲突组使用旧后缀不可能产生的 ~序号；以库中原始 ID 认领，作品调整顺序不改变归属。
export function lwPackageDbFilename(dataRoot, workId, sessionId, openingId, openings, allowLegacyDefault = true) {
  const dir = join(resolve(dataRoot), 'native', 'lw-packages', safeSegment(workId, 'work'));
  const session = safeSegment(sessionId, 'main');
  const base = join(dir, session);
  const segment = safeSegment(openingId, 'open');
  const filename = `${base}--${segment}.sqlite`;
  const sameName = openings.filter(o => safeSegment(o.id, 'open').toLowerCase() === segment.toLowerCase());
  const legacyDefault = allowLegacyDefault && openingId === openings[0].id && !session.includes('--') && existsSync(`${base}.sqlite`);
  if (sameName.length > 1 || existsSync(`${base}--~1.sqlite`)) {
    const prefix = `${session}--~`;
    const files = existsSync(dir) ? readdirSync(dir).filter(name => name.startsWith(prefix) && /^\d+\.sqlite$/.test(name.slice(prefix.length))) : [];
    for (const name of files) {
      const file = join(dir, name);
      if (readTeamSaveSummary(file).openingId === openingId) return file;
    }
    if (sameName.length > 1) {
      const legacy = sameName.map(o => `${base}--${safeSegment(o.id, 'open')}.sqlite`).find(existsSync);
      if (legacy) {
        const owner = readTeamSaveSummary(legacy).openingId;
        if (owner === openingId) return legacy;
        if (!sameName.some(o => o.id === owner)) {
          throw adapterError('LW_OPENING_AMBIGUOUS', '多个开局共用旧存档文件名，无法确定进度归属，请先核对原作品和备份。');
        }
      }
      if (legacyDefault) return `${base}.sqlite`;
      let slot = 1;
      while (files.includes(`${prefix}${slot}.sqlite`)) slot++;
      return `${base}--~${slot}.sqlite`;
    }
  }
  if (legacyDefault && !existsSync(filename)) return `${base}.sqlite`;
  return filename;
}

export { BUILTIN_LW_STANDARD_PACKAGES };

/**
 * 列出并校验桌面端可用标准作品包元数据（供书架展示：标题、简介、多开局数量、UI 挂载形态）。
 */
export function listBuiltinLwStandardPackages() {
  return BUILTIN_LW_STANDARD_PACKAGES.map(entry => {
    const compiled = compileLwWork(entry.workJsonPath);
    const lint = lintLwWork(compiled);
    const primaryTpl = compiled.ui?.templates?.[0] ?? null;
    const profile = entry.anchorStage;
    const stage = describeStage(entry.workJsonPath, compiled.ui,
      profile?.version === compiled.manifest.version && profile.workId === compiled.manifest.id ? profile : undefined);
    return {
      ...(stage && { stage, sdkVersion: 2, packageRevision: `local:${compiled.manifest.version}` }),
      key: entry.key,
      workId: compiled.manifest.id,
      title: compiled.manifest.title,
      version: compiled.manifest.version,
      summary: compiled.manifest.summary,
      tags: [...(compiled.manifest.tags ?? [])],
      runtimeId: 'cooperative-rp-runtime',
      protocol: compiled.format,
      workJsonPath: entry.workJsonPath,
      uiRootDir: entry.uiRootDir,
      defaultPresetId: entry.defaultPresetId,
      openings: compiled.openings.map(o => ({ id: o.id, label: o.label })),
      openingCount: compiled.openings.length,
      uiPlacement: primaryTpl?.placement ?? 'none',
      uiMode: primaryTpl?.entryFile ? 'entryFile' : (primaryTpl ? 'srcdoc' : 'none'),
      uiTitle: primaryTpl?.title ?? null,
      lintOk: lint.ok,
      lintErrors: lint.errors.length,
      lintWarnings: lint.warnings.length,
    };
  });
}

// Both script bodies are guest source: the host must not consume JS escapes.
// RPH_LW and the original LW API share a frame, subscriptions and reply queue.
const LW_HOST_THEME_BRIDGE_HEAD = String.raw`<meta name="color-scheme" content="light dark">
<style data-rph-lw-theme>
:where(:root[data-rph-theme-mode="dark"]){color-scheme:dark}
:where(:root[data-rph-theme-mode="dark"]) :where(html,body){background-color:#0d131d;color:#e6edf8}
:where(:root[data-rph-theme-mode="dark"]) :where(*){scrollbar-width:thin;scrollbar-color:rgba(160,188,224,0.32) transparent}
:where(:root[data-rph-theme-mode="dark"]) ::-webkit-scrollbar{width:6px;height:6px}
:where(:root[data-rph-theme-mode="dark"]) ::-webkit-scrollbar-track{background:transparent}
:where(:root[data-rph-theme-mode="dark"]) ::-webkit-scrollbar-thumb{background:rgba(160,188,224,0.32);border-radius:999px}
</style>
<script data-rph-lw-theme-sync>
(function(){
  function applyMode(mode){
    if(mode!=='dark'&&mode!=='light')return;
    var r=document.documentElement;
    if(!r)return;
    r.dataset.rphThemeMode=mode;
    r.dataset.hostTheme=mode;
    r.style.colorScheme=mode;
    var m=document.querySelector('meta[name="color-scheme"]');
    if(m)m.setAttribute('content',mode);
  }
  try{
    var p=new URLSearchParams(location.search||'');
    var q=p.get('themeMode');
    if(q==='dark'||q==='light')applyMode(q);
  }catch(e){}
  window.addEventListener('message',function(ev){
    if(ev.source!==parent)return;
    var d=ev&&ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='rph:theme-mode'&&(d.themeMode==='dark'||d.themeMode==='light'))applyMode(d.themeMode);
    else if(d.type==='lw:frame'&&(d.hostTheme==='dark'||d.hostTheme==='light'))applyMode(d.hostTheme);
  });
})();
</script>
<script data-rph-lw-sdk>
(function(){
  if(window.LW){window.RPH_LW=window.LW;return;}
  var currentFrame=(window.LW_FRAME&&typeof window.LW_FRAME==='object')?(window.LW_FRAME.frame||window.LW_FRAME):null;
  var listeners=[];
  var pending=Object.create(null);
  var seq=0;
  var UNSAFE_KEYS={__proto__:1,constructor:1,prototype:1};
  function escHtml(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function walk(obj,parts){
    var cur=obj;
    for(var i=0;i<parts.length;i++){
      if(cur==null||typeof cur!=='object')return undefined;
      var k=parts[i];
      if(UNSAFE_KEYS[k])return undefined;
      cur=cur[k];
    }
    return cur;
  }
  function resolvePath(frame,rawPath,fallback){
    if(!frame||typeof frame!=='object')return fallback;
    var p=String(rawPath||'').trim();
    if(!p)return fallback;
    var parts=p.split('.');
    var head=parts[0],rest=parts.slice(1);
    var val;
    if(head==='var'||head==='vars'||head==='ledger'||head==='hard'||head==='stat_data'){
      var root=head==='hard'?(frame.hardLedger||frame.ledger):(head==='ledger'?frame.ledger:(frame.variableState||frame.ledger));
      val=rest.length?walk(root,rest):root;
    }else if(head==='ai'||head==='aiState'){
      val=rest.length?walk(frame.aiState,rest):frame.aiState;
    }else if(head==='loc'||head==='location'){
      val=rest.length?walk(frame.location,rest):(frame.location&&frame.location.name);
    }else if(head==='char'||head==='characters'){
      val=rest.length?walk(frame.characters,rest):frame.characters;
    }else if(head==='clock'||head==='clocks'){
      if(!rest.length){val=frame.clocks;}
      else{
        var list=Array.isArray(frame.clocks)?frame.clocks:[];
        var found=null;
        for(var i=0;i<list.length;i++){if(list[i]&&list[i].id===rest[0]){found=list[i];break;}}
        if(found){if(rest.length===1||(rest.length===2&&(rest[1]==='value'||rest[1]==='current'))){val=found.current!=null?found.current:found.value;}else{val=walk(found,rest.slice(1));}}
      }
    }else if(head==='ui'||head==='uiState'){
      val=rest.length?walk(frame.uiState,rest):frame.uiState;
    }else if(frame.ledger&&Object.prototype.hasOwnProperty.call(frame.ledger,head)){
      val=walk(frame.ledger,parts);
    }else if(frame.variableState&&Object.prototype.hasOwnProperty.call(frame.variableState,head)){
      val=walk(frame.variableState,parts);
    }else{
      val=walk(frame,parts);
    }
    return val===undefined?fallback:val;
  }
  function renderEjs(src,frame){
    var code='var __out=[];\n';
    var re=/<%([=#\-]?)([\s\S]*?)%>/g;
    var last=0,m;
    while((m=re.exec(src))!==null){
      if(m.index>last)code+='__out.push('+JSON.stringify(src.slice(last,m.index))+');\n';
      var tag=m[1],body=m[2];
      if(tag==='#'){}else if(tag==='='){code+='__out.push(__esc('+body+'));\n';}else if(tag==='-'){code+='__out.push(String(('+body+')??""));\n';}else{code+=body+'\n';}
      last=re.lastIndex;
    }
    if(last<src.length)code+='__out.push('+JSON.stringify(src.slice(last))+');\n';
    code+='return __out.join("");';
    var f=frame||{};
    var fn=new Function('frame','ledger','hardLedger','ai','aiState','vars','stat_data','loc','location','characters','clocks','present','uiState','time','phase','cycle','actions','dynamicEntries','get','char','clock','__esc',code);
    return fn(f,f.ledger||{},f.hardLedger||{},f.aiState||{},f.aiState||{},f.variableState||f.ledger||{},f.stat_data||f.variableState||{},f.location||{id:null,name:''},f.location||{id:null,name:''},f.characters||{},f.clocks||[],f.present||[],f.uiState||{},f.time||0,f.phase||'default',f.cycle||1,f.actions||[],f.dynamicEntries||[],function(k,fb){return resolvePath(f,k,fb);},function(id){return (f.characters&&f.characters[id])||null;},function(id){var a=Array.isArray(f.clocks)?f.clocks:[];for(var i=0;i<a.length;i++)if(a[i]&&a[i].id===id)return a[i];return null;},escHtml);
  }
  function renderTemplate(str,frameOverride){
    var f=frameOverride||currentFrame||{};
    var out=String(str==null?'':str);
    if(out.indexOf('<%')!==-1){
      try{out=renderEjs(out,f);}catch(e){out='<!-- lw-ejs-error: '+escHtml(e&&e.message||e)+' -->';}
    }
    out=out.replace(/\{\{\{\s*([\w.$\-\u4e00-\u9fff]+)\s*\}\}\}/g,function(_,path){var v=resolvePath(f,path,'');return v==null?'':String(v);});
    out=out.replace(/\{\{\s*([\w.$\-\u4e00-\u9fff]+)\s*\}\}/g,function(_,path){var v=resolvePath(f,path,'');return v==null?'':escHtml(v);});
    return out;
  }
  function mountTemplates(root){
    var scope=root||document;
    if(!scope||!scope.querySelectorAll)return 0;
    var touched=0;
    var nodes=scope.querySelectorAll('[data-lw-template]');
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(el.__lwTplSrc===undefined)el.__lwTplSrc=el.innerHTML;
      if(currentFrame)el.innerHTML=renderTemplate(el.__lwTplSrc,currentFrame);
      touched++;
    }
    var scripts=scope.querySelectorAll('script[type="text/lw-ejs"]');
    for(var j=0;j<scripts.length;j++){
      var sc=scripts[j];
      var sel=sc.getAttribute('data-lw-target');
      var target=sel?document.querySelector(sel):sc.previousElementSibling;
      if(target&&currentFrame)target.innerHTML=renderTemplate(sc.textContent||'',currentFrame);
      touched++;
    }
    var binds=scope.querySelectorAll('[data-lw-bind]');
    for(var k=0;k<binds.length;k++){
      var b=binds[k];
      if(currentFrame){
        var bv=resolvePath(currentFrame,b.getAttribute('data-lw-bind'),'');
        b.textContent=bv==null?'':String(bv);
      }
      touched++;
    }
    var htmlBinds=scope.querySelectorAll('[data-lw-html]');
    for(var h=0;h<htmlBinds.length;h++){
      var hb=htmlBinds[h];
      if(currentFrame){
        var hv=resolvePath(currentFrame,hb.getAttribute('data-lw-html'),'');
        hb.innerHTML=hv==null?'':String(hv);
      }
      touched++;
    }
    return touched;
  }
  function sendRequest(type,payload,bridgeMethod){
    if(window.LW_BRIDGE&&typeof window.LW_BRIDGE[bridgeMethod]==='function'){
      return Promise.resolve(window.LW_BRIDGE[bridgeMethod](payload));
    }
    var requestId='lw_sdk_'+(++seq)+'_'+Date.now();
    return new Promise(function(resolve,reject){
      var timer=setTimeout(function(){delete pending[requestId];reject(new Error('LW host request timeout: '+type));},15000);
      pending[requestId]={resolve:function(v){clearTimeout(timer);resolve(v);},reject:function(e){clearTimeout(timer);reject(e);}};
      try{parent.postMessage({type:type,requestId:requestId,payload:payload},'*');}catch(err){clearTimeout(timer);delete pending[requestId];reject(err);}
    });
  }
  function applyIncomingFrame(frame){
    if(!frame||typeof frame!=='object')return;
    currentFrame=frame;
    mountTemplates(document);
    for(var i=0;i<listeners.length;i++){try{listeners[i](frame);}catch(e){}}
  }
  window.addEventListener('message',function(ev){
    if(ev.source!==parent)return;
    var d=ev&&ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='lw:frame'){
      applyIncomingFrame(d.frame||(d.payload&&d.payload.frame));
    }else if(d.type==='lw:actionResult'||d.type==='lw:saveUiStateResult'){
      var reqId=d.requestId||(d.payload&&d.payload.requestId);
      var slot=reqId&&pending[reqId];
      if(slot){
        delete pending[reqId];
        var body=d.payload&&typeof d.payload==='object'?d.payload:d;
        if(body.ok===false)slot.reject(new Error(body.error||'LW request failed'));
        else slot.resolve(body);
      }
    }
  });
  document.addEventListener('DOMContentLoaded',function(){
    if(mountTemplates(document)>0){
      try{parent.postMessage({type:'lw:ready'},'*');}catch(e){}
    }
  });
  window.RPH_LW=window.LW={
    get frame(){return currentFrame;},
    get ledger(){return (currentFrame&&currentFrame.ledger)||{};},
    get hardLedger(){return (currentFrame&&currentFrame.hardLedger)||{};},
    get ai(){return (currentFrame&&currentFrame.aiState)||{};},
    get vars(){return (currentFrame&&currentFrame.variableState)||this.ledger;},
    get location(){return (currentFrame&&currentFrame.location)||{id:null,name:''};},
    get present(){return (currentFrame&&currentFrame.present)||[];},
    get clocks(){return (currentFrame&&currentFrame.clocks)||[];},
    get characters(){return (currentFrame&&currentFrame.characters)||{};},
    get uiState(){return (currentFrame&&currentFrame.uiState)||{};},
    get actions(){return (currentFrame&&currentFrame.actions)||[];},
    get:function(path,fallback){return resolvePath(currentFrame,path,fallback);},
    char:function(id){return (currentFrame&&currentFrame.characters&&currentFrame.characters[id])||null;},
    clock:function(id){var a=Array.isArray(currentFrame&&currentFrame.clocks)?currentFrame.clocks:[];for(var i=0;i<a.length;i++)if(a[i]&&a[i].id===id)return a[i];return null;},
    run:function(actionId,input){
      var payload={actionId:String(actionId||''),...(input!==undefined?{input:input}:{})};
      if(window.LW_BRIDGE&&typeof window.LW_BRIDGE.triggerAction==='function')return window.LW_BRIDGE.triggerAction(payload);
      parent.postMessage({type:'lw:triggerAction',payload:payload},'*');
    },
    runImmediate:function(actionId,input){
      var payload={actionId:String(actionId||''),...(input!==undefined?{input:input}:{})};
      return sendRequest('lw:runImmediateAction',payload,'runImmediateAction');
    },
    saveUi:function(patchOrKey,valueOrOpts){
      var patch,extra={};
      if(typeof patchOrKey==='string'){patch={};patch[patchOrKey]=valueOrOpts;}
      else{patch=patchOrKey&&typeof patchOrKey==='object'?patchOrKey:{};if(valueOrOpts&&typeof valueOrOpts==='object')extra=valueOrOpts;}
      var rev=currentFrame&&(currentFrame.uiRevision!=null?currentFrame.uiRevision:(currentFrame.binding&&currentFrame.binding.uiRevision));
      var payload=Object.assign({patch:patch},rev!=null?{expectedUiRevision:rev}:{},extra);
      return sendRequest('lw:saveUiState',payload,'saveUiState');
    },
    act:function(inputText,extra){
      var payload=Object.assign({inputText:String(inputText||'')},extra&&typeof extra==='object'?extra:{});
      if(window.LW_BRIDGE&&typeof window.LW_BRIDGE.commitTurn==='function')return window.LW_BRIDGE.commitTurn(payload);
      parent.postMessage({type:'lw:commitTurn',payload:payload},'*');
    },
    switchOpening:function(openingId){parent.postMessage({type:'lw:switchOpening',payload:{openingId:String(openingId||'')}},'*');},
    rebirth:function(payload){parent.postMessage({type:'lw:rebirth',payload:payload||{}},'*');},
    ready:function(){parent.postMessage({type:'lw:ready'},'*');},
    onFrame:function(fn){
      if(typeof fn!=='function')return function(){};
      listeners.push(fn);
      if(currentFrame){try{fn(currentFrame);}catch(e){}}
      return function(){var idx=listeners.indexOf(fn);if(idx!==-1)listeners.splice(idx,1);};
    },
    render:renderTemplate,
    mountTemplates:mountTemplates,
  };
})();
</script>`;

export function injectLwThemeBridgeHtml(rawHtml) {
  const html = String(rawHtml ?? '');
  if (!html || html.includes('data-rph-lw-theme-sync')) return html;
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head(?=[\s>])[^>]*>/i, tag => `${tag}\n${LW_HOST_THEME_BRIDGE_HEAD}\n`);
  }
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, tag => `${LW_HOST_THEME_BRIDGE_HEAD}\n${tag}`);
  }
  if (/<html[\s>]/i.test(html)) {
    return html.replace(/<html(?=[\s>])[^>]*>/i, tag => `${tag}\n<head>${LW_HOST_THEME_BRIDGE_HEAD}</head>\n`);
  }
  return `${LW_HOST_THEME_BRIDGE_HEAD}\n${html}`;
}

/**
 * 将单文件模板包装为独立安全 HTML 文档（供 iframe srcdoc 使用，不依赖本地试玩台 HTTP 服务）。
 */
export function buildLwTemplateSrcdoc(template) {
  const escapeClosing = tag => '<\\/' + tag.slice(2);
  const safeCss = String(template?.css ?? '').replace(/<\/style/gi, escapeClosing);
  const safeJs = String(template?.script ?? '').replace(/<\/script/gi, escapeClosing);
  const rawHtml = String(template?.html ?? '');
  if (/^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(rawHtml)) {
    let out = injectLwThemeBridgeHtml(rawHtml);
    // Slice at the final end tag: $&, $1 and friends in author code are data,
    // and a quoted closing tag inside a script is not a document boundary.
    const insert = (end, content) => {
      let at = -1;
      for (const match of out.matchAll(end)) at = match.index;
      if (at < 0) return false;
      out = out.slice(0, at) + content + out.slice(at);
      return true;
    };
    const style = `<style>${safeCss}</style>\n`, script = `<script>${safeJs}</script>\n`;
    if (safeCss.trim() && !insert(/<\/head\s*>/gi, style)) out = style + out;
    if (safeJs.trim() && !insert(/<\/body\s*>/gi, script) && !insert(/<\/html\s*>/gi, script)) out += script;
    return out;
  }
  const autoReactive = template?.reactive === true || (rawHtml.includes('<%') && !/data-lw-template/i.test(rawHtml));
  return injectLwThemeBridgeHtml(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${String(template?.title ?? 'LW Panel').replace(/</g, '&lt;')}</title>
<style>${safeCss}</style>
</head>
<body${autoReactive ? ' data-lw-template' : ''}>
${rawHtml}
<script>${safeJs}</script>
</body>
</html>`);
}

/**
 * 桌面端模型传输 → Living-World 团队引擎后端适配器。
 * - `runModel({ role, system, messages, tools, toolChoice, responseFormat, signal })`：工具与消息按 OpenAI 协议转换，控制字段交由桌面 transport 实现。
 * - `streamModel({ role, system, messages, signal })`（可选）：若桌面端已供应流式传输则直通逐字 delta；未供应时自动降级包装 `runModel` 输出。
 */
export function createDesktopTeamBackendAdapter({ runModel, streamModel = null, resolveModelSelection = null }) {
  if (typeof runModel !== 'function') {
    throw adapterError('LW_BACKEND_INVALID', '桌面端模型适配器必须提供 runModel(packet) 函数');
  }
  return Object.freeze({
    id: 'desktop-team-backend',
    ...(typeof resolveModelSelection === 'function' ? { resolveModelSelection } : {}),
    async call({ role, actorId, modelSelection, system, messages, tools, toolChoice, responseFormat, maxTokens, temperature, timeoutMs, requestId, llmRetry, callContext, signal }) {
      const fullMessages = toOpenAiMessages(system, messages);
      const hasTools = Array.isArray(tools) && tools.length > 0;
      const res = await runModel({
        role, actorId, system, messages: fullMessages, ...(modelSelection && { modelSelection }),
        ...(hasTools ? { tools: toOpenAiTools(tools), ...(toolChoice !== undefined ? { toolChoice } : {}) } : {}),
        responseFormat, maxTokens, temperature, timeoutMs, requestId, llmRetry, callContext, signal,
      });
      const toolCalls = Array.isArray(res?.tool_calls)
        ? fromOpenAiToolCalls(res.tool_calls)
        : (res?.toolCalls ?? []);
      const reasoningContent = typeof res?.reasoning_content === 'string' && res.reasoning_content.length > 0
        ? res.reasoning_content
        : (typeof res?.reasoningContent === 'string' && res.reasoningContent.length > 0 ? res.reasoningContent : undefined);
      return {
        text: String(res?.text ?? ''),
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent, reasoningContent } : {}),
        ...(res?.usage ? { usage: res.usage } : {}),
        ...(res?.finishReason ? { finishReason: res.finishReason } : {}),
      };
    },
    async *stream({ role, system, messages, llmRetry, callContext, signal, previewText }) {
      const fullMessages = toOpenAiMessages(system, messages);
      const request = { role, system, messages: fullMessages, llmRetry, callContext, signal, ...(previewText && { previewText }) };
      if (typeof streamModel === 'function') {
        for await (const evt of streamModel(request)) {
          yield evt;
        }
        return;
      }
      const res = await runModel(request);
      const text = String(res?.text ?? '');
      if (text) yield { type: 'delta', text };
      yield {
        type: 'finish',
        finishReason: res?.finishReason ?? 'stop',
        ...(res?.usage ? { usage: res.usage } : {}),
      };
    },
  });
}

export function resolvePresetFromConfig(presetOrConfig) {
  if (!presetOrConfig) return null;
  if (typeof presetOrConfig === 'string') {
    const builtin = BUILTIN_LW_PRESETS.find(p => p.id === presetOrConfig);
    return builtin ? normalizeLwPreset(builtin) : null;
  }
  // 直接兼容 desktop engineConfig.read().lwPresets 形状：{ activeId, entries, builtins }
  if (typeof presetOrConfig === 'object' && ('activeId' in presetOrConfig || Array.isArray(presetOrConfig.builtins))) {
    const activeId = presetOrConfig.activeId;
    if (!activeId) return null;
    const pool = [
      ...(Array.isArray(presetOrConfig.entries) ? presetOrConfig.entries : []),
      ...(Array.isArray(presetOrConfig.builtins) ? presetOrConfig.builtins : BUILTIN_LW_PRESETS),
    ];
    const found = pool.find(p => p && p.id === activeId);
    return found ? normalizeLwPreset(found) : null;
  }
  return normalizeLwPreset(presetOrConfig);
}

/**
 * 面向桌面端宿主（rph-0.2-living-world-host / v17-desktop-ui）的单个标准作品包会话适配器。
 * 完整支持：
 * - 多开局按 (workId, sessionId, openingId) 独立 SQLite 持久化，切换开局互不覆盖进度；
 * - 实时读取桌面端已保存的 lwPresets 并热切换生效；
 * - 标准桌面端 snapshot / send / cancel / action(lw:*) / fork / readUiAsset / readUiSrcdoc / close。
 */
export function createLwPackageHostAdapter({
  workSource,
  dataRoot = null,
  sessionId = 'main',
  openingId = null,
  backend,
  actorModelChannels,
  readActivePreset = null,
  readPersonaName = null,
  readSessionWritingPreset = null,
  narrationMode,
  lwRules,
  asyncReflections = process.env.RPH_LW_ASYNC_REFLECTIONS === '1',
  sourceRecall = process.env.RPH_LW_SOURCE_RECALL === '1',
  hotCommitments = process.env.RPH_LW_HOT_COMMITMENTS === '1',
  actorFirst = process.env.RPH_LW_ACTOR_FIRST === '1',
  livingStage = process.env.RPH_LW_LIVING_STAGE === '1',
  isolateNovelTrial = false,
  quickNovelTrial = process.env.RPH_WORKSHOP_NOVEL_QUICK === '1',
  requireFullChronicler = false,
  scheduleGoals = process.env.RPH_LW_SCHEDULE_GOALS === '1',
  earlyHistoryInputLimit = lwRules === undefined && process.env.RPH_LW_EARLY_HISTORY === '1'
    ? Number(process.env.RPH_LW_NARRATOR_INPUT_LIMIT) : undefined,
  readDifficultyOverride = null,
  customActionHandlers = null,
  startStageTurn = null,
}) {
  if (!workSource) throw adapterError('LW_WORK_REQUIRED', '必须提供 lw-work/v1 作品路径或对象');
  if (!backend?.call) throw adapterError('LW_BACKEND_REQUIRED', '必须提供合法的团队引擎 backend');

  const safeSession = safeSegment(sessionId, 'main');
  let currentOpeningId = openingId;
  let currentWork = null;
  let openingName;
  let currentFile;
  let modeOverride;
  if (narrationMode !== undefined) validateNarrationMode(narrationMode);
  let store = null;
  let engine = null;
  let activeBranchId = 'main';
  let activePresetSig = '';
  let activeRun = null; // { runId, abortController }
  let activeAssist = null; // 独立于主剧情：{ requestId, abortController, bindingEpoch }
  let bindingEpoch = 0;
  let bindingChanging = false;
  let closed = false;
  let closing = null;
  let inFlight = null;
  let beforePanelSnapshot;
  let anchorStage;

  const uiRootDir = typeof workSource === 'string'
    ? resolve(dirname(resolve(workSource)), 'ui')
    : (workSource?.sourcePath ? resolve(dirname(resolve(workSource.sourcePath)), 'ui') : null);

  function assertOpen() {
    if (closed) throw adapterError('LW_ADAPTER_CLOSED', '该 Living-World 会话适配器已关闭');
  }

  function assertWritable() {
    assertOpen();
    if (bindingChanging || closing) throw adapterError('TURN_BUSY', '存档正在切换或关闭，请稍候');
  }

  // 绑定切换需要等旧引擎排空；等待期间不能再向旧库提交新请求。
  async function runExclusive(operation) {
    assertWritable();
    if (inFlight) throw adapterError('TURN_BUSY', '当前会话正在执行另一项操作，请稍候');
    const done = Promise.withResolvers();
    inFlight = done.promise;
    try { return await operation(); }
    finally { inFlight = null; done.resolve(); }
  }

  function invalidateAssist() {
    bindingEpoch += 1;
    if (activeAssist) {
      activeAssist.abortController.abort(assistError('ASSIST_LLM_STALE', '存档绑定已改变，旧辅助调用已取消'));
      activeAssist = null;
    }
  }

  async function assistLlm({ messages, requestId = null, timeoutMs = 60_000, maxTokens, temperature, signal = null } = {}) {
    if (closed) throw assistError('LW_ADAPTER_CLOSED', '该 Living-World 会话适配器已关闭');
    if (bindingChanging || closing) throw assistError('ASSIST_LLM_STALE', '存档绑定正在切换，请在切换完成后调用');
    if (activeAssist) throw assistError('ASSIST_LLM_BUSY', '当前面板已有一个辅助调用正在进行');
    if (!Array.isArray(messages) || messages.length === 0
        || messages.some(msg => !msg || !['system', 'user', 'assistant'].includes(msg.role) || typeof msg.content !== 'string')) {
      throw assistError('ASSIST_LLM_INVALID', 'messages 必须是非空的 system、user 或 assistant 文本消息数组');
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0
        || (maxTokens !== undefined && (!Number.isInteger(maxTokens) || maxTokens <= 0))
        || (temperature !== undefined && !Number.isFinite(temperature))
        || (requestId !== null && (typeof requestId !== 'string' || !requestId.trim()))) {
      throw assistError('ASSIST_LLM_INVALID', '辅助调用参数无效');
    }
    const ac = new AbortController();
    const request = { requestId: requestId ?? randomUUID(), abortController: ac, bindingEpoch };
    activeAssist = request;
    const cancelled = assistError('ASSIST_LLM_CANCELLED', '辅助调用已取消');
    const onOuterAbort = () => ac.abort(cancelled);
    if (signal) {
      if (signal.aborted) ac.abort(cancelled);
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(ac.signal.reason);
      if (ac.signal.aborted) onAbort();
      else ac.signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => {
      ac.abort(assistError('ASSIST_LLM_TIMEOUT', '辅助模型调用超过时限'));
    }, timeoutMs);
    try {
      const result = await Promise.race([
        aborted,
        ac.signal.aborted ? aborted : backend.call({
          role: 'assist',
          messages: messages.map(({ role, content }) => ({ role, content })),
          tools: [],
          toolChoice: 'none',
          requestId: request.requestId,
          timeoutMs,
          ...(maxTokens !== undefined ? { maxTokens } : {}),
          ...(temperature !== undefined ? { temperature } : {}),
          llmRetry: { maxRetries: 0 },
          signal: ac.signal,
        }),
      ]);
      if (ac.signal.aborted) throw ac.signal.reason;
      if (closed || request.bindingEpoch !== bindingEpoch) {
        throw assistError('ASSIST_LLM_STALE', '存档绑定已改变，旧辅助调用已取消');
      }
      if (result?.finishReason === 'content_filter') throw { code: 'content_filter' };
      if (typeof result?.text !== 'string' || !result.text.trim()) throw { code: 'MODEL_EMPTY_RESPONSE' };
      return {
        requestId: request.requestId,
        text: result.text,
        ...(result.usage ? { usage: result.usage } : {}),
        ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      };
    } catch (error) {
      if (ac.signal.aborted) throw ac.signal.reason;
      throw safeAssistFailure(error);
    } finally {
      clearTimeout(timer);
      ac.signal.removeEventListener('abort', onAbort);
      signal?.removeEventListener('abort', onOuterAbort);
      if (activeAssist === request) activeAssist = null;
    }
  }

  function cancelAssistLlm({ requestId = null } = {}) {
    if (closed) throw assistError('LW_ADAPTER_CLOSED', '该 Living-World 会话适配器已关闭');
    const request = activeAssist;
    if (!request || (requestId && request.requestId !== requestId)) {
      return { ok: true, requestId, cancelled: false };
    }
    request.abortController.abort(assistError('ASSIST_LLM_CANCELLED', '辅助调用已取消'));
    activeAssist = null;
    return { ok: true, requestId: request.requestId, cancelled: true };
  }

  function executeImmediateAction({ actionId, input, expectedUiRevision = null, expectedRevision = null } = {}) {
    assertWritable();
    const declaredAction = currentWork.actions.find(action => action.id === actionId);
    if (declaredAction?.visibility === 'world_only') {
      throw adapterError('ACTION_FORBIDDEN', '该动作不向作品 UI 开放');
    }
    const result = engine.executeImmediateAction({ branchId: activeBranchId, actionId, input, expectedUiRevision, expectedRevision });
    const snap = snapshot();
    return {
      ...result,
      receipt: snap.lwFrame.pendingUiReport?.receipt ?? result.receipt,
      ledgerChanges: result.ledgerChanges.filter(change => currentWork.ledger.fields[change.key]?.visibility !== 'world_only'),
      pendingUiReport: snap.lwFrame.pendingUiReport ?? null,
      uiFrame: snap.lwFrame,
      snapshot: snap,
    };
  }

  function resolveDbFilename(compiled) {
    if (!dataRoot || dataRoot === ':memory:') return ':memory:';
    // A novel trial already owns a unique single-session directory. Repeating its UUID
    // twice more can put SQLite's WAL sidecars over the Windows path limit.
    if (isolateNovelTrial) return join(resolve(dataRoot), 'trial.sqlite');
    return lwPackageDbFilename(dataRoot, compiled.manifest.id, safeSession, compiled.opening.id, compiled.openings, requireFullChronicler);
  }

  // 使用当前开局自己的存档，不把宿主偏好混入分支世界状态或可导出的玩家帧。
  function sessionMode(file, target, choice, branch = target.getActiveBranchId()) {
    const db = file === ':memory:' ? null : openSqlite(file);
    try {
      const saved = db?.prepare("SELECT value FROM meta WHERE key='narrationMode'").get()?.value;
      if (choice === undefined) return saved === undefined ? undefined : validateNarrationMode(saved);
      const next = choice === null ? undefined : validateNarrationMode(choice);
      if (target.readForeground(target.readBranch(branch))) {
        throw adapterError('LW_RECOVERY_CONTEXT_CHANGED', '请先恢复中断的回合再切换视角');
      }
      if (next === saved && db) return next;
      if (next === undefined) db?.prepare("DELETE FROM meta WHERE key='narrationMode'").run();
      else db?.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('narrationMode',?)").run(next);
      return next;
    } finally { db?.close(); }
  }

  const getNarrationMode = () => modeOverride ?? currentWork.narrationMode;
  function setNarrationMode(choice) {
    return runExclusive(async () => {
      if (choice !== null) validateNarrationMode(choice);
      bindingChanging = true;
      try {
        await engine.flush();
        const preset = currentPreset();
        modeOverride = sessionMode(currentFile, store, choice, activeBranchId);
        rebuildEngineIfPresetChanged(true, preset);
        return getNarrationMode();
      } finally { bindingChanging = false; }
    });
  }

  const currentPreset = () => resolvePresetFromConfig(readActivePreset?.() ?? null);
  function rebuildEngineIfPresetChanged(force = false, resolved = currentPreset()) {
    const sig = JSON.stringify(resolved ?? null);
    if (!force && engine && sig === activePresetSig) return;
    activePresetSig = sig;
    const living = lwRules === 'living';
    const rules = lwRules === undefined ? { asyncReflections, sourceRecall, hotCommitments, actorFirst, earlyHistoryInputLimit }
      : { asyncReflections: living, sourceRecall: living, hotCommitments: living, actorFirst: living,
          recordingMode: living ? 'auto' : 'full' };
    engine = createLivingWorldTeamEngine({
      work: currentWork,
      openingName,
      narrationMode: getNarrationMode(),
      scenePerception: currentWork.scenePerception,
      store,
      backend: guardNarratorBackend(backend),
      actorModelChannels,
      preset: resolved,
      ...rules, isolateNovelTrial, quickNovelTrial, livingStage,
      requireFullChronicler,
      customActionHandlers,
    });
  }

  function resumeSavedRules() {
    if (lwRules !== undefined) return;
    return runExclusive(async () => {
      bindingChanging = true;
      invalidateAssist();
      try {
        await engine.flush(activeBranchId);
        currentWork = store.useClassicWork();
        lwRules = 'classic';
        rebuildEngineIfPresetChanged(true);
      } finally { bindingChanging = false; }
    });
  }

  // 只解析作者开场的显式占位符。旧档按原名读回，不把人设描述或全局偏好写进世界。
  function bindOpeningName(file, opening, anchor) {
    if (!opening.summary.includes('{{user}}') && !opening.playerOpening?.includes('{{user}}')) return;
    if (anchor) return anchor.player.name;
    const db = file === ':memory:' ? null : openSqlite(file);
    try {
      const saved = db?.prepare("SELECT value FROM meta WHERE key='openingName'").get();
      if (saved) return saved.value;
      const name = readPersonaName?.() || '你';
      db?.prepare("INSERT INTO meta(key,value) VALUES ('openingName',?)").run(name);
      return name;
    } finally { db?.close(); }
  }

  function mountOpening(targetOpeningId) {
    const compiled = compileLwWork(workSource, { openingId: targetOpeningId ?? null,
      scheduleGoals: lwRules === undefined && scheduleGoals, useDeclaredScheduleGoals: lwRules === 'living' });
    const effectiveOpeningId = compiled.opening?.id ?? compiled.openings?.[0]?.id ?? null;
    const dbFile = resolveDbFilename(compiled);
    const nextStore = createTeamStore({
      filename: dbFile,
      work: compiled,
      defaultBranchId: 'main',
      lwRules,
    });
    try {
      modeOverride = sessionMode(dbFile, nextStore, store ? undefined : narrationMode);
      openingName = bindOpeningName(dbFile, compiled.opening, nextStore.anchorWork?.anchor);
    } catch (error) { nextStore.close(); throw error; }
    currentFile = dbFile;
    if (store) {
      try { store.close(); } catch {}
    }
    currentWork = compiled;
    currentOpeningId = effectiveOpeningId;
    store = nextStore;
    activeBranchId = requireFullChronicler ? store.getActiveBranchId() : 'main';
    rebuildEngineIfPresetChanged(true);
  }

  try { mountOpening(currentOpeningId); }
  catch (error) { store?.close(); throw error; }

  function resolveActiveTemplates(workObj) {
    const explicit = workObj?.ui?.templates ?? [];
    if (explicit.length > 0) return explicit;
    if (workObj?.ui?.defaultPanel !== false) return [buildDefaultLwPanelTemplate(workObj)];
    return [];
  }

  function buildUiDescriptor(frame) {
    const primaryTpl = anchorStage?.template ?? resolveActiveTemplates(currentWork)[0] ?? null;
    const queuedOps = Array.isArray(frame?.uiState?.queuedOps) ? frame.uiState.queuedOps : [];
    if (!primaryTpl) {
      return {
        mounted: false,
        templateId: null,
        title: null,
        placement: 'none',
        mode: 'none',
        entryPath: null,
        hasHtmlSrcdoc: false,
        pendingOpsCount: queuedOps.length,
        hasPendingUiReport: Boolean(frame?.pendingUiReport),
      };
    }
    const mode = primaryTpl.entryFile ? 'entryFile' : 'srcdoc';
    const entryPath = primaryTpl.entryFile
      ? String(primaryTpl.entryFile).replace(/^ui[\\/]/i, '').replace(/\\/g, '/')
      : null;
    return {
      mounted: true,
      templateId: primaryTpl.id,
      title: primaryTpl.title,
      placement: primaryTpl.placement || 'side',
      mode,
      entryPath,
      hasHtmlSrcdoc: mode === 'srcdoc',
      pendingOpsCount: queuedOps.length,
      hasPendingUiReport: Boolean(frame?.pendingUiReport),
    };
  }

  function buildMessages(limit = 200, beforeTurn, includeOpening = true) {
    const openingText = currentWork.opening?.playerOpening
      || currentWork.opening?.summary
      || currentWork.library.world.opening?.playerOpening
      || currentWork.library.world.opening?.summary
      || '';
    const messages = [];
    if (includeOpening && openingText) {
      const text = openingName ? openingText.replaceAll('{{user}}', () => openingName) : openingText;
      messages.push({ messageId: 'opening', role: 'assistant', text, turnNumber: 0 });
    }
    const turns = store.readStoryTurns({ branchId: activeBranchId, limit, beforeTurn });
    for (const t of turns) {
      if (t.inputText) {
        messages.push({
          messageId: `turn-${t.turnNumber}-user`,
          ...(t.hiddenFromContext && { hiddenFromContext: true }),
          ...(requireFullChronicler ? { turnId: t.turnId } : {}),
          role: 'user',
          text: t.inputText,
          turnNumber: t.turnNumber,
        });
      }
      if (t.narrativeText) {
        messages.push({
          messageId: `turn-${t.turnNumber}-ai`,
          ...(t.hiddenFromContext && { hiddenFromContext: true }),
          ...(requireFullChronicler ? { turnId: t.turnId } : {}),
          role: 'assistant',
          text: t.narrativeText,
          turnNumber: t.turnNumber,
        });
      }
    }
    return messages;
  }

  function readCurrentTurnCount() {
    const latest = store.readRecentTurns({ branchId: activeBranchId, limit: 1 }).at(-1);
    return Number(latest?.turnNumber ?? 0);
  }

  function snapshot({ beforeVision = false } = {}) {
    assertOpen();
    if (beforeVision && (bindingChanging || closing || inFlight)) {
      throw adapterError('LW_TURN_MISMATCH', '存档正在切换或更新，请核对当前楼层后再发送图片。');
    }
    beforePanelSnapshot?.({ store, engine, work: currentWork, activeBranchId });
    const branch = store.readBranch(activeBranchId);
    const receipt = requireFullChronicler ? store.readChroniclerState({ branchId: activeBranchId }) : null;
    const lwRecovery = !activeRun && recoveryView(store.readForeground(branch));
    const turnCount = requireFullChronicler ? (receipt?.turnNumber ?? 0) : readCurrentTurnCount();
    const frame = engine.readUiFrame(activeBranchId);
    // UI-only writes advance the binding without advancing the story branch.
    // The SDK and built-in controls must submit the same next precondition.
    if (frame.binding?.uiRevision != null) frame.uiRevision = frame.binding.uiRevision;
    // 即时动作的内部回执可含幕后硬账；公开面板只得到动作确认。旧受信 UI 保存报告保持原合同。
    const immediateReceipt = [...(branch.state.pendingUiReceipts ?? [])].reverse()
      .find(receipt => receipt.actionId && isDeepStrictEqual(receipt.report, branch.state.pendingUiReport));
    if (immediateReceipt) {
      const declaredAction = currentWork.actions.find(action => action.id === immediateReceipt.actionId);
      if (declaredAction?.visibility === 'world_only') {
        delete frame.pendingUiReport;
      } else if (immediateReceipt.changes.some(change => currentWork.ledger.fields[change.key]?.visibility === 'world_only')) {
        frame.pendingUiReport = { actionId: immediateReceipt.actionId, receipt: `动作「${declaredAction.title}」已完成` };
      }
    }
    return {
      runtimeId: 'cooperative-rp-runtime',
      protocol: currentWork.format,
      workId: currentWork.manifest.id,
      title: currentWork.manifest.title,
      sessionId: safeSession,
      ...(lwRules !== undefined ? { lwRules } : {}),
      branchId: activeBranchId,
      revision: String(branch.revision),
      turnCount,
      ...(lwRecovery ? { lwRecovery } : {}),
      ...(receipt ? { lwChronicler: { ...receipt, messageId: `turn-${turnCount}-ai`,
        ...(receipt.status === 'failed' && engine.chroniclerPending(activeBranchId) ? { status: 'pending' } : {}) } } : {}),
      opening: currentWork.opening ? { id: currentWork.opening.id, label: currentWork.opening.label } : null,
      openings: currentWork.openings.map(o => ({ id: o.id, label: o.label })),
      messages: buildMessages(),
      generation: {
        state: activeRun ? 'running' : 'idle',
        runId: activeRun?.runId ?? null,
      },
      lwUi: buildUiDescriptor(frame),
      lwFrame: frame,
    };
  }

  async function send({
    text = '',
    lwRecoveryId, routeBinding, prepareRoute,
    lwVisionTarget = null,
    uiAction = null,
    uiCommit = null,
    difficultyMode = undefined,
    trainerDirectives = undefined,
    onDelta = null,
    onEvent = null,
    signal = null,
    runId = null,
  } = {}) {
    assertOpen();
    if (activeRun) throw adapterError('TURN_BUSY', '当前会话正在生成回复，请稍候');
    if (runId && store.hasSubmission(activeBranchId, runId))
      throw adapterError('REQUEST_ALREADY_COMMITTED', '该请求已提交，请按原请求读取结果。');
    // 已由 runExclusive 占住本会话；准备期间发生的切档或推进不能把旧输入交给另一楼。
    if (lwVisionTarget) {
      const current = store.readChroniclerState({ branchId: activeBranchId });
      if (lwVisionTarget.workId !== currentWork.manifest.id || lwVisionTarget.sessionId !== safeSession
        || lwVisionTarget.openingId !== currentOpeningId || lwVisionTarget.branchId !== activeBranchId
        || lwVisionTarget.turnCount !== (current?.turnNumber ?? 0) || lwVisionTarget.turnId !== (current?.turnId ?? null)) {
        throw adapterError('LW_TURN_MISMATCH', '准备期间存档或楼层已改变，输入未发出。请核对当前楼层。');
      }
    }
    // 普通发送与面板动作共用此入口；没有显式覆盖时由本轮引擎选择预设或存档档位。
    const turnDifficulty = difficultyMode ?? readDifficultyOverride?.(store, activeBranchId);

    const ac = new AbortController();
    const onOuterAbort = () => ac.abort();
    if (signal) {
      if (signal.aborted) ac.abort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const effectiveRunId = runId || randomUUID();
    activeRun = { runId: effectiveRunId, abortController: ac };
    const stage = startStageTurn?.(effectiveRunId);
    try {
      if (prepareRoute) routeBinding = await prepareRoute();
      ac.signal.throwIfAborted();
      const preset = currentPreset();
      if (JSON.stringify(preset ?? null) !== activePresetSig) {
        await engine.flush();
        rebuildEngineIfPresetChanged(false, currentPreset());
      }
      const sessionWritingPreset = readSessionWritingPreset && await readSessionWritingPreset(currentWork.opening.id, activeBranchId, currentWork);
      ac.signal.throwIfAborted();
      const turn = await engine.play({
        submitRequestId: runId, branchId: activeBranchId,
        lwRecoveryId, routeBinding,
        sessionWritingPreset,
        inputText: String(text ?? ''),
        uiAction: uiAction ?? undefined,
        uiCommit: uiCommit ?? undefined,
        ...(turnDifficulty !== undefined ? { difficultyMode: turnDifficulty } : {}),
        ...(Array.isArray(trainerDirectives) && trainerDirectives.length ? { trainerDirectives } : {}),
        onDelta: stage ? chunk => { stage.delta(chunk.text); onDelta?.(chunk); } : onDelta ?? undefined,
        onEvent: stage ? event => {
          if (event.type === 'narrative.replaced') stage.replace(event.text);
          onEvent?.(event);
        } : onEvent ?? undefined,
        signal: ac.signal,
      });
      const result = {
        runId: effectiveRunId,
        turnId: turn.turnId,
        turnNumber: turn.turnNumber,
        text: turn.text,
        snapshot: snapshot(),
        ...(turn.playerView && { playerView: turn.playerView }),
        chronicler: turn.chronicler,
      };
      stage?.finish(result);
      return result;
    } catch (error) {
      stage?.fail(ac.signal.aborted || error.name === 'AbortError');
      throw error;
    } finally {
      if (signal) signal.removeEventListener('abort', onOuterAbort);
      activeRun = null;
    }
  }

  function cancel({ runId = null } = {}) {
    assertOpen();
    if (activeRun && (!runId || activeRun.runId === runId)) {
      activeRun.abortController.abort();
    }
    return snapshot();
  }

  async function action({ actionId, payload = {}, onDelta = null, onEvent = null, signal = null } = {}) {
    if (actionId === 'lw:llmAssist') {
      const epoch = bindingEpoch;
      const result = await assistLlm({ ...payload, signal: signal ?? payload?.signal });
      if (closed || epoch !== bindingEpoch) {
        throw assistError('ASSIST_LLM_STALE', '存档绑定已改变，旧辅助调用已取消');
      }
      return { ok: true, actionId, ...result, snapshot: snapshot() };
    }
    if (actionId === 'lw:llmCancel') {
      return { ...cancelAssistLlm(payload), actionId, snapshot: snapshot() };
    }
    assertWritable();
    if (actionId === 'lw:saveUiState') {
      const saved = engine.saveUiState({
        branchId: activeBranchId,
        patch: payload?.patch ?? null,
        replace: Boolean(payload?.replace),
        ledgerChanges: payload?.ledgerChanges ?? null,
        pendingReport: payload?.pendingReport,
        receiptId: payload?.receiptId ?? null,
        expectedUiRevision: payload?.expectedUiRevision ?? null,
        expectedRevision: payload?.expectedRevision ?? null,
      });
      return {
        ok: true,
        actionId,
        uiRevision: saved.uiRevision,
        ledgerChanges: saved.ledgerChanges,
        receiptId: saved.receiptId ?? null,
        snapshot: snapshot(),
      };
    }
    if (actionId === 'lw:runImmediateAction') {
      return { ...executeImmediateAction(payload), actionId };
    }
    if (actionId === 'lw:triggerAction') {
      const res = await send({
        text: payload?.inputText ?? '',
        uiAction: { actionId: payload?.actionId, input: payload?.input },
        onDelta,
        onEvent,
        signal,
      });
      return { ok: true, actionId, ...res };
    }
    if (actionId === 'lw:commitTurn') {
      const res = await send({
        text: payload?.inputText ?? '',
        uiCommit: payload?.uiCommit ?? null,
        uiAction: payload?.uiAction ?? null,
        onDelta,
        onEvent,
        signal,
      });
      return { ok: true, actionId, ...res };
    }
    if (actionId === 'lw:switchOpening') {
      if (activeRun) throw adapterError('TURN_BUSY', '回复生成中无法切换开局');
      const targetId = String(payload?.openingId ?? '').trim();
      if (!targetId || !currentWork.openings.some(o => o.id === targetId)) {
        throw adapterError('LW_OPENING_INVALID', `未找到指定开局：${targetId}`);
      }
      bindingChanging = true;
      invalidateAssist();
      try {
        await engine.flush(activeBranchId);
        mountOpening(targetId);
        return { ok: true, actionId, openingId: targetId, snapshot: snapshot() };
      } finally {
        bindingChanging = false;
      }
    }
    if (actionId === 'lw:rebirth') {
      if (activeRun) throw adapterError('TURN_BUSY', '回复生成中无法轮回重置');
      bindingChanging = true;
      invalidateAssist();
      try {
        await engine.flush(activeBranchId);
        const res = store.rebirth({ branchId: activeBranchId });
        return {
          ok: true,
          actionId,
          cycle: res.cycle,
          retainedFacts: res.retainedFacts,
          snapshot: snapshot(),
        };
      } finally {
        bindingChanging = false;
      }
    }
    throw adapterError('LW_ACTION_UNSUPPORTED', `不支持的 Living-World 动作：${String(actionId)}`);
  }

  async function fork({ fromTurnNumber = null, targetBranchId = null, prepareCollections } = {}) {
    assertOpen();
    if (activeRun) throw adapterError('TURN_BUSY', '回复生成中无法分叉');
    bindingChanging = true;
    invalidateAssist();
    try {
      await engine.flush(activeBranchId);
      const turnNumber = fromTurnNumber == null ? readCurrentTurnCount() : Number(fromTurnNumber);
      const newBranchId = safeSegment(targetBranchId || `branch-${randomUUID().slice(0, 8)}`, 'branch');
      // The optional sidecar records its intent only inside the exclusive
      // section, after flush. No asynchronous gap between the two commits.
      const reconcile = prepareCollections?.({ from: activeBranchId, branchId: newBranchId, turn: turnNumber });
      let forked;
      try {
        forked = store.branchFromTurn({
          fromBranchId: activeBranchId,
          turnNumber,
          newBranchId,
          activate: requireFullChronicler,
        });
        activeBranchId = forked.branchId;
      } finally { reconcile?.(); }
      return {
        branchId: forked.branchId,
        inheritedTurns: forked.inheritedTurns,
        snapshot: snapshot(),
      };
    } finally {
      bindingChanging = false;
    }
  }

  function readUiSrcdoc(templateId = null) {
    assertOpen();
    if (anchorStage) return null;
    const templates = resolveActiveTemplates(currentWork);
    const tpl = templateId ? templates.find(t => t.id === templateId) : templates[0];
    if (!tpl || tpl.entryFile) return null;
    return buildLwTemplateSrcdoc(tpl);
  }

  /**
   * 严格限制在作品包 ui/ 目录内的静态资源读取器（防路径穿越、防越权读包外文件、白名单 MIME）。
   */
  function readUiAsset(relPath, { stage = false } = {}) {
    assertOpen();
    const alias = anchorStage?.aliases && Object.hasOwn(anchorStage.aliases, relPath) ? anchorStage.aliases[relPath] : null;
    const directory = anchorStage ? stage && anchorStage.files.includes(alias ?? relPath) && anchorStage.root : uiRootDir;
    if (!directory || !existsSync(directory)) {
      throw adapterError('LW_UI_ASSET_NOT_FOUND', '当前作品包未包含静态 UI 资源目录');
    }
    const raw = String(alias ?? relPath ?? '');
    if (!raw || raw.includes('\0') || raw.startsWith('/') || raw.startsWith('\\') || isAbsolute(raw) || raw.includes('..') || /^[A-Za-z]:/.test(raw)) {
      throw adapterError('LW_UI_ASSET_FORBIDDEN', '非法 UI 资源路径');
    }
    const realRoot = realpathSync(directory);
    const candidate = resolve(realRoot, raw);
    if (candidate !== realRoot && !candidate.startsWith(realRoot + sep)) {
      throw adapterError('LW_UI_ASSET_FORBIDDEN', '禁止越界访问作品 UI 目录之外的文件');
    }
    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      throw adapterError('LW_UI_ASSET_NOT_FOUND', `未找到 UI 资源：${raw}`);
    }
    const realFile = realpathSync(candidate);
    if (realFile !== realRoot && !realFile.startsWith(realRoot + sep)) {
      throw adapterError('LW_UI_ASSET_FORBIDDEN', '禁止通过符号链接访问 UI 目录之外的文件');
    }
    const ext = extname(realFile).toLowerCase();
    const contentType = SAFE_MIME_BY_EXT[ext];
    if (!contentType) {
      throw adapterError('LW_UI_ASSET_FORBIDDEN', `不支持的 UI 静态资源扩展名：${ext || '(none)'}`);
    }
    if (stage && statSync(realFile).size > 8 * 1024 * 1024) {
      throw adapterError('LW_UI_ASSET_FORBIDDEN', '舞台大媒体须使用独立媒体租约');
    }
    const original = readFileSync(realFile);
    const rawBytes = !alias && anchorStage?.workId === dossierStage.workId ? adaptDossierAsset(raw, original) : original;
    const bytes = !stage && (ext === '.html' || ext === '.htm')
      ? Buffer.from(injectLwThemeBridgeHtml(rawBytes.toString('utf8')), 'utf8')
      : rawBytes;
    return {
      contentType,
      bytes,
      path: raw.replace(/\\/g, '/'),
    };
  }

  async function flush() {
    if (!closed && engine) await engine.flush();
  }

  function switchBranch(options) {
    return runExclusive(async () => {
      if (!requireFullChronicler) throw adapterError('PLAY_OPERATION_UNSUPPORTED', '需要正式存档');
      if (options.openingId !== currentWork.opening.id || options.branchId !== activeBranchId)
        throw adapterError('LW_TURN_MISMATCH', '分支或开局已变化');
      if (engine.chroniclerPending(activeBranchId)) throw adapterError('TURN_BUSY', '场记尚未完成');
      bindingChanging = true;
      try {
        await engine.flush(activeBranchId);
        store.activateBranch(options);
        activeBranchId = options.targetBranchId;
        invalidateAssist();
        return snapshot();
      } finally { bindingChanging = false; }
    });
  }

  function changeContext(method, options) {
    return runExclusive(async () => {
      if (options?.branchId !== activeBranchId) throw adapterError('LW_BRANCH_MISMATCH', '请刷新当前分支');
      const expectedRevision = options.expectedRevision;
      if (!/^(0|[1-9]\d*)$/.test(String(expectedRevision)) || !['string', 'number'].includes(typeof expectedRevision))
        throw adapterError('LW_CONTEXT_INPUT', '请指定当前修订');
      await engine.flush(activeBranchId);
      const receipt = await engine[method]({ ...options, expectedRevision: Number(expectedRevision) });
      if (receipt.changed) invalidateAssist();
      return { ...receipt, revision: String(receipt.revision) };
    });
  }

  function rerunStage(options, rewrite) {
    if (requireFullChronicler && engine.chroniclerPending(activeBranchId)) {
      throw adapterError('LW_CHRONICLER_BUSY', '场记仍在运行，请等待这次结果，勿重复提交。');
    }
    const request = { ...options, branchId: activeBranchId };
    return rewrite ? engine.rewriteLastNarrative(request) : engine.retryChronicler(request);
  }

  function close() {
    closing ??= (async () => {
      bindingChanging = true;
      invalidateAssist();
      activeRun?.abortController.abort();
      await inFlight;
      try { await engine?.flush(); }
      finally { closed = true; store?.close(); }
    })();
    return closing;
  }

  return Object.freeze({
    snapshot,
    resumeSavedRules,
    getNarrationMode, setNarrationMode,
    getActorModelOverrides: () => engine.getActorModelOverrides(activeBranchId),
    setActorModelOverrides: options => changeContext('setActorModelOverrides', options),
    setTurnHiddenFromContext: options => changeContext('setTurnHiddenFromContext', options),
    readStoryMessages: () => buildMessages(-1),
    readStoryWindow: (start, end) => buildMessages(end - Math.max(1, start), end, start === 0)
      .map(({ turnId, ...message }) => message),
    send: options => runExclusive(() => send(options)),
    cancel,
    action: options => ['lw:llmAssist', 'lw:llmCancel', 'lw:saveUiState', 'lw:runImmediateAction'].includes(options?.actionId)
      ? action(options) : runExclusive(() => action(options)),
    executeImmediateAction,
    assistLlm,
    cancelAssistLlm,
    fork: options => runExclusive(() => fork(options)),
    listBranches() {
      assertOpen();
      const branches = store.listBranches();
      return { branchId: activeBranchId, revision: branches.find(row => row.branchId === activeBranchId).revision, branches };
    },
    switchBranch,
    flush,
    close,
    readUiSrcdoc,
    readUiAsset,
    bindAnchorStage(pkg) {
      if (isolateNovelTrial || !supportsAnchorStage(pkg, store.anchorWork)) throw adapterError('LW_STAGE_INVALID', '该底本未获舞台授权');
      anchorStage = pkg.stage.anchorStage;
    },
    bindPanelSnapshot(sync) { beforePanelSnapshot = sync; },
    readRuntimeHandles: () => ({ store, engine, work: currentWork, lwRules, activeBranchId, busy: !!(inFlight || bindingChanging || closing) }),
    waitForChronicler: () => engine.waitForChronicler(activeBranchId),
    retryChronicler: (options = {}) => runExclusive(() => rerunStage(options, false)),
    rewriteLastNarrative: (options = {}) => runExclusive(() => rerunStage(options, true)),
  });
}
