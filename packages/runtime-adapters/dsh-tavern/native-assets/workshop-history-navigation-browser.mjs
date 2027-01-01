export const WORKSHOP_HISTORY_SHELL_ENDPOINT='/api/workshop-history-director';
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));

/** Navigation is not generation authority. The browser supplies only the
 * selected real work/session; no ticket, document, path or service is accepted. */
export function validateWorkshopHistoryTarget(input){
  if(!exact(input,['workId','sessionId'])||!['workId','sessionId'].every(key=>typeof input[key]==='string'&&input[key].trim().length>0))
    throw Object.assign(new Error('请先选择同作品的真实存档，再打开历史演出'),{code:'DSHT_DIRECTOR_NAVIGATION_INPUT'});
  return {workId:input.workId,sessionId:input.sessionId};
}

export function createWorkshopHistoryNavigationRemote({endpoint=WORKSHOP_HISTORY_SHELL_ENDPOINT,fetchImpl=globalThis.fetch}={}){
  if(endpoint!==WORKSHOP_HISTORY_SHELL_ENDPOINT||typeof fetchImpl!=='function')throw new TypeError('Trusted workshop history navigation endpoint required');
  return Object.freeze({async open(input){
    const target=validateWorkshopHistoryTarget(input);
    const response=await fetchImpl(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'open',input:target})});
    const reply=await response.json();
    if(!response.ok||reply?.ok!==true)throw Object.assign(new Error(reply?.error?.message||'历史演出面板未打开'),{code:reply?.error?.code||'DSHT_DIRECTOR_NAVIGATION_REMOTE'});
    const value=reply.value;
    if(!exact(value,['inPlay','workId','sessionId'])||value.inPlay!==true||value.workId!==target.workId||value.sessionId!==target.sessionId)
      throw Object.assign(new Error('历史演出打开回执与当前作品存档不符'),{code:'DSHT_DIRECTOR_NAVIGATION_REPLY'});
    return value;
  }});
}

export function createConfiguredWorkshopHistoryNavigation({boot,fetchImpl}={}){
  if(boot===undefined)return {};
  if(!exact(boot,['enabled','endpoint'])||boot.enabled!==true||boot.endpoint!==WORKSHOP_HISTORY_SHELL_ENDPOINT)throw new TypeError('Invalid workshop history navigation bootstrap');
  return {workshopHistoryNavigation:createWorkshopHistoryNavigationRemote({endpoint:boot.endpoint,fetchImpl})};
}
