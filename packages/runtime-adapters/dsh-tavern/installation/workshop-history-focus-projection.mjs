import {historyOnce} from './workshop-history-director-projection.mjs';
/** Keyboard focus follows the visible original document region. No focus
 * trap, document navigation, native action or disposal is introduced. */
export function projectWorkshopHistoryFocus(source,target='product/runtime/dsh-tavern/story-assets/workshop-history-director-panel.mjs'){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 once(" const renderer=ReactDOM.createRoot(mount);ReactDOM.flushSync(()=>renderer.render(React.createElement(Panel,{view,onHide:()=>{mount.hidden=true;root.hidden=false;}})));\n let retiring=false;",
 ` let retiring=false,originFocus=null;
 const hide=()=>{mount.hidden=true;root.hidden=false;if(originFocus?.isConnected&&root.contains(originFocus)&&!originFocus.disabled&&!originFocus.closest('[hidden],[inert]'))originFocus.focus({preventScroll:true});};
 const renderer=ReactDOM.createRoot(mount);ReactDOM.flushSync(()=>renderer.render(React.createElement(Panel,{view,onHide:hide})));`);
 once("mount.hidden=false;root.hidden=true;return{opened:true};",
 "if(mount.hidden){const active=root.ownerDocument.activeElement;originFocus=root.contains(active)?active:null;}mount.hidden=false;root.hidden=true;const focusTarget=mount.querySelector('[data-history-field=\"turn\"]:not(:disabled)')??mount.querySelector('button:not(:disabled)');focusTarget?.focus({preventScroll:true});return{opened:true};");
 return source;
}
