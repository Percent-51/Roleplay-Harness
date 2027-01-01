import {readFile} from 'node:fs/promises';

const buffer=value=>Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):null;
const fail=target=>Object.assign(new Error('历史演出阅读完整供源与当前前像不符：'+target),{code:'DSHT_WORKSHOP_HISTORY_SOURCE',target});

/** Explicit immutable installation input. The caller owns the frozen manifest
 * and resource paths; no dated artifact, runtime collector or client rebuild. */
export async function supplyHistoryReadableComplete({currentBodies,currentResources,source}={}, {read=readFile}={}) {
  if(!(currentBodies instanceof Map)||!(currentResources instanceof Map)||!Array.isArray(source?.targets))throw new TypeError('Current complete body/resource Maps and explicit frozen source required');
  const bodies=new Map(currentBodies),resources=new Map(currentResources);
  for(const row of source.targets){
    const map=row.kind==='resource'?resources:bodies,actual=buffer(map.get(row.target)),before=buffer(row.before),after=buffer(row.after);
    if(!after||row.sourceFile&&!(await read(row.sourceFile)).equals(after))throw fail(row.target);
    const accepted=[];
    for(const candidate of row.acceptedIntermediateBefore??[]){
      const body=buffer(candidate.source);
      if(!body||candidate.sourceFile&&!(await read(candidate.sourceFile)).equals(body))throw fail(row.target);
      accepted.push(body);
    }
    const matches=value=>Boolean(value&&(before&&value.equals(before)||value.equals(after)||accepted.some(candidate=>value.equals(candidate))));
    if(row.before===null?map.has(row.target)&&!actual?.equals(after):!matches(actual))throw fail(row.target);
    if(!actual?.equals(after))map.set(row.target,row.kind==='resource'?after:row.after);
    if(row.kind==='resource'){
      const mirror=buffer(bodies.get(row.target));
      if(mirror&&!matches(mirror))throw fail(row.target);
      if(!mirror?.equals(after))bodies.set(row.target,row.after);
    }
  }
  return {...source,currentBodies:bodies,currentResources:resources,compileCalls:0,hostStarts:0,modelRequests:0};
}
