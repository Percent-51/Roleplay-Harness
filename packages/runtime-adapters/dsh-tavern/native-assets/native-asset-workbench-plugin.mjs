import {createNativeAssetWorkbenchOwner,dispatchNativeAssetWorkbench} from './native-asset-workbench-owner.mjs';

/** Authenticated adjacent native route, disabled without explicit trusted config.
 * Reads/edits still use original pack routes. Only owned lease cleanup is added. */
export function installNativeAssetWorkbench(ctx,{config,render,assets,styles,stylesheetOwners,boundAudio}){
  if(config===undefined)return null;
  const owner=createNativeAssetWorkbenchOwner({...config,getAssetLibrary:()=>ctx.get('assetLibrary'),report:error=>ctx.logger?.error?.(error)});
  const stops=[];
  ctx.effect(()=>{
  stops.push(ctx.get('webServer').register({kind:'exact',path:'/api/roleplay-harness-play/assets',async handler(request,response){
    const send=(status,value)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});response.end(JSON.stringify(value));};
    const connection=ctx.get('connection'),denied=connection.requestRejection(request);
    if(denied!==undefined)return send(denied,{ok:false,error:{code:'DSHT_AUTH',message:'请使用本实例原认证'}});
    try{
      if(request.method!=='POST')throw Object.assign(new Error('POST required'),{code:'DSHT_METHOD'});
      const chunks=[];let size=0;for await(const chunk of request){size+=chunk.length;if(size>65536)throw Object.assign(new Error('素材动作超过64KiB'),{code:'DSHT_BODY_LIMIT'});chunks.push(chunk);}
      const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const host=request.headers.host,origin=request.headers.origin,site=request.headers['sec-fetch-site'];
      if(!host||(site&&site!=='same-origin'&&site!=='none')||(origin&&origin!=='http://'+host&&origin!=='https://'+host&&origin!=='dsh-app://app'))throw Object.assign(new Error('素材动作来源不符'),{code:'DSHT_AUTH'});
      const authorityOrigin=origin&&origin!=='dsh-app://app'?origin:'http://'+host;
      let value;
      if(input.action==='open'&&input.input?.cardContext){
        if(Object.keys(input).some(key=>!['action','input'].includes(key))||Object.keys(input.input).some(key=>key!=='cardContext'))throw Object.assign(new Error('素材动作不能附加身份'),{code:'DSHT_ASSET_INPUT'});
        const target=input.input.cardContext;
        if(!target||Object.keys(target).some(key=>!['workId','sessionId'].includes(key))||!target.workId||!target.sessionId)throw Object.assign(new Error('本卡素材需要真实同作品存档'),{code:'DSHT_ASSET_CARD_IDENTITY'});
        const ticket=render.findIdentity(target)?.ticket;
        if(!ticket)throw Object.assign(new Error('请先从同作品存档进入游玩，再打开本卡素材'),{code:'DSHT_ASSET_CARD_UNAVAILABLE'});
        await render.openAssetLibrary({ticket});value={inPlay:true,workId:target.workId,sessionId:target.sessionId};
      }else{
        value=await dispatchNativeAssetWorkbench(owner,input,{origin:authorityOrigin});
        if(input.action==='open')value={...value,boundAudioImport:!!boundAudio,url:'/api/roleplay-harness-play/assets/view/'+encodeURIComponent(value.id)+'/'};
      }
      send(200,{ok:true,value});
    }catch(error){ctx.logger?.error?.(error);send(400,{ok:false,error:{code:error.code||'DSHT_ASSET_ACTION',message:error.message}});}
  }}));
  stops.push(ctx.get('webServer').register({kind:'prefix',path:'/api/roleplay-harness-play/assets/view',async handler(request,response){
    const url=new URL(request.url,'http://dsh.invalid');
    if(!ctx.get('connection').authorizeIndex({method:request.method,headers:request.headers,url:'/'+url.search},response))return;
    const match=/^\/api\/roleplay-harness-play\/assets\/view\/([^/]+)\/$/.exec(new URL(request.url,'http://dsh.invalid').pathname);
    if(request.method!=='GET'||!match)return void(response.writeHead(404),response.end());
    let descriptor;try{descriptor=owner.descriptor(decodeURIComponent(match[1]));}catch{return void(response.writeHead(404),response.end());}
    const links=styles.map(name=>`<link rel="stylesheet"${stylesheetOwners[name]?` data-plugin-css="${stylesheetOwners[name]}"`:''} href="/api/roleplay-harness-play/render/assets/${name}">`).join('');
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${links}<main id="work"></main><script id="asset-descriptor" type="application/json">${JSON.stringify({...descriptor,boundAudioImport:!!boundAudio}).replace(/</g,'\\u003c')}</script><script type="module" src="/api/roleplay-harness-play/render/assets/asset-workbench-entry.mjs"></script></html>`);
  }}));
  return async()=>{await owner.closeAll();for(const stop of stops.reverse())await stop();};
  });
  return owner;
}
