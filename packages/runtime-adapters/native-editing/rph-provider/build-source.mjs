/** Build-only seam into the current RPH factory; original store remains private. */
export function supplyRphNativeEditingProviderSource({source,ownerImport}) {
  if(typeof source!=='string'||typeof ownerImport!=='string'||!ownerImport.trim())throw new TypeError('exact source and owner import required');
  const once=(before,after)=>{
    if(source.split(before).length!==2)throw Object.assign(new Error('RPH原编辑owner接点缺失或重复'),{code:'NATIVE_EDIT_RPH_SOURCE'});
    source=source.replace(before,()=>after);
  };
  once('export async function createRphAdapter({ sourceRoot,',`import { createRphNativeEditingOwner } from ${JSON.stringify(ownerImport)};

export async function createRphAdapter({ nativeEditing, sourceRoot,`);
  once('  const closeStores = async () => { await managedMemory?.close(); await store.close(); };',`  const closeStores = async () => { await managedMemory?.close(); await store.close(); };
  let nativeEditingOwner;
  try {
    if (nativeEditing !== undefined) nativeEditingOwner = Object.freeze({ contract: 'native-editing-owner@1',
      ...createRphNativeEditingOwner({ store, instanceId: nativeEditing?.instanceId, assertAuthorized: nativeEditing?.assertAuthorized }) });
  } catch (error) { await closeStores(); throw error; }`);
  once('  return adapter;','  if (nativeEditingOwner) adapter.nativeEditing = nativeEditingOwner;\n  return adapter;');
  return source;
}
