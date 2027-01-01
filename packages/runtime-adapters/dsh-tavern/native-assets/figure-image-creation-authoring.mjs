const invalid=message=>Object.assign(new Error(message),{code:'INVALID_INPUT'});
export const hasFigureAuthoring=({tools}={})=>['newFigure','newOutfit','emotionKey'].every(name=>typeof tools?.authoring?.[name]==='function');
/** Original defaults and short IDs are supplied by the exact official factory. */
export function figureEmotionPlan(figure,name,tools){
 const label=typeof name==='string'?name.trim():'';
 if(!label||[...label].length>4)throw invalid('名称需为 1–4 字');
 const list=figure.emotions||[],single=list.length===1&&list[0].label===undefined;
 if(single)return{kind:'name-emotion',id:list[0].id,emotions:list.map(row=>({...row,label})),newEmotion:false};
 const known=list.find(row=>row.label===label||row.id===label.toLowerCase());
 if(known)return{kind:'use-emotion',id:known.id,emotions:list,newEmotion:false};
 if(list.some(row=>[row.id,row.label?.toLowerCase()].includes(label.toLowerCase())))throw invalid('差分名称重复');
 const id=tools.authoring.emotionKey();if(list.some(row=>row.id===id))throw invalid('差分名称重复');
 const customEmotion={id,label};return{kind:'new-emotion',id,emotions:[...list,customEmotion],customEmotion,newEmotion:true};
}
