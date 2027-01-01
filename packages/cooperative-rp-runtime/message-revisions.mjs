import {copy,fail} from './protocol.mjs';
export const MESSAGE_REVISION_KIND='cooperative.message-revision@1';

/** 原提交仍是审计来源；只有同一事务的修订记录可改变有效会话。 */
export function revisedConversation(conversation,records){
  const turns=new Map(conversation.map(turn=>[turn.turnId,copy(turn)])),removed=new Set();
  for(const row of records.flatMap(row=>row.kind==='cooperative.branch-origin@1'&&row.messageRevisions?[row,...row.messageRevisions]:[row])){
    if(row?.kind!==MESSAGE_REVISION_KIND)continue;
    const target=turns.get(row.targetTurnId);
    if(!target||removed.has(row.targetTurnId))fail('MESSAGE_REVISION_INVALID','修订没有同一有效原消息');
    const history=[...(target.revisions??[]),{requestId:row.requestId,operation:row.operation,text:row.previousText}];
    if(row.operation==='edit'){
      target.input=copy(row.input);target.revisions=history;
    }else if(row.operation==='regenerate'){
      const replacement=turns.get(row.replacementTurnId);
      if(!replacement)fail('MESSAGE_REVISION_INVALID','重生成缺同次提交正文');
      replacement.checkpoint={beforeVersion:row.beforeVersion,afterVersion:Number(/^turn-(\d+)-/.exec(replacement.turnId)[1])};
      replacement.revisions=history;removed.add(target.turnId);
    }else fail('MESSAGE_REVISION_INVALID','未知原生修订');
  }
  return [...turns.values()].filter(turn=>!removed.has(turn.turnId));
}

export function revisionContext(conversation){
  return conversation.map(({input,text})=>({input:copy(input),text}));
}

export function remapRevision(record){
  if(record?.kind==='cooperative.branch-origin@1'&&record.messageRevisions)
    return {...record,messageRevisions:record.messageRevisions.map(remapRevision)};
  if(record?.kind!==MESSAGE_REVISION_KIND)return record;
  const copied=id=>{const match=/^turn-(\d+)-([\s\S]+)$/.exec(id);return `turn-${match[1]}-prefix:${match[1]}:${match[2]}`;};
  return {...record,targetTurnId:copied(record.targetTurnId),...(record.replacementTurnId?{replacementTurnId:copied(record.replacementTurnId)}:{})};
}
