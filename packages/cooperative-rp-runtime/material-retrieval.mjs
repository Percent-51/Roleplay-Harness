import { DatabaseSync } from 'node:sqlite';

export const RETRIEVAL_PROFILE = 'coop-retrieval-context-v1';
export const RETRIEVAL_LIMITS = Object.freeze({topK:5, maxBytes:3100});
const segmenter = new Intl.Segmenter('zh', {granularity:'word'});
const stop = new Set('怎么 什么 是不是 有没有 能不能 可以 这个 那个 这里 那里 时候 哪儿 哪些 之前 刚才 现在 目前 当时 没有 还是 自己 我们 一下 能否 究竟 是否 how what the where when can'.split(' '));
const punctuation = /[^\p{Script=Han}\p{Letter}\p{Number}]+/gu;
const normalize = value => value.normalize('NFKC').toLowerCase();

function terms(value) {
  const words = new Set(), grams = new Set();
  for (const {segment,isWordLike} of segmenter.segment(normalize(value))) {
    if (!isWordLike || stop.has(segment)) continue;
    const word = segment.replace(punctuation,'');
    if ([...word].length >= 2) words.add(word);
  }
  for (const run of normalize(value).match(/\p{Script=Han}+/gu) ?? []) {
    const chars = [...run];
    for(let i=0;i+1<chars.length;i++) {
      const gram=chars[i]+chars[i+1];
      if (!stop.has(gram)) grams.add(gram);
    }
  }
  return {words:[...words], grams:[...grams]};
}

// 稳定名字、中文分词得到的名称部件，以及这些名称明确指向时的通用词形。
// 不改作品，不从任意说话记录学习别名；不把多个对象合并为一个。
const lexicalVariants = [
  {anchor:/音响设备|扩音器/, names:['音箱','扩声','喇叭']},
  {anchor:/木托架/, names:['托盘','木架','垫架']},
  {anchor:/药箱/, names:['药盒','装药的箱子']},
  {anchor:/校内宿舍/, names:['寝室']},
  {anchor:/旧缆绳/, names:['系船绳','泊绳']},
];

function aliasesFor(entity) {
  const direct=normalize(entity.name);
  if ([...direct].length<2) return {names:[],mentions:[]};
  const variants=lexicalVariants.filter(row=>row.anchor.test(direct));
  return {names:[...new Set([direct,...terms(direct).words,...variants.flatMap(row=>row.names)])],
    mentions:[new RegExp(direct.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'u'),...variants.map(row=>row.anchor)]};
}

const eligible = row => row.kind==='setting'||((row.kind==='event'||row.kind==='told')&&row.entityIds.length>0);
const toMatch = terms => terms.map(term=>`"${term.replaceAll('"','""')}"`).join(' OR ');

