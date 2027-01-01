import { createNativeGalRuntime } from './official-gal-pack-lifetime.mjs';

/** One original port's resource boundary. No Session, endpoint admission or
 * persistence is created here. drain means actual local task settlement, not
 * native saved:true; original swallowed cleanup errors remain observable. */
export function createNativeGalPackLifetime(options) {
  const pending = new Map(), unresolved = new Map(), outcomes = [], references = new WeakMap();
  let referenceId = 0;
  let bootstrapOnly=true, bootstrapSealed=false;
  let state = 'open', sequence = 0, barrier;
  const failure = code => Object.assign(new Error(code), { code });
  function bodyIdentity(value) {
    if (value === undefined || value === null || typeof value === 'string') return value ?? null;
    // Original upload bytes keep identity without serialization/toJSON/digest.
    if (typeof value !== 'object' && typeof value !== 'function') return value;
    if (!references.has(value)) references.set(value, ++referenceId);
    return { resourceReference: references.get(value) };
  }
  function keyOf(kind, args) {
    // Only native IO has a recovery key. Public input is evaluated solely by
    // the original call() and control() once, including its own parse errors.
    if (kind === 'send') return JSON.stringify([kind, args[0], args[1]?.method ?? 'GET',
      bodyIdentity(args[1]?.body), args[2] ?? false, args[3] ?? 30000]);
    if (kind === 'upload') return JSON.stringify([kind, args[0], bodyIdentity(args[1]), args[3]]);
  }
  function observe(kind, args, run) {
    let read=kind==='connect';
    if(kind==='send'&&args[0]==='control'&&typeof args[1]?.body==='string')try{read=JSON.parse(args[1].body).method==='capabilities';}catch{}
    if(!read)bootstrapOnly=false;
    if (state === 'retired') return Promise.reject(failure('DSHT_GAL_PACK_RETIRED'));
    const id = ++sequence, key = keyOf(kind, args);
    // Register before execution, including a synchronously throwing native IO.
    const task = Promise.resolve().then(run).then(value => {
      if (key !== undefined && (unresolved.get(key)?.id ?? Infinity) < id) unresolved.delete(key);
      return value;
    }, error => {
      const record = { id, kind, status: 'rejected', error };
      outcomes.push(record);
      if (key !== undefined) unresolved.set(key, { ...record, args, run });
      throw error;
    }).finally(() => pending.delete(id));
    pending.set(id, { kind, task });
    return task;
  }
  function admit(kind, args, run) {
    if (state !== 'open') return Promise.reject(failure(state === 'retired' ? 'DSHT_GAL_PACK_RETIRED' : 'DSHT_CLOSING'));
    return observe(kind, args, run);
  }
  const native = createNativeGalRuntime({ modules: {}, bindings: {} }).createPackTransport({ ...options, observe });
  const service = { ...native.service };
  for (const [name, value] of Object.entries(native.service)) {
    if (typeof value === 'function' && name !== 'subscribe')
      service[name] = (...args) => admit(`service:${name}`, args, () => value.apply(native.service, args));
  }
  // Capabilities are set by the original connect(), never a copied ready flag.
  Object.defineProperty(service, 'capabilities', { enumerable: true, get: () => native.service.capabilities });
  const port = { ...native, service,
    settings: Object.fromEntries(Object.entries(native.settings).map(([name, value]) =>
      [name, (...args) => admit(`settings:${name}`, args, () => value.apply(native.settings, args))])),
    bytes: (...args) => admit('bytes', args, () => native.bytes(...args)),
    download: (...args) => admit('browser-download-dispatch', args, () => native.download(...args)),
    start() {
      if (state !== 'open') throw failure(state === 'retired' ? 'DSHT_GAL_PACK_RETIRED' : 'DSHT_CLOSING');
      native.start();
    },
    dispose: () => retire(),
  };
  // Feed gates belong to the resource owner, not arbitrary UI controls.
  delete port.pauseFeed; delete port.resumeFeed;
  function quiesce() {
    if (state === 'retired') return Promise.reject(failure('DSHT_GAL_PACK_RETIRED'));
    if (barrier) return barrier;
    state = 'draining'; native.pauseFeed();
    barrier = (async () => {
      while (pending.size) await Promise.allSettled([...pending.values()].map(row => row.task));
      state = 'frozen';
      return { drained: true, failures: [...unresolved.values()].map(({ args, run, ...record }) => record),
        feed: 'client-closed', persistence: 'caller-owned' };
    })();
    return barrier;
  }
  function resume() {
    if (state === 'retired') throw failure('DSHT_GAL_PACK_RETIRED');
    if (state === 'draining') throw failure('DSHT_BUSY');
    if (state !== 'frozen') throw failure('DSHT_GAL_PACK_NOT_FROZEN');
    state = 'open'; barrier = undefined; native.resumeFeed();
  }
  function retire() {
    if (state === 'retired') return { retired: true };
    if (state !== 'frozen' || pending.size) throw failure('DSHT_GAL_PACK_NOT_DRAINED');
    if (unresolved.size) throw unresolved.values().next().value.error;
    // Original callbacks still run. A thrown cleanup Error is not replaced or
    // turned into success; frozen state and its evidence remain for the caller.
    native.dispose(); state = 'retired'; return { retired: true };
  }
  function retryCleanup(id) {
    const record = [...unresolved.values()].find(row => row.id === id && row.kind === 'send');
    const payload = record && typeof record.args[1]?.body === 'string' ? JSON.parse(record.args[1].body) : null;
    if (!record || record.args[0] !== 'control' || !['releaseLease', 'discardUpload'].includes(payload?.method))
      return Promise.reject(failure('DSHT_GAL_PACK_CLEANUP_ID'));
    // Explicitly retry only an actually held failed native cleanup operation.
    // No arbitrary method, ticket, read or unknown mutation can be replayed.
    return admit(record.kind, record.args, record.run);
  }
  async function waitForBootstrap() {
    while(!native.available()) {
      if(outcomes.length)throw outcomes[0].error;
      if(!pending.size){await Promise.resolve();if(!native.available())throw failure('DSHT_GAL_BOOTSTRAP_NOT_AVAILABLE');}
      else await Promise.allSettled([...pending.values()].map(row=>row.task));
    }
    return {available:true};
  }
  async function abortBootstrap() {
    if(bootstrapSealed||!bootstrapOnly)throw failure('DSHT_GAL_BOOTSTRAP_STARTED');
    await quiesce();
    if(bootstrapSealed||!bootstrapOnly)throw failure('DSHT_GAL_BOOTSTRAP_STARTED');
    // Only capability reads occurred: no lease, upload, runtime or save exists.
    // Preserve all original failed read outcomes instead of inventing saved.
    native.dispose();state='retired';return {aborted:true,saved:false,failures:[...outcomes]};
  }
  return { waitForBootstrap, abortBootstrap, sealBootstrap(){bootstrapSealed=true;}, packTransport: port, quiesce, resume, retire, retryCleanup,
    getSnapshot: () => ({ state, pending: [...pending].map(([id, row]) => ({ id, kind: row.kind })),
      unresolved: [...unresolved.values()].map(({ args, run, ...record }) => record), outcomes: [...outcomes] }) };
}
