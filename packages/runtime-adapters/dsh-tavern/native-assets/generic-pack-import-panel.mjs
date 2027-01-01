const labels={install:'安装此包',update:'替换已装版本','keep-both':'另存一份',noop:'完成（内容相同）'};
export function createGenericPackImportPanel(React){
  const h=React.createElement;
  function Preview({control,row,index}){
    const preview=row.preview,manifest=preview.incoming?.manifest||{},[decision,setDecision]=React.useState(preview.choices.includes('install')?'install':preview.choices.includes('noop')?'noop':preview.choices.includes('keep-both')?'keep-both':''),[trust,setTrust]=React.useState(false),[adopt,setAdopt]=React.useState([]);
    const busy=row.busy||control.snapshot().state!=='open',unknown=row.submitted&&!row.receipt&&!row.knownRejected;
    const invoke=task=>{void task.catch(()=>{});};
    return h('article',{'data-pack-import-preview':preview.inspectionId},h('h4',null,manifest.name||preview.packId),
      h('p',null,manifest.description||'这份包未提供说明。'),
      h('p',null,'素材 '+(manifest.assets?.length||0)+' 项 · 人物 '+(manifest.figures?.length||0)+' 项'),
      h('details',null,h('summary',null,'许可、来源与内容差额'),h('pre',null,JSON.stringify({license:manifest.license??null,credits:manifest.credits??null,diff:preview.diff??null},null,2))),
      !row.done&&!row.submitted&&h('div',{className:'ua-import-choices'},
        h('label',null,'导入方式',h('select',{value:decision,disabled:busy,onChange:event=>setDecision(event.target.value)},preview.choices.filter(value=>labels[value]).map(value=>h('option',{key:value,value},labels[value])))),
        decision==='update'&&h('p',{role:'status'},'将替换已安装内容；使用它的卡片也会变化，请先核对差额。'),
        decision==='keep-both'&&h('p',null,'安装为新的素材包，原包及原绑定保持。'),
        !!preview.scriptRisk?.length&&decision!=='noop'&&h('label',null,h('input',{type:'checkbox',checked:trust,disabled:busy,onChange:event=>setTrust(event.target.checked)}),'我信任这份包的程序文件并确认导入'),
        decision==='update'&&(preview.figureLooks||[]).map(look=>h('label',{key:look.figureId},h('input',{type:'checkbox',disabled:busy,checked:adopt.includes(look.figureId),onChange:event=>setAdopt(ids=>event.target.checked?[...ids,look.figureId]:ids.filter(value=>value!==look.figureId))}),'采用包内外貌：'+(look.name||look.figureId))),
        h('div',{className:'ua-import-actions'},h('button',{type:'button',disabled:busy||!decision||!!preview.scriptRisk?.length&&decision!=='noop'&&!trust,onClick:()=>invoke(control.apply(index,{decision,acceptScriptRisk:trust,adoptLooks:adopt}))},labels[decision]||'确认导入'),h('button',{type:'button',disabled:busy,onClick:()=>invoke(control.cancel(index))},'取消这份包'))),
      row.busy&&h('p',{role:'status'},'正在结清原导入与读回…'),
      row.receipt&&h('p',{role:'status'},'已收到原导入回执：'+row.receipt.status),
      row.done==='applied'&&h('p',{role:'status'},'导入与原读回已完成'),row.done==='cancelled'&&h('p',{role:'status'},'已取消，未应用此检查'),
      row.error&&h('p',{role:'alert'},row.error.message+(row.receipt?'；已安装，只继续未完成尾。':'；结果未确认，不再次提交。')),
      row.cleanupError&&h('p',{role:'alert'},row.cleanupError.message+'；原预览清退未完成。'),
      !row.done&&row.receipt&&row.error&&h('button',{type:'button',disabled:busy,onClick:()=>invoke(control.continueTail(index))},'继续原读回与取色'),
      !row.done&&row.knownRejected&&h('button',{type:'button',disabled:busy,onClick:()=>invoke(control.cancel(index))},'取消旧检查，再选择文件核对'),
      unknown&&h('div',null,h('p',null,'本地导入没有公开回执查询；核对现库不能证明本次已经完成。'),h('button',{type:'button',disabled:busy,onClick:()=>invoke(control.readCurrent(index))},'只核对当前库')),
      row.current&&h('p',{role:'status'},row.current.manifest?.name?'当前库存在：'+row.current.manifest.name:'当前未读到对应包；仍不推定本次未应用'));
  }
  return function GenericPackImportPanel({binding,onImported}){
    const control=binding.genericPackImport,[snapshot,setSnapshot]=React.useState(()=>control?.snapshot()),announced=React.useRef(new Set());
    React.useEffect(()=>{if(!control)return;setSnapshot(control.snapshot());return control.subscribe(()=>{const next=control.snapshot();setSnapshot(next);for(const row of next.rows)if(row.done==='applied'&&!announced.current.has(row.preview.inspectionId)){announced.current.add(row.preview.inspectionId);onImported?.();}});},[control]);
    if(!control)return h('p',{role:'status'},'本版自家便携包导入尚未接入；高级原生管理仍兼容。');
    const busy=snapshot.reading||snapshot.state!=='open'||snapshot.rows.some(row=>!row.done);
    return h('section',{'data-generic-pack-import':true,className:'ua-import'},h('h3',null,'导入便携素材包'),
      h('p',null,'选择本地 ZIP，先核内容与许可，再明确安装；不自动绑定当前作品。'),
      h('label',{className:'ua-import-picker'},'选择 ZIP 文件',h('input',{type:'file',accept:'.zip',disabled:busy,onChange:event=>{const file=event.target.files?.[0];event.target.value='';if(file)void control.select(file).catch(()=>{});}})),
      snapshot.reading&&h('p',{role:'status'},'正在读取、上传并核对 '+snapshot.fileName+'…'),snapshot.error&&h('p',{role:'alert'},snapshot.error.message),
      !!snapshot.rechecked&&h('p',{role:'status'},'旧检查失败，已重新检查；原错误记录保留。'),
      snapshot.rows.map((row,index)=>h(Preview,{key:row.preview.inspectionId,control,row,index})));
  };
}
