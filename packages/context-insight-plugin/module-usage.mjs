import { estimateCjkTextTokens, estimateMessageTokens } from '../dsh-harness/token-meter.mjs';

// Allocations are estimates, normalized to the actual request usage. Persist no message bodies.
const labels = {system:'系统提示与规则',constant:'世界书常驻',triggered:'世界书触发',memory:'记忆注入',
  history:'历史与本轮对话',state:'角色面板与状态',tools:'附件与工具',unknown:'未归类'};
const groups = new Map(Object.entries({
  system:['preset','static-prefix','director-style','instructions','rules','sessionGuides'],
  constant:['constantWorldbook','constant','static-world'],
  triggered:['worldbook','worldbook-history','retainedStaticLore','recalledWorldbook','required_entries','triggered','hot-push','hotPush','settingCandidates'],
  memory:['memory','memoryDirectory','memory-recall','memories','recall'],
  state:['card-base','state-snapshot','card','characters','authoredCard','authoritativeState','state','ledger','stateSchema','recentStateChanges','uiTemplates'],
  history:['recent-turns','recentTurns','history','input','currentFacts','opening','messages'],
  tools:['attachments','tools','tool','tool_calls'],
}).flatMap(([group,keys])=>keys.map(key=>[key,group])));
const size = value => estimateCjkTextTokens(typeof value==='string'?value:JSON.stringify(value));
export function moduleUsage(turn, request) {
  const buckets = Object.fromEntries(Object.keys(labels).map(key=>[key,0]));
  const top=[];
  function add(group,label,weight) {
    if (!weight) return;
    buckets[group]+=weight;
    if (['constant','history','system'].includes(group)) {
      top.push({group,label:String(label).slice(0,96),weight});
      top.sort((a,b)=>b.weight-a.weight); if (top.length>5) top.pop();
    }
  }
  const measured=turn.segments.some(row=>row.tokens && !['request','unattributed'].includes(row.id));
  if (measured) {
    for (const row of turn.segments) add(groups.get(row.id)??(Object.hasOwn(labels,row.id)?row.id:'unknown'),row.label,row.tokens);
  } else if (Array.isArray(request?.messages)) {
    for (const [i,row] of request.messages.entries()) {
      const role=row.role, group=row.kind==='worldbook' && row.constant===true?'constant':
        groups.get(row.kind)??(role==='tool'?'tools':['system','developer'].includes(role)?'system':'history');
      const label=row.name??`${role} #${i+1}`;
      if (row.tool_calls) add('tools','工具调用',size(row.tool_calls));
      const content=row.content??row.text;
      const parts=Array.isArray(content)?content:[content];
      for (const part of parts) {
        if (part?.type && !['text','input_text','output_text'].includes(part.type)) {
          add('tools','附件',estimateMessageTokens({role,content:[part]})); continue;
        }
        const body=part?.text??part;
        if (typeof body!=='string' || group==='tools') { add(group,label,size(body)); continue; }
        let rest=0;
        for (const line of body.split('\n')) {
          // A worldbook frame can itself contain JSON examples, not engine envelopes.
          if (row.kind==='worldbook-history' || row.kind==='worldbook') { rest+=size(line); continue; }
          let packet;
          if (line.startsWith('{') && line.endsWith('}')) {
            try { packet=JSON.parse(line); } catch { /* Ordinary text, not an engine envelope. */ }
          }
          if (!packet || !Object.keys(packet).some(key=>groups.has(key))) { rest+=size(line); continue; }
          for (const [key,value] of Object.entries(packet)) {
            const bucket=groups.get(key)??group;
            if (Array.isArray(value) && ['constant','history'].includes(bucket)) {
              value.forEach((item,j)=>add(bucket,item?.title??item?.id??`${key} #${j+1}`,size(item)));
            } else add(bucket,key,size(value));
          }
        }
        add(group,label,rest);
      }
    }
    if (request.attachments?.length) add('tools','附件',request.attachments.length);
    for (const [name,tool] of Object.entries(request.tools??{})) if (!tool?.hiddenFromModel)
      add('tools',name,size(typeof tool==='function'?{name,description:tool.description,parameters:tool.parameters}:tool));
  }
  if (!Object.values(buckets).some(Boolean)) buckets.unknown=turn.promptTokens;
  const total=Object.values(buckets).reduce((a,b)=>a+b,0)||1;
  let sum=0,allocated=0;
  const modules=Object.entries(buckets).map(([id,weight])=>{
    sum+=weight;
    const end=Math.round(sum*turn.promptTokens/total),tokens=end-allocated; allocated=end;
    return {id,label:labels[id],tokens,share:turn.promptTokens?weight/total:0};
  });
  // Reserve a visible token for a nonempty estimate when the prompt is large enough.
  // Take it from the largest bucket, not from the provider's measured total.
  if (!measured && turn.promptTokens>=modules.filter(row=>row.share>0).length) {
    for (const row of modules) if (row.share>0 && !row.tokens) {
      const largest=modules.reduce((a,b)=>a.tokens>b.tokens?a:b);
      largest.tokens--; row.tokens++;
    }
  }
  return {basis:measured?'segments':buckets.unknown===total?'unattributed':'estimated',modules,
    top5:top.map(({weight,...row})=>({...row,tokens:Math.round(weight*turn.promptTokens/total),share:weight/total}))};
}
