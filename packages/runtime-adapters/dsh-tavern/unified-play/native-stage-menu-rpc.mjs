/** Route only the original menu's global mod-list read to a caller-owned
 * trusted capability. No HTTP endpoint, origin or native authority is granted
 * here. The returned function belongs on the existing Gal/save channel. */
export function createNativeStageMenuRpc({sessionId,rpc,readStageMods}={}) {
  if(typeof sessionId!=='string'||!sessionId||typeof rpc!=='function'||
      readStageMods!==undefined&&typeof readStageMods!=='function')
    throw new TypeError('DSHT_STAGE_MENU_RPC_INPUT');
  // Existing callers keep the exact function and original method admission.
  if(readStageMods===undefined)return rpc;
  return async function menuRpc(method,args={},target=sessionId,options={}) {
    if(method!=='listMods')return rpc(method,args,target,options);
    if(target!==sessionId||!args||typeof args!=='object'||Array.isArray(args)||Reflect.ownKeys(args).length)
      throw Object.assign(new Error('原菜单全局读取只接受本页的空业务参数'),{code:'DSHT_VIEW_IDENTITY'});
    const {signal}=options;
    signal?.throwIfAborted();
    try {
      const result=await readStageMods({signal});
      signal?.throwIfAborted();
      return result;
    }catch(error){signal?.throwIfAborted();throw error;}
  };
}
