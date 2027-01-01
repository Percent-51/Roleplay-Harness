// SPDX-License-Identifier: AGPL-3.0
import { readFile, mkdir, mkdtempDisposable, rename, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNativeContentBase } from '../native-content-base.mjs';
import { createSt119NativeContentCommandMutationExecutionServiceFactoryCandidate as createContent } from '../unified-native-command-mutation-service.candidate.mjs';
import { validateNativeContentOptions } from '../native-content-options.mjs';
import { captureBaseRoutes, finalizeRoutes } from './fixed-resource-capture.mjs';
import { ST_FIXED_EXECUTION_CONTRACT } from '../fixed-execution-config.mjs';
import { MANAGED, PORT_FILE, PUBLIC_EDITION, PUBLIC_PROFILE, PUBLIC_RUNTIME, PUBLIC_LICENSE, PUBLIC_ROUTES,
  checkPublicExtensionRoots, checkPublicImport, publicIntegrity, requirePublic, validatePublicManifest } from '../public-execution-source.mjs';

const adapterRoot=fileURLToPath(new URL('../',import.meta.url));

// The browser host owns the binding, never a script supplied by an extension.
function installPorts(resources, body) {
  const bootstrap=resources.get(MANAGED+'runtime-bootstrap.mjs');
  const source=bootstrap.body.toString('utf8');
  const start='runtime.startPolling()';
  requirePublic(source.split(start).length===2);
  const setup=`import { installPublicNativePorts } from './${PORT_FILE}';
import { Popup, POPUP_RESULT } from '/scripts/popup.js';
export const publicPorts = installPublicNativePorts({ runtime, st, getContext,
  confirmCharacter: async ({workId}) => {
    const label=document.createElement('span');
    label.textContent=workId;
    return await Popup.show.confirm('允许当前角色文档读取绑定的世界书并修改这条消息？', label.outerHTML) === POPUP_RESULT.AFFIRMATIVE;
  }
});
`;
  bootstrap.body=Buffer.from(source.replace(start,setup+start));
  const url=MANAGED+PORT_FILE;
  resources.set(url,{...bootstrap,url,body});
}

/** Build only the public ST execution overlay. The stock distribution remains a separate input. */
export async function buildPublicExecutionSource(input) {
  requirePublic(input && Object.keys(input).every(key=>['distributionRoot','outputRoot'].includes(key)) &&
    typeof input.distributionRoot==='string' && input.distributionRoot && typeof input.outputRoot==='string' && input.outputRoot);
  const distributionRoot=resolve(input.distributionRoot), root=resolve(input.outputRoot);
  const exists=await lstat(root).catch(error=>{ if(error.code!=='ENOENT') throw error; });
  requirePublic(!exists);
  await checkPublicExtensionRoots(distributionRoot);
  const {resources,options}=await captureBaseRoutes(distributionRoot,PUBLIC_PROFILE,async input => {
    await validateNativeContentOptions(input);
    const { factory }=await createNativeContentBase(input,distributionRoot,createContent);
    return { executionServiceFactory:factory };
  });
  installPorts(resources,await readFile(join(adapterRoot,PORT_FILE)));
  const {importClosure}=await finalizeRoutes({resources,options,distributionRoot,adapterRoot,checkImport:checkPublicImport});
  requirePublic(resources.size===PUBLIC_ROUTES.length);
  const payload=new Map();
  const inventory=PUBLIC_ROUTES.map(({url,file,scope})=>{
    const item=resources.get(url);
    requirePublic(item?.scope===scope && item.url===url);
    payload.set(file,item.body);
    return {url,file,scope,noQuery:item.noQuery,status:item.status,headers:item.headers,bytes:item.body.length};
  });
  const license=await readFile(join(distributionRoot,'LICENSE'));
  requirePublic(license.includes('GNU AFFERO GENERAL PUBLIC LICENSE'));
  payload.set(PUBLIC_LICENSE.file,license);
  const manifest={edition:PUBLIC_EDITION, contract:ST_FIXED_EXECUTION_CONTRACT, profile:PUBLIC_PROFILE,
    runtime:PUBLIC_RUNTIME, nativeForkRevision:'st-native-fork-merge@1', inventory, importClosure,
    licenses:[{...PUBLIC_LICENSE,bytes:license.length}]};
  validatePublicManifest(manifest);
  const files=new Map([['manifest.json',Buffer.from(JSON.stringify(manifest,null,2)+'\n')],...payload]);
  const fixedExecutionSource={contract:manifest.contract,edition:manifest.edition,profile:manifest.profile,
    root,integrity:publicIntegrity(files)};
  await mkdir(dirname(root),{recursive:true});
  await using staging=await mkdtempDisposable(join(dirname(root),'.public-st-'));
  const tree=join(staging.path,'fixed');
  for (const [file,body] of files) {
    const path=join(tree,file);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,body,{flag:'wx'});
  }
  await rename(tree,root);
  return {fixedExecutionSource,manifest};
}
