import {hostError} from './batch1-02-host-support.mjs';

/** Only route existing library methods to the original ecosystem session owner; no state/writer. */
export function createDesktop02SocialLibrary({libraryService,invoke,viewUrl}){
  const social='social-chat-runtime';
  const methods=['getStatus','listWorks','listSessions','open','confirmOpen','close','openManager','closeManager'];
  const inputOf=input=>({id:input.sessionId,packId:input.workId});
  const handlers={
    async getStatus(){const value=await invoke('status',{});return {...value,label:'Live-Chat（活人群聊）'};},
    async listWorks(){return (await invoke('examples',{})).map(({id,...row})=>({...row,workId:id,canEdit:false}));},
    listSessions:input=>invoke('sessions',{packId:input.workId}),
    async open(input){
      if(input.intent==='edit')throw hostError('SOCIAL_WORKSHOP_REQUIRED','Live-Chat编辑请使用原群聊工坊');
      const session=input.sessionId?await invoke('read',inputOf(input)):await invoke('create',{packId:input.workId});
      return {runtimeId:social,workId:session.packId,sessionId:session.id,status:'ready',view:{url:viewUrl},socialSession:session};
    },
    async confirmOpen(input){const session=await invoke('read',inputOf(input));return {runtimeId:social,workId:session.packId,sessionId:session.id,status:'ready'};},
    close:input=>invoke('close',inputOf(input)),
    async openManager(){throw hostError('SOCIAL_WORKSHOP_REQUIRED','Live-Chat编辑请使用原群聊工坊');},
    async closeManager(){return {status:'closed'};},
  };
  const routed = Object.fromEntries(methods.map(method=>[method,input=>input.runtimeId===social?handlers[method](input):libraryService[method](input)]));
  if (libraryService?.readCover) routed.readCover = input => libraryService.readCover(input);
  return Object.freeze(routed);
}
