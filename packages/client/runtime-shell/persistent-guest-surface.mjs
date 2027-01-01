const scopeKeys = ['instanceId', 'runtimeId', 'workId', 'sessionId', 'viewId', 'pageId', 'documentGroup'];
const guests = new WeakMap();
const error = (code, message) => Object.assign(new Error(message), { code });
export function samePersistentGuestDescriptor(a, b) {
  return Boolean(a && b && scopeKeys.every(key => typeof a[key] === 'string' && a[key] && a[key] === b[key])
    && Array.isArray(a.stableOrigins) && Array.isArray(b.stableOrigins)
    && a.stableOrigins.length > 0 && a.stableOrigins.length === b.stableOrigins.length && a.stableOrigins.every((value, i) => value === b.stableOrigins[i]));
}
export function samePersistentGuestWitness(a, b) {
  return Boolean(a && b && a.leaseId === b.leaseId && a.grantId === b.grantId && a.partition === b.partition
    && samePersistentGuestDescriptor(a.descriptor, b.descriptor));
}
export function getPersistentGuestWitness(element) {
  const row = element && guests.get(element);
  return row?.phase === 'active' ? row.witness : null;
}
/** 只消费已批准 shell，既不构造 grant/URL，也不销毁 Electron guest。 */
export function createPersistentGuestSurface({ shell, surface, onChange = () => {}, onSurface = () => {} }) {
  const spec = surface?.storageRealm;
  if (surface?.nativePresentation !== 'persistent-guest' || typeof spec?.grantId !== 'string' || !spec.grantId
    || !samePersistentGuestDescriptor(spec.descriptor, spec.descriptor)) throw error('BROWSER_STORAGE_SURFACE_INVALID', '受管作品界面缺少当前文档授权。');
  if (!shell || ['acquire', 'ready', 'release', 'subscribe'].some(key => typeof shell[key] !== 'function'))
    throw error('BROWSER_STORAGE_SHELL_MISSING', '当前产品尚未接入受管作品界面。');
  let phase = 'acquiring', acquired = null, witness = null, element = null, started = false;
  // 私有lease只供原main释放；拒绝回执不能成为可渲染acquired。
  let reservedLeaseId = null;
  let readyDone = false, surfaceReady = false, released = false, releasePromise = null, lastError = null;
  let startPromise = null;
  const snapshot = () => Object.freeze({ phase, acquired, witness, error: lastError, element, control });
  const publish = () => { if (element) { if (phase === 'active') guests.set(element, { phase, witness }); else guests.delete(element); } onChange(snapshot()); };
  const admit = () => {
    if (!readyDone || !surfaceReady || phase !== 'preparing') return;
    phase = 'active'; publish(); onSurface({ kind: 'surface-ready', witness, element, control });
  };
  const accept = value => acquired && value?.grantId === spec.grantId
    && samePersistentGuestWitness({ ...acquired, grantId: spec.grantId }, value);
  const unsubscribe = shell.subscribe(value => {
    if (!accept(value) || released) return;
    if (value.lifecycle) {
      if (value.lifecycle.phase === 'retiring') { phase = 'retiring'; publish(); }
      else if (value.lifecycle.phase === 'release-failed') { phase = 'release-failed'; lastError = value.lifecycle.failure; publish(); }
      else if (value.lifecycle.phase === 'released') { released = true; phase = 'released'; publish(); unsubscribe(); }
      return;
    }
    if (!['preparing', 'active'].includes(phase) || !value.surface) return;
    if (value.surface.kind === 'surface-ready') { surfaceReady = true; admit(); }
    else if (phase === 'active' && (value.surface.kind === 'focus'
      || value.surface.kind === 'height' && Number.isFinite(value.surface.height) && value.surface.height >= 0 && value.surface.height <= 100000))
      onSurface({ ...value.surface, witness: value, element, control });
  });
  async function start() {
    if (started) return startPromise;
    started = true;
    startPromise = (async () => {
      try {
        const result = await shell.acquire(spec.grantId);
        if (typeof result?.leaseId === 'string' && result.leaseId) reservedLeaseId = result.leaseId;
        if (!samePersistentGuestDescriptor(result?.descriptor, spec.descriptor) || typeof result?.leaseId !== 'string'
          || !result.leaseId || result.src !== 'about:blank#rph-storage:' + result.leaseId
          || typeof result.partition !== 'string' || !result.partition.startsWith('persist:'))
          throw error('BROWSER_STORAGE_WITNESS_REJECTED', '受管作品文档授权与当前表面不一致。');
        if (phase !== 'acquiring') return;
        acquired = result;
        phase = 'preparing'; publish();
        const resultWitness = await shell.ready(result.leaseId);
        if (!accept(resultWitness)) throw error('BROWSER_STORAGE_WITNESS_REJECTED', '受管作品就绪回执与当前文档不一致。');
        if (phase !== 'preparing') return;
        witness = resultWitness; readyDone = true; admit();
      } catch (cause) { if (!['retiring', 'released', 'release-failed'].includes(phase)) { phase = 'error'; lastError = cause; publish(); } throw cause; }
    })();
    return startPromise;
  }
  async function release() {
    if (released) return;
    if (releasePromise) return releasePromise;
    phase = 'retiring'; if (acquired) lastError = null; publish();
    releasePromise = (async () => {
      try {
        // 关闭先于 acquire 回执：仍结清原已开始操作，不另建 guest。
        if (!reservedLeaseId && startPromise) { try { await startPromise; } catch { /* 原开始错误另存；仍释放已取得的 lease。 */ } }
        if (reservedLeaseId) await shell.release(reservedLeaseId);
        released = true; phase = 'released'; publish(); unsubscribe();
      } catch (cause) { phase = 'release-failed'; lastError = cause; publish(); throw cause; }
      finally { releasePromise = null; }
    })();
    return releasePromise;
  }
  const control = Object.freeze({ start, release, getSnapshot: snapshot,
    attach(node) { if (element && element !== node) guests.delete(element); element = node; publish(); },
    canInteract() { return phase === 'active' && Boolean(element?.isConnected) && getPersistentGuestWitness(element) === witness; } });
  return control;
}

