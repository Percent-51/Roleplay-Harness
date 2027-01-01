import {useEffect, useLayoutEffect, useRef, useState} from 'react';

export type DefaultSelection = {provider:string; model:string; reasoningEffort?:string};
type StateRow = {state:string; selection?:DefaultSelection; reason?:string; revision?:number};
export type ModelDefaultState = {selection?:DefaultSelection; revision?:number; default:StateRow; native:StateRow;
  lifecycle?:string; busy?:boolean; canApply?:boolean; defaultCommitted?:boolean};
type Failure = {ok:false; error?:{code:string;message:string}; code?:string;message?:string;state?:ModelDefaultState;unknown?:boolean};
type Reply = {ok:true;value:ModelDefaultState}|Failure;
export type ModelDefaultApplicationService = {
  readDefault():Promise<Reply>;
  saveDefault(input:{selection:DefaultSelection;expectedRevision:number},controls?:{signal:AbortSignal}):Promise<Reply>;
  applyDefault(input:{expectedRevision:number},controls?:{signal:AbortSignal}):Promise<Reply>;
};
export type DefaultCatalog = {groups:{id:string;name:string;models:{id:string;name:string;reasoning?:{efforts:{id:string;name?:string}[]}}[]}[]};
export const hasModelDefaultApplication = (service:unknown): service is ModelDefaultApplicationService => Boolean(service
  && ['readDefault','saveDefault','applyDefault'].every(key=>typeof (service as Record<string,unknown>)[key]==='function'));
const same = (a?:DefaultSelection,b?:DefaultSelection)=>a?.provider===b?.provider&&a?.model===b?.model&&a?.reasoningEffort===b?.reasoningEffort;
const validState = (value:ModelDefaultState)=>Boolean(value&&value.default&&value.native);
const defaultText:Record<string,string>={saved:'默认选择已保存',composition:'当前默认来自产品配置，尚未作为用户默认保存',unknown:'默认保存结果未知',unchanged:'默认选择未改变',unread:'默认状态尚未读取'};
const nativeText:Record<string,string>={'pending-application':'原生配置待应用',applying:'原生配置正在准备',prepared:'原生配置已准备', 'application-failed':'原生配置应用失败'};
const nativeReasonText:Record<string,string>={
  'native-running':'实例仍在运行，请先完成原安全停止。',
  'provider-directory':'所选提供方尚未在原配置目录中唯一确认；请核对提供方目录后重新读取状态。',
  'credential-reference':'尚未供应有效的受管凭据引用；请待宿主补齐该引用后重新读取状态。',
  'child-provider-binding':'尚未供应与所选提供方一致的子运行时接头；请待宿主补齐接头后重新读取状态。',
  'main-provider-owner':'主运行时提供方配置读口尚未供应；请待宿主补齐读口后重新读取状态。',
  'child-provider-version':'子运行时提供方版本与固定版本不一致；请待宿主核对固定版本后重新读取状态。',
  'child-provider-entry':'子运行时原有提供方配置项尚未供应；请待宿主补齐配置项后重新读取状态。',
  'settings-namespace':'原提供方设置命名空间尚未唯一确认；请待宿主核对设置来源后重新读取状态。',
  'child-model-entries':'子运行时原有凭据与默认模型配置项尚未供应；请待宿主补齐配置项后重新读取状态。',
  'main-provider-adapter':'所选提供方的原主运行时模型接头尚未供应；请待宿主补齐接头后重新读取状态。',
  'credential-provider-module':'原受管凭据模块尚未供应；请待宿主补齐模块后重新读取状态。',
  'credential-provider-owner':'原受管凭据来源尚未生效；请待宿主核对来源后重新读取状态。',
  'credential-provider-entry':'原受管凭据配置项尚未唯一确认；请待宿主核对配置项后重新读取状态。',
  'credential-bootstrap-home':'原受管凭据数据根尚未供应；请待宿主补齐数据根后重新读取状态。',
  'provider-config-shape':'提供方配置结构与子运行时原有接头不一致；请待宿主核对配置结构后重新读取状态。',
  'native-auth-context':'所选提供方需要原生认证上下文；请通过该提供方的原认证入口配置后重新读取状态。',
  'credential-store-path':'原受管凭据存储位置尚未供应；请待宿主补齐位置后重新读取状态。',
  'independent-instance-home':'子运行时独立数据根尚未供应；请待宿主核对独立数据位置后重新读取状态。',
  'provider-schema-source':'原提供方配置校验来源尚未供应；请待宿主补齐校验来源后重新读取状态。',
  'secret-config-source':'提供方配置中的秘密字段需要受管凭据来源；请通过原受管配置入口核对后重新读取状态。',
  'provider-config-source':'所选提供方的原配置正文尚未供应；请核对原提供方设置后重新读取状态。',
  'config-accessor-source':'提供方配置不是可直接读取的数据来源；请待宿主核对配置来源后重新读取状态。',
  'headers-auth-source':'请求头认证需要原受管认证来源；请通过原认证配置入口核对后重新读取状态。',
  'provider-schema-fields':'提供方配置含子运行时原有结构未声明的字段；请待宿主核对配置字段后重新读取状态。',
  'redacted-config':'来源仅有脱敏占位，尚未供应可准备的配置；请通过原受管配置入口核对后重新读取状态。',
  'non-data-config':'提供方配置不是可准备的普通数据；请待宿主核对配置来源后重新读取状态。',
  'provider-endpoint-source':'原提供方接口地址尚未有效供应；请核对原接口设置后重新读取状态。',
  'endpoint-auth-source':'接口地址中的认证或附加参数需要原受管来源；请通过原接口与认证设置核对后重新读取状态。',
};

