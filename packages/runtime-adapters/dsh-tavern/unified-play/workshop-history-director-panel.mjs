import {createWorkshopHistoryDirectorView} from './workshop-history-director-view.mjs';
import {createWorkshopHistoryCueSummary} from './workshop-history-cue-summary.mjs';
const statusLabels={accepted:'已接受，正在准备',running:'正在编排',unknown:'结果未核实，请读取同次回执',completed:'本次编排完成',cancelled:'本次已停止并释放',failed:'本次失败，执行已释放','cleanup-failed':'清退失败，文档与错误保持'};
export function createWorkshopHistoryDirectorPanel(React){
 const h=React.createElement,CueSummary=createWorkshopHistoryCueSummary(React);
 return function WorkshopHistoryDirectorPanel({view,onHide}){
  const state=React.useSyncExternalStore(view.subscribe,view.getSnapshot,view.getSnapshot),row=state.action;
  const locked=state.retiring||state.reading||Boolean(row&&!row.leaseReleased),run=task=>void task().catch(()=>{});
  return h('section',{className:'whd-panel','data-workshop-history-director':true,'aria-label':'历史演出'},
   h('header',null,h('h2',null,'历史演出'),h('button',{type:'button',onClick:onHide},'返回舞台')),
   h('p',null,'读取原记录，再明确重新导演。只改本轮演出，不改剧情正文。'),
   h('label',null,'历史轮次',h('input',{type:'number',min:1,step:1,value:state.turn,disabled:locked,'data-history-field':'turn',onChange:event=>view.edit('turn',event.currentTarget.value)})),
   h('button',{type:'button',disabled:locked||!state.turn,'data-history-action':'read-cue',onClick:()=>run(()=>view.readCue())},state.reading?'正在读取…':'查看原演出'),
   state.cue&&h(CueSummary,{cue:state.cue}),
   state.cue?.status==='off'&&h('p',{role:'status','data-history-unavailable':'off'},'当前未启用演出，不能重新导演本轮。'),
   state.cue?.status!=='off'&&state.cue?.target===null&&h('p',{role:'status','data-history-unavailable':'target'},'该轮没有可定位的剧情正文；请核对历史轮次后重新读取。'),
   h('label',null,'导演指导',h('textarea',{rows:4,value:state.guidance,disabled:locked,'data-history-field':'guidance',onChange:event=>view.edit('guidance',event.currentTarget.value)})),
   h('div',{className:'whd-actions'},h('button',{type:'button',disabled:locked||!state.cue||state.cue.status==='off'||state.cue.target===null,'data-history-action':'retry',onClick:()=>run(()=>view.retry())},'重新导演本轮'),
    row&&!row.leaseReleased&&h('button',{type:'button',disabled:state.retiring||state.controlBusy||!row.requestId||!row.stopId,'data-history-action':'inspect',onClick:()=>run(()=>view.inspect())},'核对本次结果'),
    row&&!row.leaseReleased&&h('button',{type:'button',disabled:state.retiring||state.controlBusy||!row.requestId||!row.stopId,'data-history-action':'stop',onClick:()=>run(()=>view.stop())},'停止本次导演')),
   row&&h('p',{role:'status','data-history-state':row.status},statusLabels[row.status]??row.status,row.leaseReleased?' · 执行已释放':' · 保存仍需等待原任务清退'),
   state.retiring&&h('p',{role:'status'},'正在关闭，等待原任务与文档保存。'),
   (state.error||row?.error)&&h('p',{role:'alert'},(state.error??row.error).code,'：',(state.error??row.error).message));
 };
}
/** One caller-owned surface within the original execution document. Hiding is
 * not retirement, and retirement never signs an Electron/document destruction. */
export function mountWorkshopHistoryDirector({React,ReactDOM,root,client,sessionId,readCue}={}){
 const view=createWorkshopHistoryDirectorView({client,sessionId,readCue}),Panel=createWorkshopHistoryDirectorPanel(React),mount=root.ownerDocument.createElement('section');mount.hidden=true;root.parentNode.insertBefore(mount,root.nextSibling);
 let retiring=false,originFocus=null;
 const hide=()=>{mount.hidden=true;root.hidden=false;if(originFocus?.isConnected&&root.contains(originFocus)&&!originFocus.disabled&&!originFocus.closest('[hidden],[inert]'))originFocus.focus({preventScroll:true});};
 const renderer=ReactDOM.createRoot(mount);ReactDOM.flushSync(()=>renderer.render(React.createElement(Panel,{view,onHide:hide})));
 return {open(){if(retiring)throw Object.assign(new Error('历史文档正在关闭'),{code:'DSHT_DIRECTOR_DOCUMENT_CLOSING'});if(mount.hidden){const active=root.ownerDocument.activeElement;originFocus=root.contains(active)?active:null;}mount.hidden=false;root.hidden=true;const focusTarget=mount.querySelector('[data-history-field="turn"]:not(:disabled)')??mount.querySelector('button:not(:disabled)');focusTarget?.focus({preventScroll:true});return{opened:true};},beginRetire(){retiring=true;view.beginRetire();},quiesce:()=>view.quiesce(),dispose(){view.dispose();ReactDOM.flushSync(()=>renderer.unmount());mount.remove();root.hidden=false;},view};
}
