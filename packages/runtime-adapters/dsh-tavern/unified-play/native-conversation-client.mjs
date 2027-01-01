/** Read hooks over the same native Chat/Session stores, matching the original
 * session shell's useSyncExternalStore contract. No replacement snapshot. */
export function createNativeConversationReadHooks({React,source}) {
  if(typeof React?.useSyncExternalStore!=='function'||
      typeof source?.chat?.subscribe!=='function'||typeof source.chat.getSnapshot!=='function'||
      typeof source?.binding?.session?.subscribe!=='function'||typeof source.binding.session.getSnapshot!=='function')
    throw new TypeError('DSHT_CONVERSATION_READ_HOOKS');
  const hook=store=>selector=>React.useSyncExternalStore(
    listener=>store.subscribe(listener),()=>selector(store.getSnapshot()),()=>selector(store.getSnapshot()));
  return {useChat:hook(source.chat),useSession:hook(source.binding.session)};
}

/** Bind the original Conversation/Chat assembler to an already-authenticated
 * readNative snapshot. Only the native Session owns records, execution and
 * persistence. The original stream fold owns transient/settlement vocabulary. */
export function createNativeConversationSource({sessionId,store,conversation,chat,stream,initial}) {
  if(typeof sessionId!=='string'||!sessionId)throw new Error('DSHT_CONVERSATION_SESSION');
  const effects=[];
  const context={effect(run){
    const release=run();let released=false;
    const stop=()=>{if(!released){released=true;release?.();}};effects.push(stop);return stop;
  }};
  const events=new conversation.ConversationEventRegistry(context),views=new conversation.ConversationViewRegistry(context),
    groups=new conversation.ConversationGroupRegistry(context,views);
  chat.registerConversationNodes({uiConversation:{events,views,groups,inspectSystemPrompt:conversation.inspectSystemPrompt,
    inspectRequestPrompt:conversation.inspectRequestPrompt}});
  const assembler=new conversation.ConversationNodeAssembler(events,views,groups),fold=new stream.ClientAssistantStream();
  const feed=store.createSnapshotStore({revision:0,entries:[],hasMore:false,change:{kind:'replace'}});
  const bound=new conversation.BoundConversation(feed,assembler),chatSource=bound.target('chat');
  const nativeState=store.createSnapshotStore({running:false});
  const session={getSnapshot:()=>nativeState.getSnapshot(),subscribe:listener=>nativeState.subscribe(listener)};
  const binding={session},list=store.createSnapshotStore({current:sessionId,byId:{[sessionId]:{id:sessionId,retainedBy:{mainView:1}}}});
  let disposed=false,lastSignature;
  function update(native){
    if(disposed)throw new Error('DSHT_CONVERSATION_DISPOSED');
    if(native?.opening?.header?.id!==sessionId||native.opening.hasMore===true||!Array.isArray(native.opening.records))
      throw new Error('DSHT_CONVERSATION_SNAPSHOT');
    const signature=JSON.stringify([native.opening.records,native.opening.assistantStream,native.state?.running]);
    if(signature===lastSignature)return;
    const entries=fold.replace(native.opening.records.filter(record=>record.type==='event'),native.opening.assistantStream);
    const previous=feed.getSnapshot();
    const next={revision:previous.revision+1,entries,hasMore:false,change:{kind:'replace'}};
    // The official store reports subscriber errors to console instead of
    // propagating them. Perform this critical original fold directly first;
    // its subscription subsequently sees the same revision and does no work.
    try{bound.replace(next);}catch(error){
      try{bound.replace(previous);}catch(restore){throw new AggregateError([error,restore],'DSHT_CONVERSATION_RESTORE');}
      throw error;
    }
    feed.set(next);
    // Publish native activity only after its original event target is current.
    nativeState.set({running:native.state?.running===true});lastSignature=signature;
  }
  function dispose(){
    if(disposed)return;disposed=true;bound.dispose();
    for(const release of effects.splice(0).reverse())release();
  }
  try{if(initial)update(initial);}catch(error){dispose();throw error;}
  return{update,dispose,binding,chat:chatSource,
    sessions:{current:sessionId,list,binding:id=>id===sessionId?binding:undefined},
    uiConversation:{binding:target=>{if(target!==binding)throw new Error('DSHT_CONVERSATION_BINDING');return bound;}},
    getSnapshot:()=>({sessionId,disposed,revision:feed.getSnapshot().revision,running:nativeState.getSnapshot().running})};
}
