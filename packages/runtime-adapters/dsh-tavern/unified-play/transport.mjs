import { createNativeApi } from '../native-api.mjs';
import { extractFrameRuntime } from './extract-frame-runtime.mjs';
import { runtimeError } from '../adapter.mjs';

/** Existing official authentication path; no cookies or URLs leave the API closure. */
export function createPlayTransport({ service, api, sourceRoot, request = fetch } = {}) {
  const native = api ?? createNativeApi({ service, request: (url, options) => {
    const target = new URL(url);
    if (target.pathname === '/api/roleplay-harness-native') target.pathname = '/api/roleplay-harness-play';
    return request(target, options);
  } });
  const call = (method, input = {}) => native.bridge({ method, input });
  const cards = new Map();
  let storyModule;
  async function storyRows(transcript, view, native) {
    if (!sourceRoot) throw runtimeError('DSHT_SOURCE_REQUIRED', '第三统一投影需要固定本地来源');
    storyModule ??= extractFrameRuntime({ sourceRoot, requestedRoots: ['tavernStoryTranscriptRows', 'projectionPartsOf', 'tavernStoryTranscriptStreamRows'] })
      .then(({ source }) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`));
    const module = await storyModule;
    let rows = module.tavernStoryTranscriptRows(transcript);
    if (native?.assistantPartial) rows = module.tavernStoryTranscriptStreamRows(rows, native.assistantPartial, [],
      view.streamingStoryTurn ?? native.assistantPartial.turn, view.regenInProgress === true, view.streamingMessageUid);
    return rows.map(row => ({ ...row,
      ...(row.projection ? { projection: { ...row.projection, parts: module.projectionPartsOf(row.projection) } } : {}) }));
  }
  return {
    async verifyWork({ workId }) {
      const card = (await native.rpc('listCards')).cards?.find(card => card.path === workId);
      if (card) cards.set(workId, card);
      return Boolean(card);
    },
    create: () => call('create'),
    read: input => call('read', input),
    activate: ({ sessionId }) => call('activate', { sessionId }),
    activity: async ({ sessionId }) => (await native.rpc('getSessionActivity', { sessionId })).activity,
    submit: input => call('submit', input),
    continue: input => call('continue', input),
    cancel: input => call('cancel', input),
    flush: input => call('flush', input),
    render: (method, input) => call(`render:${method}`, input),
    async verify({ workId, sessionId }) {
      const { sessions } = await native.rpc('listSessions');
      return Array.isArray(sessions) && sessions.some(row => row.sessionId === sessionId && row.cardPath === workId &&
        ['story', 'script'].includes(row.mode || 'story'));
    },
    async openings({ workId }) {
      const prepared = await native.rpc('getCardOpenings', { path: workId, previewTransport: 'deferred-v1' });
      return { ...prepared, ...(cards.has(workId) ? { card: cards.get(workId) } : {}) };
    },
    async initializeOpening({ preparation }) {
      // Same two-step operation as initializeFullOpeningTemplate. The adapter
      // journals the allocated private draft before this fallible RPC.
      if (!preparation.preparationId) return preparation;
      const prepared = await native.rpc('initializeOpeningTemplate', { id: preparation.preparationId,
        compact: preparation.previewTransport === 'deferred-v1' });
      const result = structuredClone(preparation);
      for (const opening of result.openings ?? []) if (opening.openingPreview) {
        opening.openingPreview.runtime = prepared.runtime;
        if (result.previewTransport === 'deferred-v1') opening.openingPreview.worldbook = prepared.runtime?.context?.worldbook ?? prepared.worldbook ?? null;
      }
      return result;
    },
    async start({ workId, sessionId, openingId, preparationId, userName }) {
      // Explicit player start only: official startChat needs an attached
      // writer. Passive follow intentionally does not retain one after reads.
      await call('activate', { sessionId });
      return native.rpc('startChat', {
        path: workId, sessionId, mode: 'story', openingId, preparationId, userName, requestMode: 'dsh',
      });
    },
    async view({ sessionId, native: snapshot }) {
      // In this fixed version historyFrom=0 means the native reader stitches
      // its complete story window on one pinned revision, not a page offset.
      // `getStoryTranscript` returns the original Story view and transcript
      // from one pinned native window. Do not pair it with a separately read
      // card/session view whose revision may have moved in between.
      const { view, storyTranscript: transcript } = await native.rpc('getStoryTranscript', { sessionId, historyFrom: 0, includeToolCalls: true });
      if (!view || !transcript || transcript.from !== 0 || transcript.to !== transcript.messageCount - 1 ||
        !Array.isArray(transcript.messages) || transcript.messages.length !== transcript.messageCount) {
        throw runtimeError('DSHT_NATIVE_REPLY', '原生完整故事窗口缺失，不能返回局部历史');
      }
      return { ...view, unifiedStoryRows: await storyRows(transcript, view, snapshot), unifiedStoryTranscript: transcript };
    },
  };
}
