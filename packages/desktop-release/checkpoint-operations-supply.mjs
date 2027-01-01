import {readFile} from 'node:fs/promises';

/** 只供应正式source闭包；不创建ops实例或授予正常退出权。 */
export async function supplyCheckpointOperationsSource(){
  const paths=['checkpoint-operations.mjs','browser-storage-checkpoints/index.mjs'];
  const moduleSources=[];
  for(const file of paths){const source=await readFile(new URL(file,import.meta.url),'utf8');moduleSources.push({path:'product/packages/desktop-release/'+file,source,bytes:Buffer.byteLength(source)});}
  return {contract:'rph-checkpoint-operations-source/v1',moduleSources,runtimeDependencies:['node:fs/promises','node:path','node:util','node:crypto'],sourceOnly:true,mainConnected:false,normalExitAuthorized:false,actualPartitionCopied:false};
}