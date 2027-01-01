// SPDX-License-Identifier: AGPL-3.0
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export async function validateNativeContentOptions(options){
  const fail=(code,message)=>Object.assign(new Error(message),{code});
  if(options?.nativeContent?.enabled!==true||options.unifiedPlayEnabled!==true||!options.distributionRoot)
    throw fail('ST_PLAY_BINDING_REQUIRED','Explicit nativeContent.enabled, unifiedPlayEnabled and fixed distributionRoot are required');
  if(options.memory?.enabled===true)throw fail('ST_PLAY_MEMORY_UNINSTALLED','Native content candidate has no optional-memory composition');
  if(options.helperMessageOwner?.enabled===true&&options.helperEventStop?.enabled!==true)
    throw fail('ST_HELPER_MESSAGE_SOURCE_DRIFT','Message owner requires the same fixed Helper event-stop supplier');
  if(options.helperCharacterConfirmation?.enabled===true&&options.helperMessageOwner?.enabled!==true)
    throw fail('ST_HELPER_CONFIRMATION_SOURCE_DRIFT','Character confirmation requires the same approved message owner');
  const distributionRoot=path.resolve(options.distributionRoot);
  const pkg=JSON.parse(await readFile(path.join(distributionRoot,'package.json'),'utf8'));
  if(pkg.name!=='sillytavern'||pkg.version!=='1.19.0'||pkg.license!=='AGPL-3.0')throw fail('ST_UNIFIED_SOURCE_DRIFT','Native content requires retained SillyTavern 1.19.0 AGPL-3.0');
  return distributionRoot;
}
