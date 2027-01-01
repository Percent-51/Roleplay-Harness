const readMethods = new Set(['getSession', 'syncSession', 'getDialogueBubbles',
  'getAssetPackPresentation', 'getStageDirection', 'getRoundBody', 'getStageLeasePresentation',
  'getStagePhonePresentation', 'getLive2dRuntime', 'getStagePerformanceKinds', 'getStageItems',
  'getStageModHistory', 'getStageModOptions', 'getStageMusicTracks', 'getStageBackgrounds',
  'getStageNameConflicts', 'getTranscriptOutfits', 'getCardFaceBlobs']);
const saveMethods = new Set(['getFrameStorage', 'updateFrameStorage', 'updateStageTimer']);
const stageReadMethods = new Set(['readCardPages', 'cardPluginScopes', 'pluginMediaTurns', 'phoneCallThreads']);
const workbenchCardMethods = new Set(['getCardAssetBindings', 'saveCardAssetBindings', 'getAutoCastStatus', 'getCardOpeningScenes', 'detectStageSetupCharacters']);
const workbenchGlobalMethods = new Set(['getAssetEngineSettings', 'saveAssetEngineSettings',
  'getAutoCastSettings', 'saveAutoCastSettings', 'getJudgeCredentialStatus', 'getTavernSettings']);
const workbenchSessionMethods = new Set(['previewStageDirectorPrompt']);
const storySessionMethods = new Set(['pluginMediaForTurn', 'getStageTimerLooks', 'getStageTimer',
  'getStageTimerReaction', 'getStagePhoneThreads', 'readWidgetVariables', 'proposeWidgetVariables',
  'widgetVariableStatus', 'invalidateWidgetVariables', 'getStageRedactions', 'tapStageRedaction',
  'getCgGallery', 'ackCgPlayed', 'openAssetPackVoice']);
const storyMenuMethods = new Set(['getCardAssetBindings', 'saveCardAssetBindings']);
const storyPhoneFields = {
  getModConfig: ['modId', 'sessionId'], listModConfigSources: ['sessionId'],
  readModConfigFile: ['modId', 'layer', 'sessionId', 'path'],
};
// Same layer-local image syntax as the native config owner; its path check
// alone is not permission. Story also requires the latest read declaration.
const phoneImagePath = /^files\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|webp|jpg)$/;
const sameJson = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== b.length) return false;
  const keys = Object.keys(a), other = Object.keys(b);
  return keys.length === other.length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
};

/** Companion to the existing work call, not a change to its whitelist or API.
 * Caller owns the already-attached Session and its original patch handshake.
 * Pass this carrier through the work owner's one RPC/save channel. */
