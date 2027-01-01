import { mountStoryPeerProjection } from './story-projection-peer-client.candidate.mjs';

const peerKey = '__dshUnifiedWorkDomPeer';
const same = (a,b) => a && b && ['ticket','sessionId','surfaceId','surfaceVersion','documentId'].every(key=>a[key]===b[key]);
function siblings(host) { return host.parent && host.parent !== host ? Array.from({length:host.parent.frames.length},(_,index)=>host.parent.frames[index]) : []; }

/** Authenticated native manifest -> actual registered message root -> original
 * projection. The surrounding Gal owner owns resources/queue/native save. */
export function createStoryPeerOwner({window:host,identity,runtime,modules,readManifest,readCommand,report,windows=()=>siblings(host),executeSlash,frameOwner,nativeStageEntry=false}) {
  if(!identity?.ticket||!identity?.sessionId||typeof readManifest!=='function'||typeof readCommand!=='function'||typeof report!=='function')throw new TypeError('DSHT_STORY_PEER_OWNER_INPUT');
  const mounted=new Map(),preparedPeers=new Map();let state='open',pending=false;
  let preparedCommand;
  const key=item=>JSON.stringify([item.surfaceId,item.surfaceVersion,item.documentId]);
  function resolve() {
    const manifest=readManifest();if(!Array.isArray(manifest))throw new TypeError('DSHT_STORY_PEER_MANIFEST');
    const rows=new Map(),roots=new Set();let incomplete=false;
    for(const item of manifest){
      if(!item||typeof item.surfaceId!=='string'||!item.surfaceId||typeof item.surfaceVersion!=='string'||!item.surfaceVersion||
        item.value?.kind!=='story'||item.value.content?.storyProps?.sessionId!==identity.sessionId||
        item.value.content.storyProps.row?.role!=='assistant'||item.value.content.storyProps.row.messageUid!==item.surfaceId||
        !item.value.content.storyProps.row.projection)throw new Error('DSHT_STORY_PEER_MANIFEST_IDENTITY');
      const id=key(item);if(rows.has(id))throw new Error('DSHT_STORY_PEER_DUPLICATE');rows.set(id,{item});
    }
    for(const row of rows.values()){
      const item=row.item;if(!item.documentId){incomplete=true;continue;}
      for(const candidate of windows()){
        try{
          if(candidate===host||candidate.location.origin!==host.location.origin)continue;
          const peer=candidate[peerKey];
          if(!same(peer?.identity,{...item,ticket:identity.ticket,sessionId:identity.sessionId}))continue;
          if(peer.story?.root?.ownerDocument!==candidate.document||!peer.story.root.isConnected||!peer.story.retained())continue;
          row.peer=peer;row.window=candidate;row.root=peer.story.root;break;
        }catch(error){if(error.name!=='SecurityError')throw error;}
      }
      if(!row.peer){incomplete=true;continue;}
      if(roots.has(row.root))throw new Error('DSHT_STORY_PEER_ROOT_DUPLICATE');roots.add(row.root);
    }
    return {rows,incomplete};
  }
  function refresh(){
    if(state!=='open')throw new Error('DSHT_STORY_PEER_OWNER_NOT_OPEN');
    const next=resolve();pending=next.incomplete;
    // An attaching/new realm is not an empty replacement publication batch.
    if(pending)return {ready:false,publications:mounted.size};
    for(const [id,row] of mounted)if(!next.rows.has(id)||next.rows.get(id).root!==row.root)
      throw new Error('DSHT_STORY_PEER_RETIRE_REQUIRED');
    for(const [id,row] of next.rows){
      let current=mounted.get(id);
      if(!current){const mount=mountStoryPeerProjection({window:row.window,root:row.root,sessionId:identity.sessionId,runtime,
        React:modules.React,ReactDOM:modules.ReactDOM,report,nativeStageEntry});current={...row,mount};mounted.set(id,current);}
      current.item=row.item;current.mount.update({...row.item.value.content.storyProps,executeSlash,frameOwner});
      current.peer.story.published(current.mount,runtime,row.item.value);
    }
    return {ready:[...mounted.values()].every(row=>row.mount.getSnapshot().ready),publications:mounted.size};
  }
  return {
    refresh,
    async prepare(kind){
      if(!['beforeSubmit','prepareClose','prepareRetire'].includes(kind))throw new Error('DSHT_GAL_WORK_COMMAND');
      if(state==='prepared')return {prepared:true};if(state!=='open')throw new Error('DSHT_STORY_PEER_OWNER_NOT_OPEN');
      const command=await readCommand();
      if(typeof command?.id!=='string'||!command.id||command.kind!==kind)throw new Error('DSHT_STORY_PEER_COMMAND_IDENTITY');
      preparedCommand={id:command.id,kind};
      state='preparing';for(const [id,row] of mounted)preparedPeers.set(id,row);
      try{for(const [id,row] of [...mounted]){await row.mount.prepare();mounted.delete(id);row.peer.story.prepared(preparedCommand);}
        state='prepared';return {prepared:true};}catch(error){state='save-failed';throw error;}
    },
    resume(){
      if(!['prepared','save-failed'].includes(state))throw new Error('DSHT_STORY_PEER_OWNER_NOT_PREPARED');
      const next=resolve();if(next.incomplete)throw new Error('DSHT_STORY_PEER_RESUME_WAITING');
      for(const [id,row] of mounted)if(next.rows.get(id)?.root!==row.root)throw new Error('DSHT_STORY_PEER_RETIRE_REQUIRED');
      for(const [id,row] of preparedPeers)if(!next.rows.has(id))row.peer.story.retired();
      state='open';try{const result=refresh();preparedPeers.clear();preparedCommand=undefined;return result;}catch(error){state='save-failed';throw error;}
    },
    retire(){
      if(state==='retired')return {retired:true};if(state!=='prepared'||mounted.size)throw new Error('DSHT_STORY_PEER_OWNER_NOT_PREPARED');
      for(const row of preparedPeers.values())row.peer.story.retired();preparedPeers.clear();state='retired';return {retired:true};
    },
    getSnapshot:()=>({state,pending,publications:mounted.size,preparedPeers:preparedPeers.size,
      ready:state==='open'&&!pending&&[...mounted.values()].every(row=>row.mount.getSnapshot().ready),
      errors:[...mounted.values()].map(row=>row.mount.getSnapshot().error).filter(Boolean)}),
  };
}
