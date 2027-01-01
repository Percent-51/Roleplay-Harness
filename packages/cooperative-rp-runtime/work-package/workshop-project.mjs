// SPDX-License-Identifier: AGPL-3.0
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { copyFile, link, lstat, mkdir, mkdtempDisposable, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, toNamespacedPath } from 'node:path';
import { relativeId } from '../../compatibility/safe-zip-reader.mjs';
import { buildUpgradedLwHudTemplate } from './upgraded-hud.mjs';
import { compileLwWork } from './schema.mjs';
import { lintLwWork } from './linter.mjs';
import { describeStage } from './stage-session.mjs';
import { validateComposer } from './sdk-v2-protocol.mjs';
import { inspectRphDirectory, inspectRphPackage, packRphPackage, PACKAGE_LIMITS } from './rph-package-container.mjs';

const configPath = 'ui/ui-config.json';
const source = /^ui\/(?!\.host\/).+\.(?:html|css|m?js)$/i;
const json = value => JSON.stringify(value, null, 2) + '\n';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function check(ok, message, code = 'WORKSHOP_PROJECT_INPUT') {
  if (!ok) throw Object.assign(new Error(message), { code });
}
// A file revision is a compare-and-swap precondition shared by both editors.
const revisionOf = bytes => createHash('sha256').update(bytes).digest('hex');
const queues = new Map();
function serialize(root, run) {
  const key = process.platform === 'win32' ? root.toUpperCase() : root;
  const task = (queues.get(key) ?? Promise.resolve()).then(run);
  const tail = task.catch(() => {});
  queues.set(key,tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return task;
}
async function checkedFile(root, name) {
  let path = root;
  for (const part of relativeId(name).split('/')) {
    path = join(path,part);
    const stat = await lstat(path);
    check(!stat.isSymbolicLink(), '工程文件不接受符号链接', 'ZIP_PATH');
  }
  const stat = await lstat(path);
  check(stat.isFile() && stat.size <= PACKAGE_LIMITS.maxText, '需要有效的工程文本文件', 'PACKAGE_LIMIT');
  return path;
}
function merge(base, patch) {
  const next = { ...base };
  for (const [key,value] of Object.entries(patch)) {
    check(!['__proto__','prototype','constructor'].includes(key), '配置键无效');
    if (value === null) delete next[key];
    else next[key] = object(value) ? merge(object(next[key]) ? next[key] : {}, value) : value;
  }
  return next;
}
function checkJsonObject(value) {
  check(object(value) && isDeepStrictEqual(value, JSON.parse(json(value))), '配置须为无损 JSON 对象');
}
function checkConfig(value) {
  checkJsonObject(value);
  if (value.hostComposer !== undefined) validateComposer(value.hostComposer);
  return value;
}

export async function openWorkshopProject({ sourceDir }) {
  const root = await realpath(sourceDir);
  async function read(name) {
    check(name === configPath || source.test(name), '仅支持 UI 配置和 HTML、CSS、JS 源码');
    const path = await checkedFile(root, name);
    const bytes = await readFile(path);
    const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    const base = { name, revision:revisionOf(bytes) };
    return name === configPath ? { ...base,config:checkConfig(JSON.parse(text)) } : { ...base,text };
  }
  function save(name, expectedRevision, build) {
    return serialize(root,async () => {
      const previous = await read(name);
      check(previous.revision === expectedRevision, '文件已更新，请重新读取后合并', 'WORKSHOP_FILE_CONFLICT');
      const text = build(previous);
      check(typeof text === 'string' && text.isWellFormed() && Buffer.byteLength(text) <= PACKAGE_LIMITS.maxText, '文本无效或超过单文件上限');
      const dest = await checkedFile(root,name);
      await using staging = await mkdtempDisposable(toNamespacedPath(join(dirname(dest),'.edit-')));
      const temporary = join(staging.path,'next');
      await writeFile(temporary, text, {flag:'wx'});
      check((await read(name)).revision === expectedRevision, '文件已被其他编辑器更新', 'WORKSHOP_FILE_CONFLICT');
      await rename(temporary,dest);
      return read(name);
    });
  }
  return Object.freeze({
    async listSources() { return (await inspectRphDirectory(root)).filter(row => source.test(row.name)); },
    readConfig: () => read(configPath),
    patchConfig: ({expectedRevision,patch}) => save(configPath,expectedRevision,({config}) => {
      checkJsonObject(patch);
      return json(checkConfig(merge(config,patch)));
    }),
    readSource: name => { check(name !== configPath, '配置须用 readConfig 读取'); return read(name); },
    saveSource: ({name,expectedRevision,text}) => save(name,expectedRevision,() => {
      check(name !== configPath, '配置须用 patchConfig 修改'); return text;
    }),
  });
}

// The scaffold consumes the author's existing world; it does not generate a plot.
const html = hud => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="./stage.css"><script type="module" src="./stage.mjs"></script></head>
<body><main><h1 data-edit-id="title"></h1><article aria-live="polite"></article><button disabled>回应</button>${hud?.html ?? ''}</main></body></html>
`;
const css = `:root { color-scheme:light dark }
:root[data-theme=dark] { color-scheme:dark }
:root[data-theme=light] { color-scheme:light }
body { margin:0; color:CanvasText; background:Canvas; padding:var(--rph-safe-top,0px) var(--rph-safe-right,0px) calc(var(--rph-ime-offset,0px) + var(--rph-safe-bottom,0px)) var(--rph-safe-left,0px) }
main { margin:auto; max-width:36em; padding:clamp(1rem,6vw,4rem); overflow-wrap:anywhere }
article { white-space:pre-wrap; font:1.125rem/1.9 serif }
button { margin-top:2rem; min-height:44px; padding:0 1.5rem; font:inherit }
`;
const js = hud => `import { createStageClient } from './.host/sdk-v2.mjs';
${'import'} config from './ui-config.json' with { type:'json' };
const story = document.querySelector('article'), button = document.querySelector('button');
document.querySelector('h1').textContent = config.title;
let client, last = config.intro ?? '';
story.textContent = last;
addEventListener('message', ({source, data, ports}) => {
  if (source !== parent || !data) return;
  if (data.type === 'rph:theme-mode') document.documentElement.dataset.theme = data.themeMode;
  if (data.type === 'rph:viewport') for (const [key,value] of Object.entries(data.vars ?? {})) {
    if (/^--rph-(safe-(top|bottom|left|right)|ime-offset)$/.test(key) && /^\\d+(?:\\.\\d+)?px$/.test(value)) document.documentElement.style.setProperty(key,value);
  }
  const frame = data.frame ?? data;
  if (client || frame.type !== 'lw:frame' || frame.version !== 2 || !ports[0]) return;
  client = window.RPH_LW = createStageClient(ports[0], frame);
${hud ? '  ' + hud.script + '\n' : ''}  button.disabled = !client.getCapabilities().input;
  button.onclick = () => client.input.open().catch(() => { button.textContent = '暂时无法打开输入框'; });
  client.subscribe(event => {
    if (event.type === 'frame.updated' && event.latestNarrative) story.textContent = last = event.latestNarrative;
    if (event.type === 'turn.started') story.textContent = '';
    if (event.type === 'narrative.delta') story.append(event.text);
    if (event.type === 'narrative.replaced') story.textContent = event.text;
    if (event.type === 'turn.committed') story.textContent = last = event.text;
    if (event.type === 'turn.cancelled' || event.type === 'turn.failed') story.textContent = last;
  });
});
addEventListener('pagehide', () => client?.close(), {once:true});
parent.postMessage({type:'lw:ready',version:2}, '*');
`;

export async function scaffoldWorkshopProject({ sourceDir, work, config = {}, placement = 'stage' }) {
  check(object(work) && ['stage','side','floating'].includes(placement), '请选择作品及展示位置');
  let hud;
  if (work.ui?.templates?.length || work.ui?.uiTemplates?.length) {
    const name = work.characters?.fixed?.[0]?.name, fields = work.ledger?.fields;
    check(!work.ui.uiTemplates && (work.ui.sdkVersion ?? 1) === 1 && typeof name === 'string' && object(fields) &&
      isDeepStrictEqual(work.ui.templates, [buildUpgradedLwHudTemplate(name, fields)]),
      '已有作者模板，请直接打开工程，不要重新生成');
    hud = buildUpgradedLwHudTemplate(name, fields, true);
  }
  const settings = { title:work.manifest?.title ?? work.world?.title, hostComposer:work.ui?.hostComposer ?? 'docked', ...checkConfig(config) };
  if (hud) {
    settings.readOnlyHud = true;
    if (settings.intro === undefined && work.openings?.length === 1) settings.intro = work.openings[0].playerOpening;
  }
  const draft = { ...work, ui:{ ...work.ui, sdkVersion:2, hostComposer:settings.hostComposer,
    templates:[{id:'index', title:settings.title, placement, entryFile:'ui/index.html'}] } };
  check(typeof settings.title === 'string' && settings.title.trim(), '请填写舞台标题');
  const target = resolve(sourceDir);
  await using staging = await mkdtempDisposable(toNamespacedPath(join(dirname(target),'.scaffold-')));
  const tree = join(staging.path,'project');
  await mkdir(join(tree,'ui'),{recursive:true});
  for (const [name,value] of Object.entries({'work.json':json(draft), [configPath]:json(settings),
    'ui/index.html':html(hud),
    'ui/stage.css':hud ? css + hud.css + '\n' : css,
    'ui/stage.mjs':js(hud)})) await writeFile(join(tree,name),value,{flag:'wx'});
  // Never replace an existing project, even if the directory is empty.
  check(!(await lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; })), '目标工程已存在', 'WORKSHOP_PROJECT_EXISTS');
  await rename(tree,target);
  return openWorkshopProject({sourceDir:target});
}

export async function exportWorkshopProject({sourceDir,output,cover,limits}) {
  const root = await realpath(sourceDir), dir = await realpath(dirname(resolve(output)));
  const rel = relative(root,dir);
  check(isAbsolute(rel) || rel === '..' || /^\.\.[/\\]/.test(rel), '输出必须位于工程目录之外');
  const ext = extname(output).toLowerCase();
  check(ext === '.rphpack' || ext === '.png' && cover, '导出单 PNG 必须选择独立封面');
  return serialize(root,async () => {
    // One private snapshot for compilation and publication, including large binary files.
    await using temp = await mkdtempDisposable(toNamespacedPath(join(dir,'.workshop-')));
    const snapshot = join(temp.path,'tree');
    const rows = await inspectRphDirectory(root,limits);
    for (const {name} of rows) {
      const dest = join(snapshot,name);
      await mkdir(dirname(dest),{recursive:true});
      await copyFile(join(root,name),dest);
    }
    const path = join(snapshot,'work.json');
    const first = compileLwWork(path);
    // Installation uses the manifest ID as a portable save-directory segment.
    check(/^[\p{L}\p{N}_~-][\p{L}\p{N}_.~-]*$/u.test(first.manifest.id), '作品标识不符合安装要求', 'LW_WORK_INVALID');
    relativeId(first.manifest.id);
    const warnings = [];
    for (const {id} of first.openings) {
      const compiled = id === first.opening.id ? first : compileLwWork(path,{openingId:id});
      const report = lintLwWork(compiled);
      if (!report.ok) throw Object.assign(new Error('请先修复作品体检错误'), {code:'WORKSHOP_LINT',openingId:id,issues:report.errors});
      warnings.push(...report.warnings.map(row => ({...row,openingId:id})));
    }
    check(first.ui.sdkVersion === 2, '请选择 SDK v2 工程');
    checkConfig(JSON.parse(await readFile(await checkedFile(snapshot,configPath),'utf8')));
    describeStage(path,first.ui);
    const staged = join(temp.path,'verified' + ext);
    const packed = await packRphPackage({sourceDir:snapshot,output:staged,cover,limits});
    const inspected = await inspectRphPackage(staged,{limits});
    check(packed.packageRevision === inspected.packageRevision, '导出修订与读回结果不一致', 'PACKAGE_REVISION');
    await link(staged,output);
    return {...inspected,workId:first.manifest.id,openings:first.openings.length,warnings};
  });
}
