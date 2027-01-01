import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
const mode=process.argv[2],debugPort=Number(process.argv[3]),evidence=process.argv[4];
if(!['first','resume'].includes(mode)||!Number.isInteger(debugPort)||!evidence)throw Error('Usage: verify-02-installed-journey.mjs first|resume DEBUG_PORT EVIDENCE_ROOT');
const dataRoot=process.env.RPH02_TEST_DATA_ROOT;
if(typeof dataRoot!=='string'||!/^E:[\\/]/i.test(dataRoot))throw Error('验收须指定 RPH02_TEST_DATA_ROOT 为独立 E 盘测试实例；不得写入用户安装数据根。');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(check,label,timeout=30000)=>{const end=Date.now()+timeout;while(Date.now()<end){const value=await check();if(value)return value;await delay(100);}throw Error(label);};
let ws,cookie,origin,instanceId,seq=0,mock;
const pending=new Map(),requests=[];
const command=(method,params={})=>new Promise((yes,no)=>{const id=++seq;pending.set(id,{yes,no});ws.send(JSON.stringify({id,method,params}));});
const evaluate=async expression=>{const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error('Renderer operation failed: '+result.exceptionDetails.text);return result.result.value;};
const rpc=async(service,method,input={})=>{const response=await fetch(origin+'/api/rph-0.2',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify({instanceId,service,method,input})});const result=await response.json();assert.equal(result.ok,true,JSON.stringify(result));return result.value;};
const click=async selector=>assert.equal(await evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n||n.disabled)return false;n.click();return true;})()`),true,selector);
const button=async text=>{const expression=`(()=>{const n=[...document.querySelectorAll('button')].find(n=>n.getClientRects().length&&n.textContent.trim()===${JSON.stringify(text)});return !!n&&!n.disabled;})()`;await until(()=>evaluate(expression),'Button unavailable: '+text);assert.equal(await evaluate(expression.replace('return !!n&&!n.disabled;','n.click();return true;')),true);};
const result={format:'installed02-player-journey@1',mode,dataRoot,screenshots:0,realModelCalls:0,ok:false};
try{
  const target=await until(async()=>{try{return(await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json()).find(row=>row.type==='page'&&new URL(row.url).pathname==='/rph-0.2');}catch{return undefined;}},'Installed client not ready');
  origin=new URL(target.url).origin;const health=await(await fetch(origin+'/health')).json();
  assert.equal(health.dataArea,'isolated-test','验收只允许独立测试实例，拒绝写入用户作品库');instanceId=health.instanceId;
  ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((yes,no)=>{ws.addEventListener('open',yes,{once:true});ws.addEventListener('error',no,{once:true});});
  ws.addEventListener('message',event=>{const row=JSON.parse(event.data),own=pending.get(row.id);if(own){pending.delete(row.id);row.error?own.no(Error(JSON.stringify(row.error))):own.yes(row.result);}});
  const cookies=await command('Network.getCookies',{urls:[origin]});const own=cookies.cookies.find(row=>row.name==='desktop02_session');assert.ok(own);cookie=own.name+'='+own.value;
  result.nav=await until(async()=>{const rows=await evaluate("[...document.querySelectorAll('.nav-btn[data-nav]')].filter(n=>n.getClientRects().length).map(n=>n.dataset.nav)");return ['play','memory','works','settings'].every(id=>rows.includes(id))?rows:undefined;},'Four navigation items missing');
  result.instanceId=instanceId;
  if(mode==='first'){
    mock=createServer(async(req,res)=>{
      assert.ok(req.url==='/v1/models'||req.url==='/v1/responses');requests.push({path:req.url,kind:'local-mock'});
      res.setHeader('content-type',req.url.endsWith('/models')?'application/json':'text/event-stream');
      if(req.url.endsWith('/models')){res.end(JSON.stringify({data:[{id:'installer-mock'}]}));return;}
      for await(const chunk of req){};
      res.write('data: '+JSON.stringify({type:'response.output_text.delta',delta:'【Mock】旅人收好地图，记下了你刚才的话。'})+'\n\n');
      res.end('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',usage:{input_tokens:5,output_tokens:8,total_tokens:13}}})+'\n\n');
    });await new Promise(yes=>mock.listen(0,'127.0.0.1',yes));
    const provider=(await rpc('modelSettings','read',{args:[]})).value.providers[0];
    await rpc('modelSettings','saveEndpoint',{args:[provider.id,provider.revision,'http://127.0.0.1:'+mock.address().port+'/v1']});
    // Persist only this local Mock credential in the installation's own namespace.
    // Cold UI availability uses the existing "remember this machine" contract.
    await rpc('modelSettings','replaceKey',{args:[provider.id,'installer-mock-only',{retention:'machine'}]});
    await rpc('modelSettings','discover',{args:[provider.id]});
    const defaults=await rpc('modelDefault','readDefault');
    await rpc('modelDefault','saveDefault',{selection:{provider:provider.id,model:'installer-mock'},expectedRevision:defaults.value.revision});
    result.model={transport:'local Mock SSE',directory:'local Mock',keyRetention:'machine',credentialScope:'installed RoleplayHarness02 only'};
    await command('Page.reload');await until(()=>evaluate("!!document.querySelector('.nav-btn[data-nav=works]')"),'Reload not ready');
    const card={spec:'chara_card_v3',spec_version:'3.0',data:{name:'安装验收旅人 '+path.basename(evidence),description:'旅人在驿站等候朋友，随身带着一张手绘地图。',personality:'说话直接而温和。',scenario:'驿站的休息室。',first_mes:'旅人放下手绘地图，抬头向你打招呼。',mes_example:'',creator_notes:'安装器 Mock 验收夹具。',system_prompt:'',post_history_instructions:'',alternate_greetings:[],tags:[],creator:'installer-test',character_version:'1.0',extensions:{}}};
    const cardFile=path.join(evidence,'player-card.json');
    const continuingImport=process.argv[5]==='--continue-import';
    if(!continuingImport)await fs.writeFile(cardFile,JSON.stringify(card,null,2),{flag:'wx'});
    await click('.nav-btn[data-nav=works]');
    if(!continuingImport){
      await click('[data-action=open-import-modal]');
      await until(()=>evaluate('!!document.querySelector(\'#dialog-import-card input[type=radio][value="sillytavern"]\')'),'Import choices unavailable');
      await click('#dialog-import-card input[type=radio][value="sillytavern"]');
      const document=await command('DOM.getDocument'),input=await command('DOM.querySelector',{nodeId:document.root.nodeId,selector:'#dialog-import-card input[type=file]'});
      await command('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[cardFile]});
      await button('导入所选角色卡');await button('打开导入作品');
    }
    result.importedInPriorAttempt=continuingImport;
    const findImported=`[...document.querySelectorAll('.spatial-card-trigger')].find(n=>n.textContent.includes(${JSON.stringify(card.data.name)}))`;
    await until(()=>evaluate(`!!(${findImported})`),'Imported card not visible');
    await evaluate(`(()=>{const n=${findImported};if(n.getAttribute('aria-expanded')!=='true')n.click();return n.getAttribute('aria-expanded');})()`);
    await button('开始游玩');
    await until(()=>evaluate("!!document.querySelector('[data-st-shell-play]')&&!document.querySelector('#view-play').hidden"),'Opening not mounted');
    const works=await rpc('library','listWorks',{runtimeId:'sillytavern'}),work=works.find(row=>row.title===card.data.name);assert.ok(work);
    const sessions=await rpc('library','listSessions',{runtimeId:'sillytavern',workId:work.workId});assert.equal(sessions.length,1);
    result.identity={runtimeId:'sillytavern',workId:work.workId,sessionId:sessions[0].sessionId};
    const opening=await rpc('play','playRead',result.identity);assert.equal(opening.messages[0].text,card.data.first_mes);
    result.opening=opening.messages;
    await until(()=>evaluate("!!document.querySelector('#island-textarea')"),'Composer missing');
    await evaluate("(()=>{const n=document.querySelector('#island-textarea');n.value='你好，我想继续查看这张地图。';n.dispatchEvent(new Event('input',{bubbles:true}));return n.value;})()");
    await button('发送');
    // Wait on player-visible completion; do not repeatedly open the save file
    // through diagnostic RPC while the original atomic commit replaces it.
    await until(()=>evaluate("!!document.querySelector('[data-region=st-shell-messages] [data-message-id=assistant-1]')"),'Mock response not committed');
    const play=await rpc('play','playRead',result.identity);
    assert.equal(play.messages.length,3);assert.ok(play.messages.at(-1).text.includes('【Mock】'));
    result.messages=play.messages;result.revision=play.revision;result.mockRequests=requests;
    await button('保存并关闭');
    await until(()=>evaluate("!document.querySelector('[data-st-shell-play]')"),'Save-and-close did not close play');
    result.saved=JSON.parse(await fs.readFile(path.join(dataRoot,'native/st-shell-sessions',result.identity.sessionId+'.json'),'utf8'));
    assert.equal(result.saved.nativeSave.records.length,4);result.saveAndClose=true;
  }else{
    const before=JSON.parse(await fs.readFile(path.join(evidence,'FIRST-JOURNEY.json'),'utf8'));result.identity=before.identity;
    const coldProvider=(await rpc('modelSettings','read',{args:[]})).value.providers[0];
    result.coldSettings={configured:coldProvider.keyState==='configured',retention:coldProvider.credentialRetention};
    assert.equal(result.coldSettings.configured,true);assert.equal(result.coldSettings.retention,'machine');
    const works=await rpc('library','listWorks',{runtimeId:'sillytavern'});assert.ok(works.some(row=>row.workId===before.identity.workId));
    const sessions=await rpc('library','listSessions',{runtimeId:'sillytavern',workId:before.identity.workId});assert.ok(sessions.some(row=>row.sessionId===before.identity.sessionId));
    result.catalogRetained=true;
    await click('.nav-btn[data-nav=works]');
    const cardId=JSON.stringify([before.identity.runtimeId,before.identity.workId]);
    const findSaved=`[...document.querySelectorAll('.spatial-card-trigger')].find(n=>n.dataset.cardId===${JSON.stringify(cardId)})`;
    await until(()=>evaluate(`!!(${findSaved})`),'Saved work missing from UI');
    await evaluate(`(()=>{const n=${findSaved};if(n.getAttribute('aria-expanded')!=='true')n.click();return true;})()`);
    const resumeLabel=await until(()=>evaluate("[...document.querySelectorAll('#works-inspect-panel button')].find(n=>n.getClientRects().length&&!n.disabled&&/继续/.test(n.textContent))?.textContent.trim()"),'Visible resume action missing');
    result.buttons=await evaluate("[...document.querySelectorAll('button')].filter(n=>n.getClientRects().length).map(n=>n.textContent.trim())");
    await button(resumeLabel);
    await until(()=>evaluate("!!document.querySelector('[data-st-shell-play]')"),'Resumed play not mounted');
    const play=await rpc('play','playRead',before.identity);assert.deepEqual(play.messages,before.messages);assert.equal(play.revision,before.revision);
    result.messages=play.messages;result.revision=play.revision;result.sameSession=true;result.sameMessageIds=true;
    await button('保存并关闭');await until(()=>evaluate("!document.querySelector('[data-st-shell-play]')"),'Resumed play did not close');
    // Remove only the Mock credential that this journey created, through its owner.
    await rpc('modelSettings','replaceKey',{args:[coldProvider.id,'']});
    result.mockCredentialRemoved=(await rpc('modelSettings','read',{args:[]})).value.providers[0].keyState==='unconfigured';
    assert.equal(result.mockCredentialRemoved,true);
  }
  result.ok=true;await fs.writeFile(path.join(evidence,mode==='first'?'FIRST-JOURNEY.json':'COLD-RESUME.json'),JSON.stringify(result,null,2),{flag:'wx'});
  console.log(JSON.stringify({ok:true,mode,identity:result.identity,nav:result.nav,messages:result.messages?.length,mockRequests:requests.length,sameSession:result.sameSession}));
}catch(error){result.failure=error.stack;result.mockRequests=requests;await fs.writeFile(path.join(evidence,mode.toUpperCase()+'-FAILED-'+Date.now()+'.json'),JSON.stringify(result,null,2),{flag:'wx'});throw error;}
finally{cookie=undefined;ws?.close();if(mock){mock.closeAllConnections();await new Promise(yes=>mock.close(yes));}}
