const fail = code => Object.assign(new Error(code), { code });
/** Browser retains only the native opaque action's read/stop receipt. The
 * existing authenticated work-document control admits it; RPC JSON is not a grant. */
export function createHistoricalDirectorClient({ identity, call, pause = ms => new Promise(done => setTimeout(done, ms)) }) {
  const actions = new Map(); let closing = false;
  const key = (sessionId, turn) => JSON.stringify([sessionId, turn]);
  const check = sessionId => { if (sessionId !== identity.sessionId) throw fail('DSHT_VIEW_IDENTITY'); };
  async function read(row) { return call('render:historicalDirectorRead', { ...identity, requestId:row.requestId,stopId:row.stopId,turn:row.turn }); }
  async function retry(args, sessionId) {
    check(sessionId); if (closing) throw fail('DSHT_DIRECTOR_DOCUMENT_CLOSING');
    if (!Number.isSafeInteger(args?.turn) || Object.keys(args).some(name => !['turn','guidance'].includes(name))) throw fail('DSHT_DIRECTOR_ACTION_SCOPE');
    const id = key(sessionId, args.turn), old = actions.get(id);
    if (old && !old.leaseReleased) throw fail('DSHT_DIRECTOR_ACTION_BUSY');
    const row={turn:args.turn,leaseReleased:false};
    row.accepted=call('render:historicalDirectorRetry',{...identity,turn:args.turn,guidance:args.guidance??''}).then(accepted=>{Object.assign(row,{requestId:accepted.requestId,stopId:accepted.stopId,leaseReleased:accepted.leaseReleased});if(!row.requestId||!row.stopId)throw fail('DSHT_DIRECTOR_ACTION_REPLY');return accepted;});
    actions.set(id,row);
    const accepted=await row.accepted;
    let result = accepted;
    while (!result.leaseReleased) { await pause(25); result = await read(row); }
    if (actions.get(id) === row) row.leaseReleased = true;
    if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result;
  }
  async function stop(args, sessionId) {
    check(sessionId); const row = actions.get(key(sessionId, args?.turn));
    if (!row || row.leaseReleased) throw fail('DSHT_DIRECTOR_ACTION_RETIRED');
    await row.accepted;
    if(row.leaseReleased)throw fail('DSHT_DIRECTOR_ACTION_RETIRED');
    if (args.requestId !== undefined && (args.requestId!==row.requestId||args.stopId!==row.stopId)) throw fail('DSHT_DIRECTOR_ACTION_NOT_FOUND');
    const result = await call('render:historicalDirectorStop', { ...identity, requestId: row.requestId, stopId: row.stopId, turn: row.turn });
    if (!result.leaseReleased) throw fail('DSHT_DIRECTOR_DRAIN_PENDING'); row.leaseReleased = true; return result;
  }
  return Object.freeze({ retry, stop, async close() { closing = true; return call('render:historicalDirectorClose', identity); },
    resume() { if (closing) throw fail('DSHT_DIRECTOR_DOCUMENT_CLOSING'); } });
}
