// AGPL-3.0 derivative of fixed dsh-tavern c8f31d6/3.3.0 compiled Stage.
// The existing workbench collector opts in after writer/resource-work transforms.
// This module does not install hooks, write vendor files or add browser assets.
function once(source,before,after){
  if(source.split(before).length!==2)throw Object.assign(new Error('DSHT_STAGE_SFX_CLIENT_SEAM'),{code:'DSHT_STAGE_SFX_CLIENT_SEAM',seam:before});
  return source.replace(before,after);
}
export const nativeStageSfxControllerHelper=`let stageSfxTestSequence=0;
const stageSfxTestCleanupErrors=new Set();
const stageSfxTestCleanupListeners=new Set();
const stageSfxTestCleanupSubscribe=listener=>{stageSfxTestCleanupListeners.add(listener);return()=>stageSfxTestCleanupListeners.delete(listener);};
const stageSfxTestCleanupSnapshot=()=>stageSfxTestCleanupErrors.values().next().value || null;
// Activation owns this check even after an effect's own.release removed
// itself before a synchronous close cleanup failed.
own(()=>{if(stageSfxTestCleanupErrors.size)throw stageSfxTestCleanupErrors.values().next().value;});
function useStageSfxTest(sessionId, open, source, settingsKey) {
    const authority=source ? JSON.stringify([source.sessionId,source.authorityEpoch]) : null;
    const key=JSON.stringify([sessionId,authority,settingsKey]);
    const [result,setResult]=React.useState(null);
    const retainedCleanupError=React.useSyncExternalStore(stageSfxTestCleanupSubscribe,stageSfxTestCleanupSnapshot);
    React.useLayoutEffect(() => {
        if(!open)return;
        let live=true,task=null,offline=false;
        const owner=stageSessions.resourceOwner;
        const publish=value=>{if(live && !closed)setResult({key,...value});};
        function cleanupFailure(error){
            stageSfxTestCleanupErrors.add(error);
            for(const listener of stageSfxTestCleanupListeners)listener();
            publish({status:'error',error});
        }
        function watchCleanup(promise){
            const pending=stageSessions.trackSfxTest(promise);
            void pending.catch(cleanupFailure);
            return pending;
        }
        function retire(){
            const previous=task; task=null;
            if(!previous)return;
            previous.abort.abort();
            try{clean([()=>stageSfx.stopToken(previous.token),()=>previous.base?.release()]);}
            catch(error){cleanupFailure(error);throw error;}
        }
        function begin(){
            if(stageSfxTestCleanupErrors.size){publish({status:'error',error:stageSfxTestCleanupErrors.values().next().value});return;}
            try{retire();}catch{return;}
            const current={abort:new AbortController(),token:JSON.stringify([sessionId,authority,'sfx-test',++stageSfxTestSequence]),track:null,base:null};
            task=current; publish({status:'loading'});
            const active=()=>live && !closed && !stageSfxTestCleanupErrors.size && task===current && !current.abort.signal.aborted;
            watchCleanup((async()=>{
            let prepared;
            try{
                if(!source || !owner)throw Object.assign(new Error('RESOURCE_UNAVAILABLE'),{code:'RESOURCE_UNAVAILABLE'});
                const answer=await rpc('getStageSfxTestTrack',{},sessionId,{signal:current.abort.signal});
                if(!active())return;
                current.track=answer.track;
                if(!current.track){publish({status:'none'});return;}
                prepared=await owner.prepare(current.track,authority,{signal:current.abort.signal,usage:'sfx-test-menu'});
            }catch(error){if(active())publish({status:'error',error});return;}
            // Cleanup rejection is not a retired read/prepare cancellation.
            if(!active()){prepared.release();return;}
            current.base=prepared;
            const play=()=>{
                    if(!active() || !current.base)return;
                    let shot,completion;
                    try{
                        shot=owner.retain(current.track.identity,authority);
                        if(!shot)throw Object.assign(new Error('RESOURCE_UNAVAILABLE'),{code:'RESOURCE_UNAVAILABLE'});
                        completion=Promise.resolve(stageSfx.play(current.base.value.url,current.track.identity,current.track.ref,current.token,1,current.track));
                    }catch(error){
                        if(shot)watchCleanup(Promise.resolve().then(()=>shot.release()));
                        if(active())publish({status:'error',error});return;
                    }
                    watchCleanup(completion.then(()=>{},error=>{if(active())publish({status:'error',error});}).finally(()=>shot.release()));
                };
            publish({status:'ready',play});
            })());
        }
        const off=stageSessions.subscribePacks(event=>{
            if(!live || closed)return;
            if(event?.type==='unavailable'){
                if(task?.base)return;
                offline=true;
                try{retire();publish({status:'loading'});}catch{}
            }else if(event?.type==='available'){
                if(offline){offline=false;void begin();}
            }else if(!offline && event?.packId && event.revision!==undefined &&
                (!task?.track || task.track.ref.packId===event.packId)){
                // Original presentation invalidates its shared epoch for any
                // pack revision during descriptor reads. Once selected, only
                // that pack changes this menu; ready unrelated audio survives.
                void begin();
            }
        });
        void begin();
        return ()=>{live=false;clean([off,retire,()=>{if(stageSfxTestCleanupErrors.size)throw stageSfxTestCleanupErrors.values().next().value;}]);};
    },[open,key]);
    return !open ? {status:'none'} : retainedCleanupError ? {status:'error',error:retainedCleanupError,source:'cleanup'} : result?.key===key ? result : {status:'loading'};
}
`;
const helper=nativeStageSfxControllerHelper;
export function transformNativeStageSfxSessions(original) {
  let source = once(original, 'let closed=false,stop=null;', 'let closed=false,stop=null,packFeed=null,sfxConsumer=null;');
  source = once(source, '    resourceOwner: null,', `    resourceOwner: null,
    subscribePacks(listener) {
        if(closed || !packFeed) throw new Error('Stage pack feed unavailable');
        return packFeed(listener);
    },
    trackSfxTest(promise) {
        if(closed || !sfxConsumer) throw new Error('Stage SFX consumer unavailable');
        return sfxConsumer(promise);
    },`);
  source = once(source, 'stop=startLifetime(({own}) => {', `stop=startLifetime(({own,active}) => {
        const feed=listener => {
            if(!active() || closed) throw new Error('Stage pack feed unavailable');
            let released=false;
            const off=observation.packs.subscribe(event => {
                if(active() && !closed && !released) listener(event);
            });
            const release=() => { if(released)return; released=true; off(); };
            own(release);
            return release;
        };
        packFeed=feed;
        own(() => { if(packFeed===feed) packFeed=null; });`);
  source = once(source, '        this.resourceOwner = resourceOwner;', `        const pendingSfx=new Set(),sfxCleanupErrors=new Set();
        const originalSettlePending=resourceOwner.settlePending;
        if(typeof originalSettlePending!=='function')throw new Error('Stage resource settlePending unavailable');
        const trackSfx=promise=>{
            if(!active() || closed)throw new Error('Stage SFX consumer unavailable');
            const task=Promise.resolve(promise);
            pendingSfx.add(task);
            void task.then(()=>pendingSfx.delete(task),error=>{pendingSfx.delete(task);sfxCleanupErrors.add(error);});
            return task;
        };
        sfxConsumer=trackSfx;
        own(() => { if(sfxConsumer===trackSfx)sfxConsumer=null; });
        // The already-captured original owner keeps this gate after sessions
        // disposal, so menu/shot finally work can join the existing close step.
        resourceOwner.settlePending=async function(...args){
            let originalFailure,failed=false,result;
            try{result=await originalSettlePending.apply(resourceOwner,args);}catch(error){failed=true;originalFailure=error;}
            while(pendingSfx.size)await Promise.allSettled([...pendingSfx]);
            const errors=[...(failed?[originalFailure]:[]),...sfxCleanupErrors];
            if(errors.length===1)throw errors[0];
            if(errors.length)throw new AggregateError(errors,'Stage SFX consumer cleanup failed');
            return result;
        };
        this.resourceOwner = resourceOwner;`);
  return source;
}

