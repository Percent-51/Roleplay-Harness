// Publication order is observable; it is not proof that an independently generated line used a report.
export function independentSpeech({publications,tasks,records,decisionBases,readable,afterSources}) {
  const told=publications.filter(row=>row.channel==='told'&&readable.has(row.sourceId));
  if(told.length<2)return;
  const byId=new Map(records.map(row=>[row.id,row]));
  const blocked=new Map();
  for(const [index,line] of told.entries()){
    if(afterSources&&!afterSources.has(line.sourceId))continue;
    const task=tasks.get(line.taskId), record=byId.get(line.sourceId);
    if(!record?.speakerId)continue;
    let origin;
    if(task?.kind==='actor')origin=task.id;
    else if(task?.kind==='adjudicate'){
      const candidates=task.proposalTaskIds.map(id=>tasks.get(id)).filter(proposal=>(
        proposal?.actorId===record.speakerId&&proposal.result?.speech.some(speech=>
          speech.text===record.text&&line.recipients.every(id=>speech.recipients.includes(id)))));
      if(candidates.length===1)origin=candidates[0].id;
    }
    const basis=decisionBases.get(origin)?.basis;
    if(!basis)continue;
    const known=new Set(basis.sources);
    for(const report of told.slice(0,index)){
      if(!report.recipients.includes(record.speakerId)||byId.get(report.sourceId)?.speakerId===record.speakerId||known.has(report.sourceId))continue;
      const group=blocked.get(report.sourceId)??[];
      group.push(line.sourceId);blocked.set(report.sourceId,group);
    }
  }
  if(blocked.size)return [...blocked].map(([reportSourceId,independentSourceIds])=>({reportSourceId,independentSourceIds}));
}

export const INDEPENDENT_SPEECH_RULE='independentSpeech列本轮真正可见的台词。reportSourceId虽先发表且确实送达，independentSourceIds里的话在对应人物尚未读到这份报告时已经形成。保各自真实说法和发表顺序，不写成听完报告才有这些回答或决定。主持的无行动改变核对不补写本人已经据报告作判断；没有索引也不证明实际用过报告。';
