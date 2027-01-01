const labels={backgrounds:'背景',cg:'CG',props:'物品'};
const compatible='动态／模型或组合由高级兼容管理查看；这里不执行 Bundle 或合成。';

/** Exact authored paths only; no fallback, recursion, inferred pose or meaning. */
export function collectStaticImageEntries(pack,{spriteImageTable,spriteStateStatic}={}){
  const entries=[],unsupported=[];
  const add=(keys,hash,label)=>{
    if(typeof hash==='string'&&hash)entries.push({id:JSON.stringify(keys),keys,hash,label});
    else unsupported.push({label,message:'尚未提供这项图片，不申请媒体租约。'});
  };
  for(const asset of pack?.manifest.assets||[]){
    if(labels[asset.kind]){
      const base=[asset.kind,asset.id],name=labels[asset.kind]+' · '+(asset.name||asset.id);
      if(asset.variants)for(const variant of asset.variants.entries||[])add([...base,variant.id],variant.content?.media,name+' / '+(variant.name||variant.id));
      else add(base,asset.media,name);
    }else if(!['music','sfx','ambience','figures'].includes(asset.kind))unsupported.push({label:asset.name||asset.id,message:compatible});
  }
  for(const icon of pack?.manifest.tagIcons||[])add(['tagIcons',icon.tag],icon.media,'标签图标 · '+icon.tag);
  for(const [index,hash]of (pack?.manifest.backgroundStyle?.references||[]).entries())add(['backgroundStyle','references',String(index)],hash,'背景风格参考图 · '+(index+1));
  for(const [figureKey,figure]of Object.entries(pack?.figures||{})){
    const figureId=figure.id||figureKey,name=figure.name||figureId;
    if(figure.identitySettei?.board)add(['figure',figureId,'identitySettei'],figure.identitySettei.board,name+' / 人物设定图');
    const carried=figure.extensions?.['dsh.image-character'];
    if(carried?.referenceImage?.media)add(['figure',figureId,'referenceImage'],carried.referenceImage.media,name+' / 外貌参考图');
    for(const [index,extra]of (carried?.outfits||[]).entries())if(extra.characterOutfitImage?.media)add(['figure',figureId,'referenceOutfit',String(index)],extra.characterOutfitImage.media,name+' / '+(extra.label||extra.name||'参考服装 '+(index+1))+' / 服装参考图');
    for(const outfit of figure.outfits||[]){
      const base=['figure',figureId,outfit.key],title=name+' / '+(outfit.label||outfit.key);
      if(outfit.settei)add([...base,'settei'],outfit.settei,title+' / 服装设定图');
      for(const kind of ['live2d','spine'])if(outfit[kind])unsupported.push({label:title+' / '+kind,message:compatible});
      const sprite=outfit.sprite,manifest=pack.sprites?.[sprite?.manifestKey];
      const emotions=figure.emotions||[];
      const table=manifest&&spriteImageTable?.(manifest);
      const states=sprite?.imagePools?Object.entries(sprite.imagePools).flatMap(([emotion,pool])=>(pool.imageIds||[]).map(imageId=>({emotion,imageId,defaultImage:pool.defaultImageId===imageId,state:table?.[imageId]}))):
        emotions.map(emotion=>({emotion:emotion.id,imageId:emotion.id,state:table?.[emotion.id]}));
      for(const item of states){
        const emotion=emotions.find(value=>value.id===item.emotion),keys=[...base,item.emotion,item.imageId],description=title+' / '+(emotion?.label||item.emotion)+(sprite?.imagePools?' / '+item.imageId+(item.defaultImage?'（原默认图）':''):'');
        const avatar=outfit.avatars?.[item.imageId];if(avatar)add([...keys,'avatar'],avatar,description+' / 头像');
        if(!sprite)continue;
        if(!manifest||!['static-sprites','layered-static-sprites'].includes(manifest.kind)||!spriteStateStatic?.(item.state)){
          unsupported.push({label:description+' / 立绘',message:compatible});continue;
        }
        const path=item.state.stage?.src||item.state.src;
        if(path)add([...keys,'sprite',path],sprite.assets?.[path],description+' / 立绘');
        else unsupported.push({label:description+' / 立绘',message:'未提供该差分的直接静态图，不使用另一差分替代。'});
      }
      const listedAvatars=new Set(states.map(item=>item.imageId));
      for(const [imageId,hash]of Object.entries(outfit.avatars||{}))if(!listedAvatars.has(imageId))add([...base,'avatars',imageId],hash,title+' / 已声明头像 · '+imageId);
    }
  }
  return {entries,unsupported};
}
