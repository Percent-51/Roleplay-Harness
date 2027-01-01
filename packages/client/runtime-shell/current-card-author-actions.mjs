const keys = ['id','projectId','projectDescriptionId','sessionId'];
const fail = (code, message, unknown = false) => ({ ok: false, error: {code,message,unknown} });
const notDispatched = new Set(['CREATOR_INPUT_INVALID','CREATOR_CONFIRMED_READ_ONLY','CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED',
  'PROJECT_NOT_OPEN','CREATOR_PROJECT_FORBIDDEN','CREATOR_OWNER_BUSY','CREATOR_OWNER_UNAVAILABLE','CREATOR_ORIGIN_CHANGED',
  'DSHT_CURRENT_AUTHOR_STOP_UNAVAILABLE','DSHT_OPENING_DIAGNOSIS_UNAVAILABLE']);
const sameQuery = (a,b) => a && b && keys.every(key => a[key] === b[key]);
/** Keeps one original pending operation; reads do not dispatch a model or mint an action. */
export function createCurrentCardAuthorActions({ enabled, postJson }) {
  const rows = new Map(), listeners = new Set();
  const publish = () => { for (const listener of listeners) listener(); };
  const remove = projectId => { if (rows.delete(projectId)) publish(); };
  const view = row => Object.freeze({ projectId: row.projectId, operation: row.operation, request: row,
    query: row.query, cancelRequested: row.requested, inFlight: row.inFlight, observing: row.observing, status: row.status });
  async function observe(row, cancel) {
    if (rows.get(row.projectId) !== row) return fail('CURRENT_AUTHOR_STOP_SCOPE','请求已切换');
    if (row.observing) return fail('CREATOR_PROJECT_BUSY','正在读取同一次作者结果');
    row.observing = true;
    try {
      if (!row.query) {
        const found = await postJson('current-author-pending', {projectId:row.projectId});
        if (!found.ok) return found;
        const q = found.value?.query;
        if (!q) return {ok:true,value:{status:row.requested?'requested':'pending',state:'pending',cancelRequested:row.requested}};
        if (Object.keys(q).length !== 4 || q.projectId !== row.projectId || !keys.every(k => typeof q[k] === 'string' && q[k]))
          return fail('CREATOR_RESULT_INVALID','原作者未提供准确当次查询',true);
        row.query = Object.freeze({...q});
      }
      const result = await postJson(cancel || row.requested && !row.sent ? 'stop-current-author' : 'read-current-author', row.query);
      if (cancel || row.requested) row.sent = true;
      if (!result.ok) return result;
      if (!sameQuery(result.value,row.query)) return fail('CREATOR_RESULT_INVALID','原作者终态不属于当次请求',true);
      const receipt = result.value.receipt;
      if (result.value.status === 'cancelled' && (!row.sent || result.value.state !== 'terminal' ||
        receipt?.agentDisposed !== true || receipt?.ownerRevoked !== true || receipt?.leaseReleased !== true ||
        receipt?.nativeOutcome?.cancelled !== true || receipt?.nativeOutcome?.cancelReason !== 'user'))
        return fail('CREATOR_RESULT_INVALID','原作者未确认本次停止及资源释放',true);
      row.status = result.value.status;
      row.terminal = result.value.state === 'terminal' && receipt?.agentDisposed === true && receipt?.ownerRevoked === true && receipt?.leaseReleased === true;
      row.outcome = result.value;
      if (row.terminal && !row.inFlight) remove(row.projectId);
      return result;
    } finally { row.observing = false; }
  }
  return Object.freeze({
    subscribeCurrentAuthor(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    hasPendingCurrentAuthor: () => rows.size > 0,
    pendingCurrentAuthor: projectId => rows.has(projectId) ? view(rows.get(projectId)) : null,
    async run(projectId, operation, task) {
      if (!enabled) return task();
      if (rows.has(projectId)) return fail('CREATOR_PROJECT_BUSY','原作者请求仍待收束',true);
      const row = {projectId,operation,inFlight:true,observing:false,requested:false,sent:false,query:null,status:'pending'};
      rows.set(projectId,row);publish();
      try {
        const result = await task();
        row.result = result;
        if (!row.query && !result.ok && result.error?.unknown !== true && notDispatched.has(result.error?.code)) remove(projectId);
        // A requested stop never turns a late model reply into a successful proposal.
        if (row.requested && result.ok) return fail('DSHT_CURRENT_AUTHOR_STOP_PENDING','停止仍待原终态核对，保留原稿',true);
        return result;
      } finally {
        row.inFlight = false;
        if (row.terminal) remove(projectId);
      }
    },
    stopCurrentAuthor({projectId, request}) {
      const row = rows.get(projectId);
      if (!row || row !== request) return Promise.resolve(fail('CURRENT_AUTHOR_STOP_SCOPE','不是当前原作者请求'));
      row.requested = true;
      return observe(row, !row.sent);
    },
    readCurrentAuthor({projectId, request}) {
      const row = rows.get(projectId);
      if (!row || row !== request) return Promise.resolve(fail('CURRENT_AUTHOR_STOP_SCOPE','不是当前原作者请求'));
      return observe(row,false);
    },
  });
}