/** The caller supplies the already-authorized snapshot and its role-specific projector. */
export function searchHistory({records,entities,question,project,mode='bm25',topK=RETRIEVAL_LIMITS.topK,maxBytes=RETRIEVAL_LIMITS.maxBytes}) {
  const normalized=normalize(question);
  const {words,grams}=terms(normalized);
  const inputTerms=[...new Set([...words,...grams])].slice(0,72);
  if (!inputTerms.length) return {items:[],candidateIds:[],hopIds:[],reason:'no_search_terms'};
  const corpus = records.filter(eligible);
  if (!corpus.length) return {items:[],candidateIds:[],hopIds:[],reason:'no_authorized_history'};
  const aliases=new Map(entities.map(entity=>[entity.id,aliasesFor(entity)]));
  const namedIds=new Set([...aliases].filter(([,entry])=>entry.names.some(name=>normalized.includes(name))).map(([id])=>id));
  const queryWords=new Set(words);
  const byId=new Map(corpus.map(row=>[row.id,row]));
  const direct=corpus.filter(row=>row.text.includes(question));
  if(direct.length) {
    const items=[];
    for(const row of direct) {
      if(items.length===topK)break;
      const item=project(row);
      if(Buffer.byteLength(JSON.stringify([...items,item]),'utf8')<=maxBytes)items.push(item);
    }
    return {items,candidateIds:direct.map(row=>row.id),hopIds:[],reason:items.length?null:'item_budget'};
  }
  const indexed=corpus.map(row=>{
    const parts=terms(row.text);
    const normalizedText=normalize(row.text);
    // 旧台词的 entityIds 可能只有说话人；仍可用正文明确写出的正式名称/词形，不添加实际实体关联。
    const mentions = [...aliases].filter(([id,entry])=>entry.mentions.some(pattern=>pattern.test(normalizedText))||
      row.entityIds.includes(id)&&entry.names.some(name=>normalizedText.includes(name))).map(([id])=>id);
    const names=[...new Set(mentions.flatMap(id=>aliases.get(id).names))];
    return {row,parts,mentions,names};
  });
  let ranked;
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE VIRTUAL TABLE history USING fts5(words, grams, names, tokenize='unicode61')");
    const insert=db.prepare('INSERT INTO history(rowid,words,grams,names) VALUES(?,?,?,?)');
    indexed.forEach(({parts,names},index)=>insert.run(index+1,parts.words.join(' '),parts.grams.join(' '),names.join(' ')));
    const namedTokens=new Set([...namedIds].flatMap(id=>aliases.get(id).names.flatMap(name=>{
      const t=terms(name);return [...t.words,...t.grams];
    })));
    const contentWords=words.filter(word=>!namedTokens.has(word));
    ranked=db.prepare('SELECT rowid FROM history WHERE history MATCH ? ORDER BY bm25(history, 3.0, 1.0, 2.0), rowid DESC')
      .all(toMatch(inputTerms)).map(hit=>indexed[hit.rowid-1]).filter(({parts,mentions})=>{
        const overlap = new Set([...parts.words,...parts.grams].filter(term=>inputTerms.includes(term)));
        const meaningful=parts.words.some(term=>queryWords.has(term)&&!namedTokens.has(term));
        if(namedIds.size&&contentWords.length>=2&&!meaningful)return false;
        return overlap.size>=2 || parts.words.some(term=>queryWords.has(term)&&[...term].length>=3) ||
          mentions.some(id=>namedIds.has(id));
      }).map(item=>item.row);
  } finally { db.close(); }
  const items=[], selected=new Set(), hopIds=[];
  function append(row) {
    if(items.length===topK||selected.has(row.id)) return false;
    const item=project(row);
    if(Buffer.byteLength(JSON.stringify([...items,item]),'utf8')>maxBytes)return false;
    selected.add(row.id);items.push(item);return true;
  }
  if(mode==='bm25-hop') {
    // 试验臂：先补明确源引用；多段问题只在有一段完全没被首屏支撑时沿具体对象补。
    const seed=ranked[0];
    if(seed&&append(seed)){
      const firstPage=ranked.slice(0,topK);
      const firstIds=new Set(firstPage.map(row=>row.id));
      const concrete=seed.entityIds.filter(id=>entities.some(e=>e.id===id&&e.kind==='object'));
      const clauses=normalized.split(/[。？?!；;，,]/u).map(part=>terms(part).words).filter(part=>part.length>=2);
      const hits=(row,part)=>part.filter(word=>normalize(row.text).includes(word)).length;
      const gap=clauses.length>=2&&clauses.find(part=>!firstPage.some(row=>hits(row,part)>=2));
      const neighbors=gap?indexed.filter(({row})=>!firstIds.has(row.id)&&row.entityIds.some(id=>concrete.includes(id)))
        .map(({row})=>({row,score:hits(row,gap)})).filter(hit=>hit.score>=2).sort((a,b)=>b.score-a.score):[];
      const linked=seed.sourceIds.map(id=>byId.get(id)).find(row=>row&&!firstIds.has(row.id))??neighbors[0]?.row;
      if(linked&&append(linked))hopIds.push(linked.id);
    }
  }
  for(const row of ranked){if(items.length===topK)break;append(row);}
  return {items,candidateIds:ranked.map(row=>row.id),hopIds,reason:items.length?null:ranked.length?'item_budget':'no_qualified_match'};
}