export function transformNativeStageSfxMixer(source) {
  let candidate = once(source, 'function GalMixerRows(props) {', `function galSfxTestState(props) {
    return props.sfxTestState || {status:props.tests?.sfx ? "ready" : "none"};
}
function galSfxTestTitle(props) {
    const status = galSfxTestState(props).status;
    return status === "loading" ? "正在准备试听音效" : status === "error" ? "试听音效准备失败" : status === "none" ? "没有可试听的音效" : "试听音效";
}
function GalMixerRows(props) {`);
  candidate = once(candidate,
    'disabled: !test, title: test ? (layer === "voice" ? "试听本句配音" : layer === "ui" ? "试听界面音效" : "试听音效") : layer === "voice" ? "这一页没有配音" : "没有可试听的音效",',
    'disabled: !test, title: layer === "sfx" ? galSfxTestTitle(props) : test ? (layer === "voice" ? "试听本句配音" : "试听界面音效") : "这一页没有配音",');
  candidate = once(candidate, 'fields.group("音量",', `fields.group(galSfxTestState(props).status === "error" ? ["音量",
            h("span", {key:"sfx-test-error",className:"fork-gal-config-caption-alert",role:"alert"},
                String(galSfxTestState(props).error?.code || "") + (galSfxTestState(props).error?.code ? " · " : "") +
                String(galSfxTestState(props).error?.message || "") + (galSfxTestState(props).source === "cleanup" ? "；音效清理失败，当前无法重新试听" : "；关闭后重新打开声音可重试"))] : "音量",`);
  candidate = once(candidate, '音效播放一个短提示音。', '音效试听本卡的一条音效。');
  candidate = once(candidate, 'h(GalMixerRows, { state, tests: props.tests }),', 'h(GalMixerRows, { state, tests: props.tests, sfxTestState: props.sfxTestState }),');
  return candidate;
}

