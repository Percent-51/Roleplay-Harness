/** Literal projection only inside the original PackGetSheet. No vendor change,
 * new sheet, catalogue download, conflict choice or automatic import. */
export function projectBoundAudioPackGetSheet(original) {
  const start=original.indexOf('function PackGetSheet('), end=original.indexOf('function GetCatalogue(',start);
  if(start<0||end<0||original.indexOf('function PackGetSheet(',start+1)>=0)throw new Error('DSHT_BOUND_AUDIO_PACK_GET_SEAM');
  const before=original.slice(start,end); let body=before;
  const seams=[
    ['link=useTask(binding,catErrorText),picker=', 'link=useTask(binding,catErrorText),boundBgm=useTask(binding,catErrorText),boundSfx=useTask(binding,catErrorText),bgmCheck=useTask(binding,catErrorText),sfxCheck=useTask(binding,catErrorText),[bgmStatus,setBgmStatus]=React.useState(null),[sfxStatus,setSfxStatus]=React.useState(null),picker='],
    ['busy=zip.busy||link.busy;', 'busy=zip.busy||link.busy||boundBgm.busy||boundSfx.busy;'],
    ["        bar,",       "        binding.importBoundAudio&&h('div',{className:'ap-get-bound-audio'}," +
      "h(Button,{disabled:busy||bgmStatus?.state==='closing',onClick:async()=>{const result=await boundBgm.task(()=>binding.importBoundAudio('41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36'));if(result){setBgmStatus(null);onInstalled?.(result);}}},boundBgm.busy?'正在导入通用 BGM…':'导入通用 BGM')," +
      "h(Button,{disabled:busy||sfxStatus?.state==='closing',onClick:async()=>{const result=await boundSfx.task(()=>binding.importBoundAudio('2f3f4666-0098-4a45-9d07-9ff0cc42d1b2'));if(result){setSfxStatus(null);onInstalled?.(result);}}},boundSfx.busy?'正在导入通用音效…':'导入通用音效')," +
      "binding.readBoundAudioImportStatus&&h(Button,{disabled:bgmCheck.busy||sfxCheck.busy,onClick:async()=>{await Promise.all([bgmCheck.task(()=>binding.readBoundAudioImportStatus('41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36')).then(value=>{if(value)setBgmStatus(value);}),sfxCheck.task(()=>binding.readBoundAudioImportStatus('2f3f4666-0098-4a45-9d07-9ff0cc42d1b2')).then(value=>{if(value)setSfxStatus(value);})]);}},bgmCheck.busy||sfxCheck.busy?'正在核对导入状态…':'核对导入状态')," +
      "bgmStatus&&h('p',{role:'status',className:'ap-hint-line','data-bound-audio-state':bgmStatus.state},'通用 BGM：'+bgmStatus.message+(bgmStatus.error?' '+bgmStatus.error.message:''))," +
      "sfxStatus&&h('p',{role:'status',className:'ap-hint-line','data-bound-audio-state':sfxStatus.state},'通用音效：'+sfxStatus.message+(sfxStatus.error?' '+sfxStatus.error.message:''))," +
      "boundBgm.error&&h('p',{role:'alert',className:'ap-cat-problem'},boundBgm.error),boundSfx.error&&h('p',{role:'alert',className:'ap-cat-problem'},boundSfx.error)," +
      "bgmCheck.error&&h('p',{role:'alert',className:'ap-cat-problem'},'通用 BGM 核对失败：'+bgmCheck.error),sfxCheck.error&&h('p',{role:'alert',className:'ap-cat-problem'},'通用音效核对失败：'+sfxCheck.error)),\n        bar,"],
  ];
  for(const [from,to] of seams){if(body.split(from).length!==2)throw new Error('DSHT_BOUND_AUDIO_PACK_GET_SEAM');body=body.replace(from,to);}
  let inverse=body;for(const [from,to] of [...seams].reverse())inverse=inverse.replace(to,from);
  if(inverse!==before)throw new Error('DSHT_BOUND_AUDIO_PACK_GET_REVERSE');
  return {source:original.slice(0,start)+body+original.slice(end),before,after:body,seams};
}
