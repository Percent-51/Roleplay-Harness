import {readPublicExecutionResources} from './public-execution-source.mjs';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {ST_FIXED_EXECUTION_CONTRACT,validateStFixedExecutionProfile,stFixedExecutionProfileFromOptions} from './fixed-execution-config.mjs';
const PREFIX='/__managed/unified-execution/';
const fail=(code,message)=>Object.assign(new Error(message),{code});

/** 原 fixed 工厂的共享只读入口；恢复不依赖服务生命周期。 */
export async function readStFixedExecutionSource(options){
  const supplied=options.fixedExecutionSource;
  if(supplied?.contract!==ST_FIXED_EXECUTION_CONTRACT||typeof supplied.root!=='string'||!supplied.root)throw fail('ST_FIXED_EXECUTION_BINDING','Explicit fixed ST execution root/contract is required');
  const profile=validateStFixedExecutionProfile(supplied.profile);
  if(!isDeepStrictEqual(profile,stFixedExecutionProfileFromOptions(options)))throw fail('ST_FIXED_EXECUTION_PROFILE','Fixed ST execution profile differs from explicitly enabled capabilities');
  if(supplied.edition!==undefined)return readPublicExecutionResources(options);
  const root=path.resolve(supplied.root);
  const manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));
  if(manifest.edition!==undefined||manifest.contract!==ST_FIXED_EXECUTION_CONTRACT||!isDeepStrictEqual(profile,manifest.profile)||!Array.isArray(manifest.inventory))throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT','Fixed ST execution manifest does not match the caller');
  const resources=new Map();
  for(const item of manifest.inventory){
    if(!item||typeof item.url!=='string'||!item.url.startsWith('/')||typeof item.file!=='string'||!['view','managed','unified','character','group','asset'].includes(item.scope)||resources.has(item.url))throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT','Invalid fixed ST execution resource inventory');
    const target=path.resolve(root,item.file);
    if(!target.startsWith(root+path.sep))throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT','Fixed ST resource escapes its source root');
    const body=await readFile(target);
    if(body.length!==item.bytes)throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT','Fixed ST resource size differs: '+item.url);
    resources.set(item.url,{...item,body});
  }
  if(!resources.has('/')||!resources.has(PREFIX+'boot.mjs')||!resources.has(PREFIX+'runtime-bootstrap.mjs')||!resources.has('/script.js'))throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT','Fixed ST execution tree is incomplete');
  return {profile,manifest,resources};
}
