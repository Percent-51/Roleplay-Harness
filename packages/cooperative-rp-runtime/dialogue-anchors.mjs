// 本人已发表段落是台词源；旁白负责衔接，不能另造玩家或NPC对白。
const quotes=text=>[...text.matchAll(/“([^”]+)”|「([^」]+)」|‘([^’]+)’|"([^"\n]+)"/g)].map(match=>({text:match[1]??match[2]??match[3]??match[4],index:match.index,length:match[0].length}));
const paragraphs=text=>text.split(/\n\s*\n/).map(row=>row.trim()).filter(Boolean);
const speechModifiers='(?:(?:低声|轻声|小声|大声|高声|轻轻|缓缓|笑着|回头|抬头|转头|继续|接着|又|才|便|轻|低)(?:地)?)*';
const speechVerb='(?:回答|答道|说道|问道|喊道|开口(?:说|问|道)?|说|问|答|道|喊)';
const speechTail='(?:了(?:(?:一)?声|(?:一)?句)?|一声|一句|着)?';
export const playerDialogueSources=input=>[...(input.communications??[]).map(row=>row.text),...quotes(input.text??'').map(row=>row.text)];
export function anchorNarrativeDialogue({text,actorStatements=[],actorNames=[],playerSpeech=[],playerNames=[],hardFacts=[]}){
  const originals=actorStatements.map(row=>row.text);
  const placed=new Set();
  let anchored=text.replace(/\[\[actor:([^\]]+)\]\]/g,(whole,id)=>{
    const row=actorStatements.find(row=>row.actorId===id);
    if(!row||placed.has(id))return '';
    placed.add(id);
    // 已有显式原段落时不再展开；相同文字属于不同人物时不猜身份。
    if(originals.filter(value=>value===row.text).length===1&&text.includes(row.text))return '';
    return row.text;
  });
  let deduplicated=false;
  for(const row of actorStatements){
    if(!row.text||originals.filter(value=>value===row.text).length!==1)continue;
    const literal=row.text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');let seen=false;
    // 只匹配完整本人段落边界（包含多段原回应），不删环境里的复述或其他人的同词台词。
    const repeated=new RegExp(`(^|\\n\\s*\\n)(${literal})(?:\\s*${literal})*(?=\\n\\s*\\n|$)`,'g');
    anchored=anchored.replace(repeated,(whole,prefix)=>{
      if(seen){deduplicated=true;return prefix;}
      seen=true;
      if(whole!==prefix+row.text)deduplicated=true;
      return prefix+row.text;
    });
  }
  if(deduplicated)anchored=paragraphs(anchored).join('\n\n');
  const allowed=[...originals.flatMap(row=>quotes(row).map(q=>q.text)),...playerSpeech];
  const names=['你','玩家',...playerNames].map(row=>row.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  // 只取紧邻引号的发言构造；不跨“答案/知道”等旁白名词，也不跨先前引号抢说话者。
  const addressed='(?:(?:向|对|朝|冲)[^。！？，,：:\\n“”「」‘’"]{1,16})?';
  const playerHead=`(?:${names})${speechModifiers}${addressed}${speechModifiers}${speechVerb}${speechTail}`;
  const playerVoice=new RegExp(`(?:^|[。！？，,；;\\n])\\s*${playerHead}\\s*[：:，,]?\\s*$`);
  const playerAfter=new RegExp(`^\\s*[，,。！？]?\\s*${playerHead}(?=[。！？，,；;\\n]|$)`);
  const playerAttributed=(q,paragraph)=>playerVoice.test(paragraph.slice(0,q.index))||playerAfter.test(paragraph.slice(q.index+q.length));
  const actorSubjects=actorNames.map(row=>row.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const actorVoice=actorSubjects?new RegExp(`(?:^|[。！？，,；;\\n])\\s*(?:${actorSubjects})${speechModifiers}${addressed}${speechModifiers}${speechVerb}${speechTail}\\s*[：:，,]?\\s*$`):undefined;
  const spoken=(q,paragraph)=>{
    const before=paragraph.slice(0,q.index);
    return /[：:]\s*$/.test(before)||actorVoice?.test(before)||!before.trim()&&/[。！？]$/.test(q.text);
  };
  const permitted=(q,paragraph)=>{
    const player=playerAttributed(q,paragraph);
    // 轻快直出演没有独立本人链，仍保原场景演绎入口；玩家新对白始终需要实话来源。
    // 未能确定是发言的引号按旁白保留，不以含糊归属整段删文。
    return !player&&(!actorStatements.length||!spoken(q,paragraph))||(player?playerSpeech:allowed).some(row=>row===q.text||row.includes(q.text));
  };
  const extra=[];
  const safe=paragraphs(anchored).filter(paragraph=>{
    // 完整本人段落原样保留；引号内的店名、标题或环境拟声不当作新对白。
    if(originals.some(row=>row===paragraph))return true;
    const bad=quotes(paragraph).filter(q=>!permitted(q,paragraph)&&(playerAttributed(q,paragraph)||
      !/(?:叫作|名为|题为|写着|印着|标着|提示音|一声|发出|响起|响了)[^。！？\n]{0,12}$/.test(paragraph.slice(0,q.index))&&
      !(/(?:手机|终端|门铃|机器|铃铛)$/.test(paragraph.slice(0,q.index))&&q.text.length<=4)));
    extra.push(...bad.map(q=>q.text));return !bad.length;
  });
  const safeText=safe.join('\n\n');
  const missing=actorStatements.filter(row=>{
    const lines=quotes(row.text);
    return lines.length?lines.some(q=>!safeText.includes(q.text)):!safeText.includes(row.text);
  });
  if(!extra.length&&!missing.length)return {text:anchored,changed:anchored!==text,extra:[],missing:[]};
  // 删除越权段落时，真实交易事件仍有原账本来源，不让已付款事实随草稿丢失。
  const facts=extra.length?hardFacts.filter(row=>!safeText.includes(row)):[];
  return {text:[...missing.map(row=>row.text),...facts,...safe].join('\n\n')||'接下来由你决定。',changed:true,extra,
    missing:missing.map(row=>row.actorId)};
}