/** Root唯一操作接头：只对当前明确guest分支等待main释放，旧caller逐项直通。 */
export function createPersistentGuestController({ controller, getControl, getPresentation = () => null, onError = () => {} }) {
  let cachedBase = null, cachedPresentation = null, cachedSnapshot = null;
  const getSnapshot = () => {
    const base = controller.getSnapshot(), presentation = getPresentation();
    if (base === cachedBase && presentation === cachedPresentation) return cachedSnapshot;
    cachedBase = base; cachedPresentation = presentation; cachedSnapshot = base;
    const play = base.play, d = presentation?.descriptor;
    if (play?.surface && presentation?.grantId && samePersistentGuestDescriptor(d, d)
      && ['runtimeId', 'workId', 'sessionId'].every(key => play[key] === d[key]))
      cachedSnapshot = { ...base, play: { ...play, surface: { ...play.surface, nativePresentation: 'persistent-guest', storageRealm: presentation } } };
    return cachedSnapshot;
  };
  const transition = method => async (...args) => {
    const current = getControl();
    if (current) {
      try { await current.release(); } catch (cause) { onError(cause); return false; }
      if (getControl() !== current && getControl()) return false;
    }
    return controller[method](...args);
  };
  const admission = method => (...args) => {
    const current = getControl();
    const surface = getSnapshot().play?.surface;
    if (surface?.nativePresentation === 'persistent-guest') {
      const witness = current?.getSnapshot().witness, expected = surface.storageRealm;
      if (!current || !current.canInteract() || !witness || witness.grantId !== expected?.grantId
        || !samePersistentGuestDescriptor(witness.descriptor, expected?.descriptor)) return Promise.resolve(false);
    }
    return controller[method](...args);
  };
  return Object.freeze({ ...controller, getSnapshot, close: transition('close'), open: transition('open'), resumeCurrent: transition('resumeCurrent'),
    submit: admission('submit'), action: admission('action') });
}
