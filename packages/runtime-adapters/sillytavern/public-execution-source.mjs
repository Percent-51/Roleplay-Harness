// SPDX-License-Identifier: AGPL-3.0
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ST_FIXED_EXECUTION_CONTRACT, stFixedExecutionProfileFromOptions } from './fixed-execution-config.mjs';

export const PUBLIC_EDITION = 'st-public-agpl@1';
export const PUBLIC_PROFILE = Object.freeze(stFixedExecutionProfileFromOptions({}));
export const PUBLIC_RUNTIME = Object.freeze({ id:'sillytavern', version:'1.19.0', license:'AGPL-3.0' });
export const MANAGED = '/__managed/unified-execution/';
export const PORT_FILE = 'public-native-ports-v1.mjs';
export const PUBLIC_LICENSE = Object.freeze({ name:'SillyTavern 1.19.0', license:'AGPL-3.0', file:'licenses/SillyTavern-AGPL-3.0.txt' });
const modules = ['boot','document','native-bridge','runtime-bootstrap','unified-browser-runtime','unified-play',
  'unified-native-binding','unified-save-verifier','unified-rpc','unified-work-renderer','message-identity',
  'group-product-cumulative-identity','helper-write-settlement','unified-native-content-portal',
  'unified-native-content-assets','unified-native-direct-action-gate','unified-native-content-presentation',
  'unified-message-actions','unified-native-fork','fixed-execution-browser-initializer'];
const stock = ['script.js','scripts/chats.js','scripts/reasoning.js','scripts/openai.js','scripts/slash-commands.js','scripts/bookmarks.js'];
const external = new Set(['st-context','utils','world-info','popup','slash-commands/SlashCommandParser'].map(name=>`/scripts/${name}.js`));
export const PUBLIC_ROUTES = Object.freeze([
  {url:'/',scope:'view',file:'resources/index.html'},
  ...stock.map(name=>({url:'/'+name,scope:'unified',file:'resources/'+name})),
  ...[...modules.map(name=>name+'.mjs'),'work.html',PORT_FILE].map(name=>({url:MANAGED+name,scope:'managed',file:'resources/managed/'+name})),
].map(Object.freeze));
const routes = new Set(PUBLIC_ROUTES.map(r=>r.url));
const invalid = () => Object.assign(new Error('公开版固定执行源与受信供应清单不一致'),{code:'ST_PUBLIC_SOURCE_DRIFT'});
export function requirePublic(ok) { if (!ok) throw invalid(); }

// Stock ST can discover extensions outside the fixed overlay. Do not silently
// activate a private installation in the public edition or delete user files.
export async function checkPublicExtensionRoots(distributionRoot, dataRoot) {
  const roots = [join(distributionRoot, 'public/scripts/extensions/third-party')];
  if (dataRoot) roots.push(join(dataRoot, 'default-user/extensions'));
  for (const root of roots) {
    const stat = await lstat(root).catch(cause => {
      if (cause.code !== 'ENOENT') throw cause;
    });
    if (!stat) continue;
    requirePublic(stat.isDirectory());
    const entries = await readdir(root, { withFileTypes: true });
    requirePublic(entries.every(entry => entry.isFile() && entry.name === '.gitkeep'));
  }
}

// Bind the installed bytes (including the route table) to the build receipt.
// A manifest beside the payload is not itself a trusted receipt.
export function publicIntegrity(files) {
  const digest = createHash('sha384');
  for (const [name,bytes] of files) digest.update(JSON.stringify([name,bytes.length])).update(bytes);
  return digest.digest('hex');
}
export function checkPublicImport(edge) {
  requirePublic(routes.has(edge?.from) && edge.from.startsWith(MANAGED) &&
    (routes.has(edge.resolved) || external.has(edge.resolved)) &&
    (edge.specifier===edge.resolved || (edge.resolved.startsWith(MANAGED) && './'+edge.resolved.slice(MANAGED.length)===edge.specifier)));
}
export function validatePublicManifest(m) {
  requirePublic(m?.edition===PUBLIC_EDITION && m.contract===ST_FIXED_EXECUTION_CONTRACT &&
    isDeepStrictEqual(m.profile,PUBLIC_PROFILE) && isDeepStrictEqual(m.runtime,PUBLIC_RUNTIME) &&
    m.nativeForkRevision==='st-native-fork-merge@1' && Array.isArray(m.inventory) && m.inventory.length===routes.size &&
    Array.isArray(m.licenses) && m.licenses.length===1 && Array.isArray(m.importClosure));
  const [license] = m.licenses;
  requirePublic(license?.bytes>0 && isDeepStrictEqual(license,{...PUBLIC_LICENSE,bytes:license.bytes}));
  for (const [index,route] of PUBLIC_ROUTES.entries()) {
    const item=m.inventory[index];
    requirePublic(item?.url===route.url && item.file===route.file && item.scope===route.scope && item.status===200 &&
      item.noQuery===false && Number.isSafeInteger(item.bytes) && item.bytes>0);
  }
  m.importClosure.forEach(checkPublicImport);
  requirePublic(m.importClosure.some(edge=>edge.from===MANAGED+'runtime-bootstrap.mjs' && edge.resolved===MANAGED+PORT_FILE));
}

export async function readPublicExecutionResources({ fixedExecutionSource: source }) {
  requirePublic(source?.edition===PUBLIC_EDITION && source.contract===ST_FIXED_EXECUTION_CONTRACT &&
    isDeepStrictEqual(source.profile,PUBLIC_PROFILE) && typeof source.root==='string' && source.root.length &&
    typeof source.integrity==='string' && /^[a-f0-9]{96}$/.test(source.integrity));
  const root=resolve(source.root);
  requirePublic((await lstat(root)).isDirectory());
  const files=new Map([['manifest.json',null], ...PUBLIC_ROUTES.map(row=>[row.file,null]), [PUBLIC_LICENSE.file,null]]);
  const dirs=new Set();
  for (const file of files.keys()) {
    for (let i=file.indexOf('/');i!==-1;i=file.indexOf('/',i+1)) dirs.add(file.slice(0,i));
  }
  async function inspect(dir) {
    for (const entry of await readdir(join(root,dir),{withFileTypes:true})) {
      const name=dir ? dir+'/'+entry.name : entry.name;
      if (entry.isDirectory() && dirs.has(name)) await inspect(name);
      else requirePublic(entry.isFile() && files.has(name));
    }
  }
  await inspect('');
  for (const name of files.keys()) files.set(name,await readFile(join(root,name)));
  requirePublic(publicIntegrity(files)===source.integrity);
  const manifest=JSON.parse(files.get('manifest.json'));
  validatePublicManifest(manifest);
  requirePublic(files.get(PUBLIC_LICENSE.file).length===manifest.licenses[0].bytes);
  const resources=new Map();
  for (const item of manifest.inventory) {
    const body=files.get(item.file);
    requirePublic(body.length===item.bytes);
    resources.set(item.url,{...item,body});
  }
  return {profile:PUBLIC_PROFILE, manifest, resources};
}
