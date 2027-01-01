import {historyOnce} from './workshop-history-director-projection.mjs';

/** Successor over the admitted history Root seam only. A stale navigation
 * result is kept by its original Promise, not applied to a new service/view. */
export function projectWorkshopHistoryRootRetirement(source,target='product/packages/client/runtime-shell/OpenDesignSourceRoot.tsx'){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 once('  const historyNavigationPending=useRef(false),[historyNavigationError,setHistoryNavigationError]=useState<any>(null);',
  '  const historyNavigationOwner=useRef<any>({service:null,workId:null,sessionId:null,selectionKey:null,generation:0,pending:false}),[historyNavigationError,setHistoryNavigationError]=useState<any>(null);');
 once(`    const selected=readHistoryNavigationScope();if(historyNavigationPending.current||!selected)return;
    const service=workshopHistoryNavigation;
    historyNavigationPending.current=true;setHistoryNavigationError(null);`,
 `    const selected=readHistoryNavigationScope(),owner=historyNavigationOwner.current;if(owner.pending||!selected||owner.service!==workshopHistoryNavigation||owner.workId!==selected.workId||owner.sessionId!==selected.sessionId)return;
    const service=owner.service;
    owner.pending=true;setHistoryNavigationError(null);`);
 once(`      if(after?.runtimeId==='dsh-tavern'&&after.workId===selected.workId&&after.sessionId===selected.sessionId)setNav('play');
    }catch(error){setHistoryNavigationError(error);}finally{historyNavigationPending.current=false;}`,
 `      if(historyNavigationOwner.current===owner&&after?.runtimeId==='dsh-tavern'&&after.workId===selected.workId&&after.sessionId===selected.sessionId)setNav('play');
    }catch(error){if(historyNavigationOwner.current===owner)setHistoryNavigationError({owner,error});}finally{owner.pending=false;}`);
 once('  const nativeCardFieldPage = ',`  const historyScopeNow=readHistoryNavigationScope(),historySelectionKey=workshopSelectedWork?workKey(workshopSelectedWork):null;
  if(historyNavigationOwner.current.service!==workshopHistoryNavigation||historyNavigationOwner.current.workId!==(historyScopeNow?.workId??null)||historyNavigationOwner.current.sessionId!==(historyScopeNow?.sessionId??null)||historyNavigationOwner.current.selectionKey!==historySelectionKey){
    historyNavigationOwner.current={service:workshopHistoryNavigation,workId:historyScopeNow?.workId??null,sessionId:historyScopeNow?.sessionId??null,selectionKey:historySelectionKey,generation:historyNavigationOwner.current.generation+1,pending:false};
  }
  useEffect(()=>()=>{historyNavigationOwner.current={service:null,workId:null,sessionId:null,selectionKey:null,generation:historyNavigationOwner.current.generation+1,pending:false};},[]);
  const nativeCardFieldPage = `);
 once('historyError={historyNavigationError?<p role="alert">{historyNavigationError.code}：{historyNavigationError.message}</p>:null}',
  'historyError={historyNavigationError?.owner===historyNavigationOwner.current?<p role="alert">{historyNavigationError.error.code}：{historyNavigationError.error.message}</p>:null}');
 return source;
}
