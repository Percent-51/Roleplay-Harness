import { diffAuthorState, renderAuthorStateTemplate } from '../../compatibility/st-compat/author-state-map.mjs';
const json=value=>JSON.stringify(value).replaceAll('<','\\u003c').replaceAll('>','\\u003e');

/** Original handlers run in their own opaque page; this observer does not interpret their source. */
function authorStateRuntime(token,declaration,initial,readState,applyState,diff) {
  let revision=initial.revision, busy=false, sequence=0, initialized=false;
  const report=data=>parent.postMessage({type:'st.author-state',token,...data},'*');
  const status=document.createElement('output'); status.id='st-author-state-status'; status.setAttribute('role','status'); document.body.append(status);
  const apply=packet=>{applyState(packet.values);revision=packet.revision;};
  const copy=()=>JSON.parse(JSON.stringify(readState()));
  window.addEventListener('load',()=>{
    try {apply(initial);initialized=true;report({kind:'ready',revision});}
    catch(error){status.textContent=`作者初始化未完成，需回原环境：${error.message}`;report({kind:'failure',error:{code:'ST_AUTHOR_STATE_INIT',message:error.message}});}
  },{once:true});
  window.addEventListener('message',({source,data})=>{
    if(source!==parent||data?.token!==token)return;
    if(data.type==='st.author-state-receipt') {
      busy=false;
      status.textContent=data.receipt?.status==='applied'?'作者状态已保存':data.receipt?.status==='unchanged'?'按钮未改变映射状态':`${data.error?.code}：未保存，${data.error?.message}`;
      if(data.receipt)revision=data.receipt.revision;
    }
  });
  document.addEventListener('click',event=>{
    const node=event.target.closest?.('[id]');
    if(!node||!declaration.buttons.includes(node.id))return;
    if(busy||!initialized){event.preventDefault();event.stopImmediatePropagation();return;}
    let before;
    try{before=copy();}catch(error){status.textContent=`局部状态无法读取：${error.message}`;event.preventDefault();event.stopImmediatePropagation();return;}
    const expectedRevision=revision;
    busy=true;
    // Native inline/assigned onclick handlers and their synchronous render all finish first.
    setTimeout(()=>{
      try{
        const after=copy(),changes=diff(before,after);
        if(!changes.length){busy=false;status.textContent='原按钮未改变状态';report({kind:'observed',buttonId:node.id,before,after,changes});return;}
        busy=true;status.textContent='正在保存作者状态…';
        report({kind:'submit',requestId:String(++sequence),buttonId:node.id,before,after,
          input:{declarationId:declaration.id,expectedRevision,changes}});
      }catch(error){busy=false;status.textContent=`作者状态未保存：${error.message}`;report({kind:'failure',error:{code:'ST_AUTHOR_STATE_DIFF',message:error.message}});}
    },0);
  },true);
}

export function buildStAuthorStateDocument({declaration,snapshot,token,char='角色'}) {
  const html=renderAuthorStateTemplate(declaration.html,{...snapshot.values,user:snapshot.values.user??'你',char});
  const runtime=`(${authorStateRuntime.toString()})(${json(token)},${json(declaration)},${json(snapshot)},()=>${declaration.stateRoot},values=>${declaration.applyStateFunction}(values),${diffAuthorState.toString()});`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><style>${declaration.css}</style>${html}<script>${runtime}<\/script>`;
}

export function mountStAuthorStateBridge({document:doc,target,session,onDiagnostic=()=>{}}) {
  const declaration=session.authorState, win=doc.defaultView;
  if(!declaration||typeof session.submitAuthorStateDiff!=='function')throw new Error('作品未连接作者状态映射');
  let token=win.crypto.randomUUID(); const wrapper=doc.createElement('section'), iframe=doc.createElement('iframe'), notice=doc.createElement('output');
  notice.setAttribute('role','status');
  wrapper.dataset.stAuthorStateBridge=declaration.id; wrapper.className='cu-surface';
  iframe.title=declaration.title; iframe.setAttribute('sandbox','allow-scripts');iframe.setAttribute('referrerpolicy','no-referrer');
  iframe.style.cssText='display:block;width:100%;height:760px;border:0';
  const packet=()=>{const snapshot=session.readSnapshot();return{revision:snapshot.revision,values:snapshot.state};};
  const initial=packet(); let retired=false,lastResult=null,inFlight=false,deferred;const requests=new Set();
  const receive=event=>{
    const data=event.data;
    if(retired||event.origin!=='null'||event.source!==iframe.contentWindow||data?.token!==token||data.type!=='st.author-state')return;
    if(data.kind!=='submit'){if(data.kind==='failure'){lastResult=structuredClone(data);notice.textContent=`${data.error.code}：${data.error.message}`;}return;}
    if(!declaration.buttons.includes(data.buttonId)||typeof data.requestId!=='string'||requests.has(data.requestId))return;
    requests.add(data.requestId);
    inFlight=true;
    void Promise.resolve().then(()=>{if(retired)throw new Error('原作者界面已关闭');return session.submitAuthorStateDiff(data.input);}).then(receipt=>{
      lastResult=structuredClone({kind:'committed',buttonId:data.buttonId,before:data.before,after:data.after,changes:data.input.changes,receipt});
      wrapper.dataset.authorStateResult=JSON.stringify(lastResult);notice.textContent=receipt.status==='applied'?'作者状态已保存':'原按钮未改变映射状态';
      if(!retired)iframe.contentWindow.postMessage({type:'st.author-state-receipt',token,receipt},'*');
    }).catch(error=>{
      onDiagnostic(error);lastResult={kind:'failed',error:{code:error.code??'ST_AUTHOR_STATE_FAILED',message:error.message}};
      notice.textContent=`${lastResult.error.code}：作者状态未保存`;
      if(!retired)iframe.contentWindow.postMessage({type:'st.author-state-receipt',token,error:lastResult.error},'*');
    }).finally(()=>{inFlight=false;if(deferred&&!retired){refresh(deferred);deferred=undefined;}});
  };
  const refresh=snapshot=>{
    token=win.crypto.randomUUID();
    // Re-render original bindings as well as state: author caches may be derived from template DOM.
    requests.clear();
    iframe.srcdoc=buildStAuthorStateDocument({declaration,snapshot,token,char:session.compiled.card.data.name});
  };
  refresh(initial);
  win.addEventListener('message',receive);wrapper.append(iframe,notice);target.append(wrapper);
  const unsubscribe=session.subscribeState(()=>{if(retired)return;const snapshot=packet();if(inFlight)deferred=snapshot;else refresh(snapshot);});
  return Object.freeze({element:wrapper,iframe,readResult:()=>structuredClone(lastResult),async unmount(){if(retired)return;retired=true;unsubscribe();win.removeEventListener('message',receive);wrapper.remove();}});
}
