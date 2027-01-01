import { createUnifiedPlayHttpService } from './play-transport.mjs';
import { attachTurnResonanceService } from './turn-resonance-transport.mjs';

export const COOPERATIVE_PLAY_RUNTIME_ID = 'cooperative-rp-runtime';
export function createConfiguredCooperativePlayService(boot, options) {
  if (boot === undefined) return undefined;
  if (boot?.enabled !== true || boot.runtimeId !== COOPERATIVE_PLAY_RUNTIME_ID
    || boot.endpoint !== '/api/cooperative-play' || boot.canCreate !== false) throw new TypeError('Invalid cooperative play capability');
  return attachTurnResonanceService(createUnifiedPlayHttpService({ ...options, endpoint: '/api/cooperative-play' }));
}

/** 原service按固定身份组合，不改端点或创建第二套玩家controller。 */
export function composeCooperativeServices({ libraryService, playService, cooperativeService }) {
  let pendingStatus;
  const invalid = () => Object.assign(new Error('Invalid cooperative fixed instance list'), {
    code: 'INVALID_RUNTIME_REPLY', publicMessage: 'Living-World 固定实例目录无效，请重新读取。',
  });
  const status = () => {
    if (!pendingStatus) pendingStatus = Promise.resolve().then(() => cooperativeService.playStatus({ runtimeId: COOPERATIVE_PLAY_RUNTIME_ID })).then(value => {
      if (value?.runtimeId !== COOPERATIVE_PLAY_RUNTIME_ID || value.unifiedPlay !== true || value.canCreate !== false || !Array.isArray(value.works)) throw invalid();
      const identities = new Set();
      const works = value.works.map(row => {
        if (!row || typeof row.workId !== 'string' || !row.workId || typeof row.sessionId !== 'string' || !row.sessionId || typeof row.title !== 'string') throw invalid();
        const key = JSON.stringify([row.workId, row.sessionId]); if (identities.has(key)) throw invalid(); identities.add(key);
        if (row.sessionTitle !== undefined && (typeof row.sessionTitle !== 'string' || !row.sessionTitle)) throw invalid();
        return { workId: row.workId, sessionId: row.sessionId, title: row.title,
          ...(row.sessionTitle !== undefined ? { sessionTitle: row.sessionTitle } : {}) };
      });
      return { runtimeId: COOPERATIVE_PLAY_RUNTIME_ID, unifiedPlay: true, canCreate: false, works,
        ...Object.fromEntries(['chatFork','archiveExport','forkOrder','playMethods','turnModeSelection'].filter(key=>value[key]!==undefined).map(key=>[key,value[key]])),
        ...(value.requestOutcomeQuery === true ? { requestOutcomeQuery: true } : {}) };
    }).finally(() => { pendingStatus = null; });
    return pendingStatus;
  };
  const cooperative = input => input?.runtimeId === COOPERATIVE_PLAY_RUNTIME_ID;
  return {
    libraryService: {
      ...libraryService,
      async getStatus(input) { return cooperative(input) ? { ...(await status()), state: 'ready', label: 'Living-World' } : libraryService.getStatus(input); },
      async listWorks(input) {
        if (!cooperative(input)) return libraryService.listWorks(input);
        const works = new Map(); for (const row of (await status()).works) if (!works.has(row.workId)) works.set(row.workId, { workId: row.workId, title: row.title, canEdit: false });
        return [...works.values()];
      },
      async listSessions(input) {
        if (!cooperative(input)) return libraryService.listSessions(input);
        return (await status()).works.filter(row => row.workId === input.workId).map(row => ({ workId: row.workId, sessionId: row.sessionId, title: row.sessionTitle ?? row.sessionId }));
      },
    },
    playService: { ...Object.fromEntries(['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose'].map(method => [method,
      input => cooperative(input) ? method === 'playStatus' ? status() : cooperativeService[method](input) : playService[method](input)])),
      ...Object.fromEntries(['playFork','playExport'].filter(method=>typeof cooperativeService[method]==='function').map(method=>[method,
        input=>cooperative(input)?cooperativeService[method](input):playService[method](input)])),
      ...(typeof cooperativeService.bindTurnResonanceConsumer === 'function' ? { bindTurnResonanceConsumer: owner => cooperativeService.bindTurnResonanceConsumer(owner) } : {}) },
  };
}