export function createGalWorkRpc({ window: host, sessionId, request = host?.fetch?.bind(host), nativeHttp, stageReads = false, workbench, storyStage }) {
  if (typeof sessionId !== 'string' || !sessionId || typeof request !== 'function' ||
      typeof nativeHttp?.readTavernJsonResponse !== 'function' ||
      typeof nativeHttp?.rpcFetchPriority !== 'function' ||
      typeof nativeHttp?.createPresentationQueue !== 'function' || !host?.crypto?.getRandomValues)
    throw new TypeError('DSHT_GAL_HTTP_INPUT');
  if (workbench && (typeof workbench.cardPath !== 'string' || !workbench.cardPath))
    throw new TypeError('DSHT_GAL_WORKBENCH_CARD_INPUT');
  if (storyStage && (typeof storyStage.cardPath !== 'string' || !storyStage.cardPath))
    throw new TypeError('DSHT_GAL_STORY_CARD_INPUT');
  const pageKey = Symbol.for('dsh-tavern.session-patch-page');
  if (!host[pageKey]) host[pageKey] = Array.from(host.crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const page = host[pageKey], presentation = nativeHttp.createPresentationQueue();
  let nativeCardId, menuRead;
  let phoneFiles = new Set();
  const unsupported = method => Object.assign(new Error(`DSHT_GAL_RPC_UNSUPPORTED:${method}`),
    { code: 'DSHT_GAL_RPC_UNSUPPORTED' });
  function checkCancelled(signal) { signal?.throwIfAborted(); }
  return async function rpc(method, args = {}, target = sessionId, options = {}) {
    const cardMethod=workbench&&workbenchCardMethods.has(method),globalMethod=workbench&&workbenchGlobalMethods.has(method);
    const modList=workbench&&method==='managedModsList';
    // Existing workbench edits retain their broad card contract; only the new
    // Story menu caller needs the read/CAS/skin-only precondition.
    const menuMethod=storyStage&&!cardMethod&&storyMenuMethods.has(method);
    const phoneMethod=storyStage&&Object.hasOwn(storyPhoneFields,method);
    const sfxMethod=(storyStage||workbench)&&method==='getStageSfxTestTrack';
    if (!readMethods.has(method) && !saveMethods.has(method) && !(stageReads === true && stageReadMethods.has(method)) &&
      !cardMethod && !globalMethod && !modList && !(workbench&&workbenchSessionMethods.has(method)) &&
      !(storyStage&&storySessionMethods.has(method)) && !menuMethod && !phoneMethod && !sfxMethod) throw unsupported(method);
    if(sfxMethod && (!args || typeof args!=='object' || Array.isArray(args) ||
      Object.keys(args).some(key=>!['sessionId','_sessionPatchPage','_performance','_traceId'].includes(key)))) throw unsupported(method);
    if (target !== sessionId || args?.sessionId !== undefined && args.sessionId !== sessionId ||
        args?._sessionPatchPage !== undefined && args._sessionPatchPage !== page)
      throw Object.assign(new Error('舞台请求与原会话或原文档不符'), { code: 'DSHT_VIEW_IDENTITY' });
    if(cardMethod&&args?.path!==workbench.cardPath)
      throw Object.assign(new Error('工作台请求与原会话绑定卡片不符'), {code:'DSHT_VIEW_IDENTITY'});
    if(menuMethod&&args?.path!==storyStage.cardPath)
      throw Object.assign(new Error('舞台菜单请求与原会话绑定卡片不符'), {code:'DSHT_VIEW_IDENTITY'});
    if(menuMethod&&method==='saveCardAssetBindings') {
      const next=args.patch?.stage;
      if(!menuRead || args.expectedRevision!==menuRead.revision || !args.patch || Object.keys(args.patch).length!==1 ||
        !next || typeof next!=='object' || Array.isArray(next) || Object.hasOwn(next,'skinChoice')) throw unsupported(method);
      const {defaultSkin:_beforeSkin,skinChoice:_retired,...before}=menuRead.stage;
      const {defaultSkin:_nextSkin,...after}=next;
      if(!sameJson(before,after)) throw unsupported(method);
    }
    if(phoneMethod) {
      const fields=storyPhoneFields[method];
      if(!args || typeof args!=='object' || Array.isArray(args) ||
        Object.keys(args).some(key=>!fields.includes(key)&&!['_sessionPatchPage','_performance','_traceId'].includes(key)) ||
        method!=='listModConfigSources'&&args.modId!=='dsh.phone') throw unsupported(method);
      if(method==='readModConfigFile' && (!['card','global'].includes(args.layer) ||
        typeof args.path!=='string' || !phoneImagePath.test(args.path) || !phoneFiles.has(JSON.stringify([args.layer,args.path])))) throw unsupported(method);
    }
    if(modList&&args?.cardId!==undefined&&(!nativeCardId||args.cardId!==nativeCardId))
      throw Object.assign(new Error('工作台请求需要已读取的同卡原生ID'), {code:'DSHT_VIEW_IDENTITY'});
    if (method === 'readCardPages' && args?.path !== undefined)
      throw Object.assign(new Error('此舞台页只读取原Session所绑定卡片'), { code: 'DSHT_GAL_SESSION_FORM_REQUIRED' });
    // The original voices:true branch schedules pick-up greeting preparation;
    // admitting its HUD read does not authorize that side effect.
    if (method === 'phoneCallThreads' && args?.voices !== undefined && args.voices !== false) throw unsupported(method);
    // This new Gal input reads complete native views. Existing v1/work callers
    // retain their previous passive/projection contracts without this guard.
    if (method === 'getSession' && args.fullView !== true)
      throw Object.assign(new Error('Gal输入需要原生完整view'), { code: 'DSHT_GAL_FULL_VIEW_REQUIRED' });
    const { signal } = options;
    const payload = { ...args, _sessionPatchPage: page };
    if (method === 'cardPluginScopes'||globalMethod||cardMethod||menuMethod||modList) delete payload.sessionId;
    else payload.sessionId = sessionId;
    const input = { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      priority: nativeHttp.rpcFetchPriority(method),
      ...(signal ? { signal } : {}), ...(options.keepalive === true ? { keepalive: true } : {}) };
    const read = async () => {
      checkCancelled(signal);
      const response = await request(`/api/dsh-tavern/${method}`, input);
      return nativeHttp.readTavernJsonResponse(response);
    };
    try {
      const result = await (['getAssetPackPresentation', 'getStagePhonePresentation'].includes(method)
        ? presentation(read, signal) : read());
      checkCancelled(signal);
      // Match the fixed client's business-error fields and complete HTTP reply.
      if (!result || !result.ok) {
        const detail = result?.error && typeof result.error === 'object' ? result.error : null;
        const error = new Error(detail?.message || result?.error || '操作失败');
        if (detail) { error.code = detail.code; error.retryable = detail.retryable === true;
          error.mayHaveCharged = detail.mayHaveCharged === true; }
        if (typeof result?.errorCode === 'string' && result.errorCode) error.code = result.errorCode;
        if (result?.errorDetails) error.details = result.errorDetails;
        if (result?.failure) error.failure = result.failure;
        throw error;
      }
      if(workbench&&method==='getCardAssetBindings')
        nativeCardId=typeof result.cardId==='string'&&result.cardId?result.cardId:undefined;
      if(menuMethod&&method==='getCardAssetBindings')
        menuRead={revision:result.revision,stage:JSON.parse(JSON.stringify(result.extension?.stage || {}))};
      if(menuMethod&&method==='saveCardAssetBindings') menuRead=undefined;
      if(phoneMethod&&method==='getModConfig') {
        const next=new Set();
        for(const layer of ['card','global']) {
          const values=result[layer],photos=values?.photos?.fixed,wall=values?.wallpaper?.fixed?.file;
          for(const file of [...(Array.isArray(photos)?photos.map(row=>row?.file):[]),wall])
            if(typeof file==='string'&&phoneImagePath.test(file)) next.add(JSON.stringify([layer,file]));
        }
        phoneFiles=next;
      }
      return result;
    } catch (error) { checkCancelled(signal); throw error; }
  };
}
