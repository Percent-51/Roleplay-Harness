import {createHistoryTransportOwner} from './transport-owner.mjs';
import {createHistoryNativeReader} from './native-reader.mjs';
import {wrapHistoryDispatchServiceFactory} from './service.mjs';
import {fail} from './budget.mjs';
/** Runtime constructor of a built opt-in graph. Every private proof comes from original owners. */
export function createHistoryHostBinding({dataRoot,workspaceId,lookupInputs,memoryV2,decodeOwnedResponse,estimate,assertNativeBody}={}){
  if(memoryV2!==undefined&&(lookupInputs!==undefined||memoryV2.contract!=='st-memory-v2-production@1'||memoryV2.workspaceId!==workspaceId||['createLookupInputs','createSavedReader'].some(key=>typeof memoryV2[key]!=='function')))throw fail('ST_HISTORY_HOST','新v2须同workspace完整生产组合，不替换旧lookupInputs');
  if(typeof workspaceId!=='string'||!workspaceId||[lookupInputs??memoryV2?.createLookupInputs,decodeOwnedResponse,estimate,assertNativeBody].some(value=>typeof value!=='function'))throw fail('ST_HISTORY_HOST','完整同实例source/decoder/measurement/nativebody须供应');
  return Object.freeze({contract:'st-history-tool-host-binding@1',
    createOwner({readDeliveredPlay,assertDocument}){return createHistoryTransportOwner({readDeliveredPlay,assertDocument,readSavedProof:memoryV2?memoryV2.createSavedReader({assertDocument}):createHistoryNativeReader(dataRoot),
      scopeFor(identity,records){const branchId=records[0]?.chat_metadata?.integrity;if(typeof branchId!=='string'||!branchId)throw fail('ST_HISTORY_SCOPE','原存档分支未有真实身份');return {workspaceId,runtimeId:'sillytavern',workId:identity.workId,sessionId:identity.sessionId,branchId};},lookupInputs:lookupInputs??memoryV2.createLookupInputs({assertDocument}),decodeOwnedResponse,estimate,assertNativeBody});},
    wrapService:wrapHistoryDispatchServiceFactory,
  });
}
const replace=(source,before,after)=>{if(source.split(before).length!==2)throw fail('ST_HISTORY_HOST_DRIFT','原host唯一seam漂移:'+before.slice(0,70));return source.replace(before,after);};
/** Build-only: original active/native/RPC closures remain the sole authorities. */
export function projectHistoryHostSource(source){
  let value=replace(source,'  memoryBinding = null, memoryBridgeFactory = null, unifiedPlayEnabled = false }) {','  memoryBinding = null, memoryBridgeFactory = null, historyTool = null, unifiedPlayEnabled = false }) {');
  value=replace(value,'  let active = null, opening = false, closePromise = null, newOutcomeUnknown = false;','  let active = null, opening = false, closePromise = null, newOutcomeUnknown = false;\n  let historyOwner = null;');
  value=replace(value,'    const originalOnBridge = options.onBridge;',`    const originalOnBridge = options.onBridge;
    if (historyTool && (historyTool.contract !== 'st-history-tool-host-binding@1' || typeof options.assertMemoryDocument !== 'function' || typeof options.assertMemorySaveDocument !== 'function')) throw fail('ST_HISTORY_HOST', '需要完整同版fixed binding与原document/save租约');
    historyOwner = historyTool?.createOwner({assertDocument(identity, {drain = false} = {}) { return drain ? options.assertMemorySaveDocument(identity, identity) : options.assertMemoryDocument(identity); },
      readDeliveredPlay(auth, requestId) { if (!active?.rpc) throw fail('ST_HISTORY_RPC_OWNER', '原RPC尚未绑定'); return active.rpc.readHistoryDelivered(auth, requestId); }});
    const selectedServiceFactory = historyOwner ? historyTool.wrapService({owner:historyOwner,serviceFactory:executionServiceFactory}) : executionServiceFactory;`);
  value=replace(value,'const memoryBridge = memoryBinding?.enabled && memoryBridgeFactory?.({ binding: memoryBinding, originalOnBridge,','const memoryBridge = (memoryBinding?.enabled || historyOwner) && memoryBridgeFactory?.({ binding: memoryBinding ?? {enabled:!!historyOwner}, originalOnBridge,');
  value=replace(value,'getIdentity: () => active });','getIdentity: () => active, historyTool:historyOwner });');
  value=replace(value,'return executionServiceFactory({ ...options, async onBridge','return selectedServiceFactory({ ...options, async onBridge');
  value=replace(value,'    const view = ready(input);\n    const snapshot = withExecution(view, await view.rpc.call(method, input));',`    const view = ready(input);
    if (method === 'playCancel' && historyOwner) { view.rpc.cancelHistoryDelivered(view,input.runId); historyOwner.cancelCurrent(view,input.runId); }
    const snapshot = withExecution(view, await view.rpc.call(method, input));`);
  value=replace(value,'        view.rpc.retire(); active = null;',`        if (historyOwner) await historyOwner.flush();
        view.rpc.retire(); active = null;`);
  value=replace(value,'      await native.stop();',`      if (historyOwner) historyOwner.beginRetire();
      await native.stop();
      if (historyOwner) await historyOwner.retire();`);
  return value;
}
export function projectHistoryEntrySource(source){
  const anchor='executionServiceFactory,unifiedPlayEnabled:true});';
  if(source.split(anchor).length!==3)throw fail('ST_HISTORY_ENTRY_DRIFT','原fixed/dev两caller漂移');
  return "import {createStUnifiedMemoryBridgeHandler} from './unified-memory-binding.mjs';\n"+source.replaceAll(anchor,"executionServiceFactory,unifiedPlayEnabled:true,...(options.historyTool && {historyTool:options.historyTool,memoryBridgeFactory:createStUnifiedMemoryBridgeHandler})});");
}
export function projectHistoryFixedServiceSource(source){
  const anchor='  const resources=new Map();';
  return replace(source,anchor,`  if (manifest.historyTool !== undefined && manifest.historyTool?.contract !== 'st-history-tool-fixed-source@1') throw fail('ST_HISTORY_FIXED_SOURCE', 'Unknown historyTool fixed source contract');
  if (!!manifest.historyTool !== (options.historyTool?.contract === 'st-history-tool-host-binding@1')) throw fail('ST_HISTORY_FIXED_SOURCE', 'HistoryTool fixed tree须与真实同版Node binding相配');
${anchor}`);
}
