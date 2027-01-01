import { useEffect, useState } from 'react';
import { nativeOperationRows, nativeOperationSummary } from './native-card-operation-model.mjs';

/** The parent field view owns all reads, writes and the single pending lock. */
export function NativeCardOperations({view,state,disabled=false,hasWorkshopPreview=false}: {view:any;state:any;disabled?:boolean;hasWorkshopPreview?:boolean}) {
  const [grantConfirmed,setGrantConfirmed]=useState(false);
  useEffect(()=>setGrantConfirmed(false),[view]);
  const busy=['loading','reading','saving','operations-reading','operating'].includes(state.phase);
  const locked=busy||disabled||state.recoveryRequired||state.operationNeedsReview;
  const catalog=state.operationsCatalog,rows=nativeOperationRows(catalog);
  const errorText=(error:any)=>`${error?.code?`${error.code}：`:''}${error?.message??String(error)}`;
  return <section className="od-stack" style={{gap:16,minWidth:0}} aria-label="世界书与正则原生操作" data-region="native-card-operations">
    <header className="od-stack" style={{gap:8}}>
      <h4 style={{margin:0,fontSize:16}}>世界书与正则</h4>
      <p style={{margin:0,color:'var(--text-secondary)',fontSize:14,lineHeight:1.6}}>读取原目录后选择准确条目。这里的操作不保存上方未提交的字段输入。</p>
    </header>
    <button type="button" className="mrs-quiet" disabled={busy||disabled||state.operationNeedsReview} onClick={()=>void view.loadOperations()}>读取世界书／正则操作目录</button>
    {state.phase==='operations-reading'&&<p role="status">正在读取本卡原操作目录…</p>}
    {state.phase==='operating'&&<p role="status">正在执行并核对本次原操作…</p>}
    {catalog&&<>
      {!rows.length&&<p>本卡没有目录条目。可继续使用完整 JSON 字段编辑或原工坊入口。</p>}
      {['世界书','正则','全局正则','本卡正则','预设正则','预设','原生条目'].map(group=>{
        const members=rows.filter(row=>row.group===group);if(!members.length)return null;
        return <section key={group} className="od-stack" style={{gap:12}} aria-label={`${group}目录`}>
          <h5 style={{margin:0,fontSize:15}}>{group}</h5>
          <ol style={{margin:0,paddingLeft:24,display:'grid',gap:16}}>
            {members.map(row=><li key={row.targetId} data-operation-target={row.targetId}>
              <div className="od-stack" style={{gap:8,minWidth:0}}>
                <strong style={{overflowWrap:'anywhere'}}>{row.label||'（未命名条目）'}</strong>
                <p style={{margin:0,fontSize:14,color:'var(--text-secondary)'}}>{row.kind === 'worldbook-entry' ? <>条目开关：{typeof row.storedEnabled==='boolean'?row.storedEnabled?'启用':'停用':'未提供'}</> : <>实存：{typeof row.storedEnabled==='boolean'?row.storedEnabled?'启用':'停用':'未提供'} · 当前生效：{typeof row.effectiveEnabled==='boolean'?row.effectiveEnabled?'启用':'停用':'未提供'}</>}</p>
                {row.available?<div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                  {row.action==='selectPreset'?<button type="button" className="mrs-quiet" disabled={locked} onClick={()=>view.proposeOperation({id:row.action,targetId:row.targetId})}>选择此预设</button>:[true,false].map(enabled=><button key={String(enabled)} type="button" className="mrs-quiet" disabled={locked||row.storedEnabled===enabled} onClick={()=>view.proposeOperation({id:row.action,targetId:row.targetId,enabled})}>{enabled?'启用此条目':'停用此条目'}</button>)}
                </div>:<p style={{margin:0,fontSize:14}}>{row.reason}</p>}
              </div>
            </li>)}
          </ol>
        </section>;
      })}
      {catalog.operations.grantScopedRegex===true&&<section className="od-stack" style={{gap:12}} aria-label="单卡正则授权">
        <h5 style={{margin:0,fontSize:15}}>单卡正则授权</h5>
        <label style={{fontSize:14,lineHeight:1.6}}><input type="checkbox" checked={grantConfirmed} disabled={locked} onChange={event=>setGrantConfirmed(event.target.checked)}/> 我明确允许请求本卡正则执行授权；原宿主仍会核验并显示其确认入口。</label>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{[true,false].map(enabled=><button key={String(enabled)} type="button" className="mrs-quiet" disabled={locked||!grantConfirmed} onClick={()=>view.proposeOperation({id:'grantScopedRegex',enabled})}>{enabled?'核对申请授权':'核对撤销授权'}</button>)}</div>
      </section>}
      {catalog.operations.reloadPreview===true&&<button type="button" className="mrs-quiet" disabled={locked} onClick={()=>view.proposeOperation({id:'reloadPreview'})}>核对刷新原预览</button>}
      {catalog.operations.reloadPreview===false&&<p style={{margin:0,fontSize:14,color:'var(--text-secondary)'}}>本实例未开放直接刷新预览。{hasWorkshopPreview?'完成差额核对后，可使用下方“试玩所选作品”入口。':'当前尚未连接工坊试玩入口。'}</p>}
    </>}
    {state.operationDraft&&<section className="od-stack" style={{gap:12}} data-region="native-operation-confirm" aria-label="确认原生操作">
      <strong>核对本次操作</strong>
      <p style={{margin:0,overflowWrap:'anywhere'}}>{nativeOperationSummary(catalog,state.operationDraft)}</p>
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        <button type="button" className="mrs-primary" disabled={locked||state.operationDraft.id==='grantScopedRegex'&&!grantConfirmed} onClick={()=>void view.confirmOperation({confirmed:state.operationDraft.id==='grantScopedRegex'?grantConfirmed:true})}>确认执行本次操作</button>
        <button type="button" className="mrs-quiet" disabled={busy||disabled} onClick={()=>view.cancelOperationDraft()}>取消本次选择</button>
      </div>
    </section>}
    {state.operationResult&&<p role="status">{state.operationResult.committed?'已提交原卡':'本次未产生新提交'}；{state.operationResult.applied?'已应用到当前原预览':'尚未应用到当前预览'}。{state.operationResult.requiresReopen?(hasWorkshopPreview?'完成差额核对后，请使用下方“试玩所选作品”重新打开预览。':'当前需要重开预览，但工坊试玩入口尚未连接。'):''}读回已交下方差额核对，字段输入仍保留。</p>}
    {state.operationErrors.map(({error,kind}:any,index:number)=><div role="alert" key={index} className="od-stack" style={{gap:8}}>
      <p style={{margin:0}}>{errorText(error)}</p>
      {kind==='operate'&&<p style={{margin:0,fontSize:14}}>{error.unknown?'本次结果未知，不会自动再操作。':error.committed?'本次已提交，但后续核对失败，不要重复执行。':error.applied?'本次已应用，但后续提交或核对失败。':'本次原操作失败。'}输入与该次失败记录保持，请明确重读核对。</p>}
    </div>)}
    {state.operationNeedsReview&&<button type="button" className="mrs-quiet" disabled={busy||disabled} onClick={()=>void view.verifyOperation()}>重读原卡和目录核对本次结果</button>}
  </section>;
}