export function transformNativeStageSfxController(original) {
  let source = once(original, 'get resourceOwner(){return stageViews.sessions.resourceOwner;}};',
    'get resourceOwner(){return stageViews.sessions.resourceOwner;},subscribePacks:listener=>stageViews.sessions.subscribePacks(listener),trackSfxTest:task=>stageViews.sessions.trackSfxTest(task)};');
  source = once(source, 'function GalStage(props) {', helper + '\nfunction GalStage(props) {');
  source = once(source, '    const testSfx = pack.audio?.sfx[0]?.url;\n    const mixTests = { voice: voice ? replay : null, sfx: testSfx ? () => stageSfx.play(testSfx) : null };',
    "    const sfxTestState=useStageSfxTest(sessionId,configOpen,runtime.source,props.data?.config);\n    const mixTests={voice:voice ? replay : null,sfx:sfxTestState.status==='ready' ? sfxTestState.play : null};");
  source = once(source, 'data: props.data, tests: mixTests, textSkin:', 'data: props.data, tests: mixTests, sfxTestState, textSkin:');
  return source;
}
/** Preserve all original compiled bytes except the explicit SFX seams. */
export function inspectNativeStageSfxClient(original){
 if(typeof original!=='string')throw new TypeError('DSHT_STAGE_SFX_CLIENT_INPUT');
 if(original.includes('const stageSfxTestCleanupErrors='))throw new Error('DSHT_STAGE_SFX_CLIENT_ALREADY_TRANSFORMED');
 const marker='function createStageMixer(';
 if(original.split(marker).length!==2)throw new Error('DSHT_STAGE_SFX_CLIENT_MIXER_SEAM');
 const start=original.indexOf(marker), ending='module.exports = {createStageMixer};';
 const finish=original.indexOf(ending,start);
 if(finish<start || original.split(ending).length!==2)throw new Error('DSHT_STAGE_SFX_CLIENT_MIXER_END');
 const end=finish+ending.length;
 const mixer=original.slice(start,end), transformedMixer=transformNativeStageSfxMixer(mixer);
 let source=original.slice(0,start)+transformedMixer+original.slice(end);
 source=transformNativeStageSfxSessions(source);
 source=transformNativeStageSfxController(source);
 return {source,seams:['sessions.pack-feed','sessions.sfx-consumer-original-settle','controller.facade','controller.config-lifetime','controller.sound-props','mixer.local-states']};
}
