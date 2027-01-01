/** Public catalog presentation only. These labels and caps never grant native authority. */
const known = Object.freeze({
  'rph-card-worldbook': {group:'世界书',action:'setWorldbookEnabled'},
  'rph-card-regex': {group:'正则',action:'setRegexEnabled'},
  'worldbook-entry': {group:'世界书',action:'setWorldbookEnabled'},
  'rph-settings-preset': {group:'预设',action:'setPresetEnabled'},
  'preset': {group:'预设',action:'selectPreset'},
  'st-regex-global': {group:'全局正则',action:'setRegexEnabled'},
  'st-regex-scoped': {group:'本卡正则',action:'setRegexEnabled'},
  'st-regex-preset': {group:'预设正则',action:'setRegexEnabled'},
});
export function nativeOperationRows(catalog) {
  return (catalog?.targets??[]).map((target,index)=>{
    const rule=known[target.kind];
    return {...target,index,group:rule?.group??'原生条目',action:rule?.action??null,
      available:!!rule&&catalog.operations[rule.action]===true,
      reason:!rule?'当前工坊未支持此原生条目类型，请使用原入口。':catalog.operations[rule.action]!==true?'本实例未开放此操作，请使用原入口。':null};
  });
}
export function assertNativeCardOperation(catalog,operation,{confirmed=false}={}) {
  const fail=message=>{throw Object.assign(new Error(message),{code:'NATIVE_OPERATION_INPUT'});};
  if(!catalog||!operation||catalog.operations[operation.id]!==true)fail('请先读取本卡目录；未开放的操作保留原入口。');
  if(operation.id==='reloadPreview'){if(Object.keys(operation).length!==1)fail('预览只接受本卡原动作。');return;}
  if(operation.id==='grantScopedRegex'){
    if(confirmed!==true||typeof operation.enabled!=='boolean'||Object.keys(operation).length!==2)fail('请明确确认单卡正则授权，再调用原确认入口。');return;
  }
  if(operation.id==='setPresetOrder'){
    const rows=nativeOperationRows(catalog).filter(row=>row.kind==='rph-settings-preset');
    if(!rows.length||!Array.isArray(operation.targetIds)||operation.targetIds.length!==rows.length||new Set(operation.targetIds).size!==rows.length
      ||operation.targetIds.some(id=>!rows.some(row=>row.targetId===id))||Object.keys(operation).length!==2)fail('排序必须保留本次原目录全部预设目标。');return;
  }
  const row=nativeOperationRows(catalog).find(value=>value.targetId===operation.targetId);
  if(!row?.available||row.action!==operation.id)fail('请选择本次目录中准确且开放的条目。');
  const keys=operation.id==='selectPreset'?2:3;
  if(Object.keys(operation).length!==keys||keys===3&&typeof operation.enabled!=='boolean')fail('请明确设置本条目标值。');
}
export function nativeOperationSummary(catalog,operation) {
  if(operation?.id==='grantScopedRegex')return `${operation.enabled?'申请':'撤销'}本卡正则授权（原授权口再次核准）`;
  if(operation?.id==='reloadPreview')return '刷新同卡原预览（不会发送正文）';
  if(operation?.id==='setPresetOrder')return operation.targetIds.map(id=>catalog.targets.find(row=>row.targetId===id)?.label??'').join(' → ');
  const row=catalog?.targets.find(value=>value.targetId===operation?.targetId);
  return row?`${row.label} · ${operation.id==='selectPreset'?'选择原预设':operation.enabled?'启用':'停用'}`:'';
}
