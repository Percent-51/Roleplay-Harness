const root='product/runtime/dsh-tavern/story-assets/';
const replace=(body,before,after,target)=>{if(body.split(before).length!==2)throw Object.assign(new Error('图片失败收口同版接点已漂移'),{code:'DSHT_IMAGE_SOURCE_SEAM',target,seam:before});return body.replace(before,after);};

/** Apply only the original close consumers' presence checks. The caller supplies
 * its current complete body, preserving creation/export and other successors. */
export function projectStaticImageFalseyClose({currentBodies}){
  const targets=[],take=target=>{const value=currentBodies.get(target);if(typeof value!=='string'&&!Buffer.isBuffer(value))throw Object.assign(new Error('缺少图片失败收口原源'),{code:'DSHT_IMAGE_SOURCE_MISSING',target});return value.toString();};
  let target=root+'asset-workbench-client.mjs',before=take(target),after=before;
  after=replace(after,'let firstError;\n        const remember=error=>{firstError??=error;};','let firstError,hasFirstError=false;\n        const remember=error=>{if(!hasFirstError){hasFirstError=true;firstError=error;}};',target);
  after=replace(after,'if(!firstError){binding.dispose();unbind();}','if(!hasFirstError){binding.dispose();unbind();}',target);
  after=replace(after,'if(result.failures.length)firstError??=result.failures[0].error;\n        if(firstError)throw firstError;','if(result.failures.length)remember(result.failures[0].error);\n        if(hasFirstError)throw firstError;',target);
  targets.push({target,before,after,kind:'resource'});
  target=root+'asset-workbench-entry.mjs';before=take(target);after=before;
  after=replace(after,"alert.textContent=error.message;throw error;","alert.textContent=typeof error?.message==='string'&&error.message?error.message:'素材工作台关闭未完成；保留现场，请明确重试关闭。';throw error;",target);
  after=replace(after,"prepareDocument:error=>call({action:'prepared',id:descriptor.id,input:{documentId,...(error?{error:{code:error.code,message:error.message}}:{})}})","prepareDocument:(...args)=>call({action:'prepared',id:descriptor.id,input:{documentId,...(args.length?{error:{code:args[0]?.code||'DSHT_ASSET_CLOSE',message:args[0]?.message||'素材工作台关闭未完成；原图片租约或读取仍未结清。'}}:{})}})",target);
  targets.push({target,before,after,kind:'resource'});
  return {contract:'native-static-image-falsey-close@1',complete:true,targets};
}