/** Uses only the supplied authenticated browser adapter and the current original catalog. */
export function ModelDefaultApplication({service,catalog,catalogCurrent,active,blocked,isBlocked,onBusy,onStateChange,confirmedState,confirmedReadRequired}:{service:ModelDefaultApplicationService;
  catalog?:DefaultCatalog;catalogCurrent:boolean;active:boolean;blocked:boolean;isBlocked():boolean;onBusy(busy:boolean):void;
  confirmedState?:ModelDefaultState;confirmedReadRequired?:boolean;
  onStateChange?(state:ModelDefaultState|undefined,context:{action:'read'|'save'|'apply';readRequired:boolean}):void}){
  const [state,setState]=useState<ModelDefaultState>();const [selection,setSelection]=useState<DefaultSelection>();
  const [message,setMessage]=useState('');const [unknown,setUnknown]=useState(false);const [readRequired,setReadRequired]=useState(false);
  const [busy,setBusy]=useState(false);const [reading,setReading]=useState(false);const [started,setStarted]=useState(false);
  const guard=useRef(false),epoch=useRef(0),mounted=useRef(false),lifetime=useRef<AbortController>();
  const currentService=useRef(service);
  const saveButton=useRef<HTMLButtonElement>(null);
  const recoveryFocus=useRef<{service:ModelDefaultApplicationService;epoch:number;origin:HTMLButtonElement}>();
  const accept=(next:ModelDefaultState,initialize=false)=>{setState(next);if(initialize)setSelection(next.selection);};
  const run=async(action:'read'|'save'|'apply')=>{
    if(guard.current||blocked||isBlocked()||currentService.current!==service||!mounted.current||!lifetime.current||lifetime.current.signal.aborted)return;
    if(action!=='read'&&(!actionable||action==='save'&&(!catalogCurrent||!validChoice)||action==='apply'&&(!saved||state?.canApply!==true)))return;
    const generation=epoch.current,controller=lifetime.current;
    guard.current=true;setBusy(true);setReading(action==='read');onBusy(true);setMessage('');
    try{
      const result=action==='read'?await service.readDefault():action==='save'
        ?await service.saveDefault({selection:selection!,expectedRevision:state!.revision!},{signal:controller.signal})
        :await service.applyDefault({expectedRevision:state!.revision!},{signal:controller.signal});
      if(!mounted.current||epoch.current!==generation||controller.signal.aborted)return;
      if(result.ok&&validState(result.value)){
        const next=result.value;accept(next,!selection);setUnknown(next.default.state==='unknown');
        onStateChange?.(next,{action,readRequired:next.default.state==='unknown'});
        setReadRequired(next.default.state==='unknown');setMessage(action==='save'?next.default.state==='saved'?'默认选择已保存，将在下次启动生效。':'默认保存尚未确认，请重新读取实际状态。'
          :action==='apply'?next.native.state==='prepared'?'原生配置已准备；作品是否能生成仍需实际操作验证。':'当前尚未完成原生配置应用。':'');
      }else{
        const failure=result as Failure;if(failure.state&&validState(failure.state))accept(failure.state);
        const unresolved=failure.unknown===true||failure.state?.default.state==='unknown';
        setUnknown(previous=>previous||unresolved);setReadRequired(true);
        onStateChange?.(failure.state,{action,readRequired:true});
        setMessage(failure.error?.message??failure.message??'未能读取可信默认状态，请明确重新读取。');
      }
    }catch{
      if(!mounted.current||epoch.current!==generation||controller.signal.aborted)return;
      setReadRequired(true);if(action!=='read')setUnknown(true);
      onStateChange?.(undefined,{action,readRequired:true});
      setMessage(action==='read'?'未能读取默认状态，请重试读取。':'未收到操作回执，结果未知。请重新读取默认状态，勿重复提交。');
    }finally{
      if(mounted.current&&epoch.current===generation){guard.current=false;setBusy(false);setReading(false);onBusy(false);}
    }
  };
  useEffect(()=>{
    currentService.current=service;mounted.current=true;epoch.current++;lifetime.current=new AbortController();guard.current=false;
    setState(undefined);setSelection(undefined);setMessage('');setUnknown(false);setReadRequired(false);setStarted(false);setBusy(false);setReading(false);onBusy(false);
    return()=>{recoveryFocus.current=undefined;mounted.current=false;epoch.current++;lifetime.current?.abort();guard.current=false;onBusy(false);};
  },[service]);
  useEffect(()=>{if(active&&!started&&!blocked&&currentService.current===service){setStarted(true);void run('read');}},[active,started,blocked,service]);
  useEffect(()=>{
    if(!confirmedState||busy)return;
    if(confirmedReadRequired){setReadRequired(true);return;}
    const changed=state?.revision!==confirmedState.revision||!same(state?.selection,confirmedState.selection)
      ||state?.native.state!==confirmedState.native.state||state?.default.state!==confirmedState.default.state;
    setState(confirmedState);if(changed)setSelection(confirmedState.selection);
    setUnknown(confirmedState.default.state==='unknown');setReadRequired(confirmedState.default.state==='unknown');
  },[confirmedState,confirmedReadRequired,busy]);
  const groups=catalog?.groups.filter((group,index,all)=>group.id&&all.filter(row=>row.id===group.id).length===1)??[];
  const group=groups.find(row=>row.id===selection?.provider);
  const models=group?.models.filter(row=>row.id&&group.models.filter(model=>model.id===row.id).length===1)??[];
  const model=models.find(row=>row.id===selection?.model);
  const validChoice=Boolean(group&&model&&(!selection?.reasoningEffort||model.reasoning?.efforts.some(row=>row.id===selection.reasoningEffort)));
  const reasoningUnconfirmed=Boolean(catalogCurrent&&group&&model&&selection?.reasoningEffort&&!validChoice);
  const revisionReady=Number.isSafeInteger(state?.revision)&&state!.revision!>=0;
  const actionable=state?.lifecycle==='active'&&state.busy!==true&&revisionReady&&!unknown&&!readRequired;
  const saved=state?.default.state==='saved'&&Boolean(state.selection?.provider&&state.selection.model)
    &&same(state.selection,state.default.selection)&&same(selection,state.selection);
  const unavailable=unknown?'结果未知，先重新读取默认状态。':readRequired?'请先重新读取当前默认状态。'
    :state&&state.lifecycle!=='active'?'默认模型服务已退休或未公告当前生命周期。'
      :state&&!revisionReady?'宿主未供应有效默认配置修订号。':'';
  useLayoutEffect(()=>{
    const intent=recoveryFocus.current;recoveryFocus.current=undefined;
    if(!intent)return;
    const save=saveButton.current,document=intent.origin.ownerDocument;
    if(intent.service!==service||intent.epoch!==epoch.current||currentService.current!==service||!mounted.current
      ||!lifetime.current||lifetime.current.signal.aborted||!active||guard.current||busy||blocked||isBlocked()
      ||unknown||readRequired||!catalogCurrent||!actionable||!validChoice||intent.origin.isConnected
      ||!save?.isConnected||save.disabled||save.closest('[hidden]')||save.ownerDocument!==document||document.activeElement!==document.body)return;
    save.focus();
  });
  return <section className="clean-panel od-default-application" aria-label="作品默认模型" aria-busy={busy}>
    <div className="od-default-heading"><strong>作品默认模型</strong><span>保存选择，再应用原生配置</span></div>
    <div className="od-default-state" role="status">
      <p>{state?defaultText[state.default.state]??'默认状态未公告':reading?'正在读取默认状态…':started?'默认状态尚未读取。':'显示目录时读取默认状态。'}{state?.selection&&<> · <code>{state.selection.provider} / {state.selection.model}</code></>}</p>
      {state&&<p>{nativeText[state.native.state]??'原生配置状态未公告'}{state.native.reason?`：${Object.prototype.hasOwnProperty.call(nativeReasonText,state.native.reason)
        ?nativeReasonText[state.native.reason]:'宿主尚未供应所需原生配置来源，具体原因见技术详情'}`:''}</p>}
      {state?.default.state==='saved'&&state.native.state!=='prepared'&&!unknown&&!readRequired&&<p>已保存，将在下次启动生效。当前运行不会切换为这一选择。</p>}
    </div>
    {state?.native.reason&&<details><summary>技术详情</summary><p>原生配置原因：<code>{state.native.reason}</code></p></details>}
    {message&&<p role="alert">{message}</p>}{unavailable&&<p role="status">{unavailable}</p>}
    <div className="od-default-fields">
      <label>提供方<select className="form-select" aria-label="默认模型提供方" disabled={busy||blocked||unknown||!catalogCurrent}
        value={selection?.provider??''} onChange={event=>{if(guard.current)return;setSelection({provider:event.target.value,model:''});}}>
        <option value="">选择原目录提供方</option>{selection?.provider&&!group&&<option value={selection.provider}>当前选择：{selection.provider}（目录未确认）</option>}
        {groups.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label>模型<select className="form-select" aria-label="默认模型" disabled={busy||blocked||unknown||!catalogCurrent||!group}
        value={selection?.model??''} onChange={event=>{if(guard.current||!selection)return;setSelection({provider:selection.provider,model:event.target.value});}}>
        <option value="">选择原目录模型</option>{selection?.model&&!model&&<option value={selection.model}>当前选择：{selection.model}（目录未确认）</option>}
        {models.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      {model?.reasoning?.efforts.length? <label>推理强度<select className="form-select" value={selection?.reasoningEffort??''} disabled={busy||blocked||unknown||!catalogCurrent}
        onChange={event=>{if(guard.current||!selection)return;setSelection({...selection,reasoningEffort:event.target.value||undefined});}}>
        <option value="">使用原默认</option>{reasoningUnconfirmed&&<option value={selection!.reasoningEffort}>当前选择：{selection!.reasoningEffort}（未确认）</option>}
        {model.reasoning.efforts.map(row=><option key={row.id} value={row.id}>{row.name??row.id}</option>)}</select></label>:null}
    </div>
    {reasoningUnconfirmed&&<>
      <p role="status">当前目录未提供此推理选项，草稿已保留：<code>{selection!.reasoningEffort}</code>。</p>
      <div className="od-model-actions"><button type="button" className="btn-secondary" disabled={busy||blocked||unknown||!catalogCurrent||!actionable}
        onBlur={event=>{if(recoveryFocus.current?.origin===event.currentTarget)recoveryFocus.current=undefined;}}
        onClick={event=>{
          if(guard.current||blocked||isBlocked()||!catalogCurrent||!actionable||!reasoningUnconfirmed||!selection
            ||currentService.current!==service||!mounted.current||!lifetime.current||lifetime.current.signal.aborted)return;
          recoveryFocus.current=active&&event.currentTarget.ownerDocument.activeElement===event.currentTarget
            ?{service,epoch:epoch.current,origin:event.currentTarget}:undefined;
          setSelection({provider:selection.provider,model:selection.model});
        }}>使用原默认推理</button></div>
    </>}
    {!catalogCurrent&&<p>当前目录未确认；成功重新读取目录后才能保存新选择。</p>}
    {state?.selection&&selection&&!same(selection,state.selection)&&<p>当前选择尚未保存；先保存，再应用这一选择。</p>}
    <div className="od-model-actions">
      <button ref={saveButton} type="button" className="btn-primary" disabled={busy||blocked||!actionable||!catalogCurrent||!validChoice} onClick={()=>void run('save')}>保存为作品默认模型</button>
      {state?.canApply===true&&<button type="button" className="btn-secondary" disabled={busy||blocked||!actionable||!saved} onClick={()=>void run('apply')}>安全停止后应用</button>}
      <button type="button" className="btn-secondary" disabled={busy||blocked} onClick={()=>void run('read')}>重新读取默认状态</button>
    </div>
    {state&&state.canApply!==true&&<p>{state.canApply===false
      ?`当前不满足原生配置应用条件；${state.default.state==='saved'?'默认选择已保存；请重新读取默认状态以确认应用条件。'
        :state.default.state==='unknown'||unknown||readRequired?'请重新读取默认状态以确认保存结果。':'先保存为作品默认模型，再重新读取应用条件。'}`
      :'宿主尚未提供停止态应用条件；默认选择可单独保存。'}</p>}
  </section>;
}
