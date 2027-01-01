import { AsyncLocalStorage } from 'node:async_hooks';

/** One owner, ahead of its original mutation queues. No browser lease or store. */
export function createCreatorOwnerGate() {
  const held = new AsyncLocalStorage();
  let tail = Promise.resolve(), active = null;
  function run(task) {
    if (typeof task !== 'function') throw new TypeError('Owner mutation requires a task');
    const inherited = held.getStore();
    if (inherited && inherited === active && inherited.open) return Promise.resolve().then(task);
    const turn = tail.then(async () => {
      const token = { open: true };
      active = token;
      try { return await held.run(token, task); }
      finally { token.open = false; active = null; }
    });
    tail = turn.catch(() => {});
    return turn;
  }
  const wrap = (label, fn) => {
    if (typeof fn !== 'function') throw new TypeError(`Original owner lacks ${label}`);
    return function (...args) { return run(() => fn.apply(this, args)); };
  };
  function guard(port, names) {
    const methods = Object.fromEntries(names.map(name => [name, wrap(name, port[name])]));
    return Object.freeze({ ...port, ...methods });
  }
  function guardProfile(port) {
    const names = ['writeBytes', 'writeJson', 'updateJson', 'remove'];
    const protectedPath = path => /^(?:resources\/|cast-assets\/|asset-packs\/|card-plugins\/|card-projection-revisions\.json$|card-organization\.json$)/u.test(String(path));
    return Object.freeze({ ...port, ...Object.fromEntries(names.map(name => [name, function (...args) {
      return protectedPath(args[0]) ? run(() => port[name](...args)) : port[name](...args);
    }])) });
  }
  function guardCardPlugins(port) {
    const protectedPort = guard(port, ['stage', 'enable', 'disable', 'remove', 'movePath']);
    let managed;
    return Object.freeze({ ...protectedPort, managed(...args) {
      return managed ??= guard(port.managed(...args), ['inspect', 'read', 'releasesNeedUpdate', 'readReleases', 'compareAndSwap']);
    } });
  }
  return Object.freeze({ run, wrap, guard, guardProfile, guardCardPlugins, idle: () => tail, held: () => Boolean(held.getStore()?.open && held.getStore() === active) });
}
