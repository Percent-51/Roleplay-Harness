// Exact browser-safe consumer of the admitted host R2 close function.
import { fail } from './yunyang-composed-grants.product-0.1.mjs';
const assert = { equal(actual, expected) { if (actual !== expected) throw new TypeError('Exactly three composed bridges required'); } };
export function createYunyangComposedClose({ bridges, playService, target }) {
  assert.equal(bridges.length, 3);
  let inFlight, disposed = false;
  return { close(context) {
    if (disposed) return Promise.resolve({ status: 'closed' });
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        let prepareFailed = false, prepareFailure;
        await Promise.allSettled(bridges.map(bridge => Promise.resolve().then(() => bridge.prepareClose()).catch(error => {
          if (!prepareFailed) { prepareFailed = true; prepareFailure = error; }
          throw error;
        })));
        if (prepareFailed) throw prepareFailure;
        const closed = await playService.playClose({ runtimeId: target.runtimeId, workId: target.workId, sessionId: target.sessionId }, context);
        if (closed?.status !== 'closed') fail('WORK_UI_CLOSE_FAILED', '原宿主尚未关闭。');
      } catch (error) { await Promise.allSettled(bridges.map(bridge => Promise.resolve().then(() => bridge.resume()))); throw error; }
      await Promise.all(bridges.map(bridge => bridge.dispose())); disposed = true; return { status: 'closed' };
    })().finally(() => { inFlight = null; }); return inFlight;
  } };
}
