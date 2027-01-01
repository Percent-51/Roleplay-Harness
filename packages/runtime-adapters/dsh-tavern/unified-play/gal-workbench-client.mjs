import { createNativeGalRuntime } from './official-gal-workbench-ports.mjs';
import { createGalWorkbenchJobs } from './gal-workbench-jobs.mjs';

/** One original workbench over the work owner's existing services. Only its
 * page placement/navigation is supplied here; original StagePanel/App, binding,
 * serial writer, prompts and menus remain native. No app apply/sidebar boot. */
export function mountGalWorkbench({ root, sessionId, cardPath, modules, native, inputs, rpc,
  packed, packLifetime, report, openTab, importBoundAudio, readBoundAudioImportStatus }) {
  if (root?.ownerDocument !== window.document || inputs.cardPath !== cardPath ||
      typeof openTab !== 'function') throw new Error('DSHT_GAL_WORKBENCH_IDENTITY');
  const { React, ReactDOM } = modules, { packUi } = packed.getBindings(), jobs = createGalWorkbenchJobs({ report });
  const auxiliary = new Set(); let renderer, binding, state = 'open', page = 'stage', renderPage;
  const send = (method, args, target, request = {}) => rpc(method, args, target,
    jobs.token() ? { ...request, galWriteJob: jobs.token() } : request);
  const ports = createNativeGalRuntime({ modules: {}, bindings: { React, ReactDOM, rpc: send,
    bubbleStore: inputs.bindings.bubbleStore, stageSessions: native.stageSessions,
    tavernErrorHub: { report: (_label, error) => report(error) },
    stageSidebar: { openTab({ type }, scope) {
      if (scope?.sessionId && scope.sessionId !== sessionId) throw new Error('DSHT_VIEW_IDENTITY');
      if (type === 'dsh-asset-library:library') { page = 'library'; renderPage?.(); return Promise.resolve(); }
      if (type === 'dsh-tavern:bubbles') { page = 'stage'; renderPage?.(); return Promise.resolve(); }
      return openTab({ type, sessionId });
    } } } });
  function originalBinding() {
    const port = packLifetime.packTransport;
    const next = ports.createAssetPackBinding({ service: port.service,
      rpc: ports.workbenchRpc(sessionId), engineRpc: ports.engineRpc, settings: port.settings,
      download: result => port.download(result), readExport: result => port.bytes(result),
      onUnavailable: fn => port.onUnavailable(fn) });
    next.writeJobs = jobs;
    const enabled = typeof importBoundAudio === 'function' || window.document.querySelector('meta[name="dsh-bound-audio-import"]')?.content === 'enabled';
    if (enabled) {
      const records = new Map();
      const request = importBoundAudio ?? (async packId => {
        const response = await window.fetch('/api/roleplay-harness-play', {method:'POST', credentials:'same-origin',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({method:'importBoundAudio',input:{action:'import-bound-audio',packId}})});
        const result = await response.json();
        if (!result.ok) throw Object.assign(new Error(result.error?.message || '绑定音频导入失败'), {code:result.error?.code});
        return result.value;
      });
      next.importBoundAudio = packId => {
        if (state !== 'open' || !jobs.isOpen()) return Promise.reject(new Error('DSHT_CLOSING'));
        const record = records.get(packId);
        if (record?.task) return record.task;
        const run = () => request(packId);
        const task = record?.id ? jobs.retryWrite(record.id) : jobs.admit(run);
        const entry = record ?? {}; entry.task=task; records.set(packId,entry);
        void task.then(()=>{entry.task=null;entry.id=undefined;},error=>{
          entry.task=null;entry.id=jobs.getSnapshot().failures.find(row=>row.error===error)?.id;
        });
        return task;
      };
      next.readBoundAudioImportStatus = packId => {
        if (state === 'retired') return Promise.reject(new Error('DSHT_CLOSING'));
        const read = readBoundAudioImportStatus ?? (async id => {
          const response = await window.fetch('/api/roleplay-harness-play', {method:'POST',credentials:'same-origin',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({method:'readBoundAudioImportStatus',input:{packId:id}})});
          const result = await response.json();
          if (!result.ok) throw Object.assign(new Error(result.error?.message || '绑定音频状态核对失败'), {code:result.error?.code});
          return result.value;
        });
        if (state !== 'open') return Promise.resolve({packId,state:'closing',message:'工坊正在关闭，不能开始新的状态核读。'});
        const task=Promise.resolve().then(()=>read(packId));auxiliary.add(task);
        void task.then(()=>auxiliary.delete(task),()=>auxiliary.delete(task));return task;
      };
    }
    // Observe the complete original preview/loading methods, not only their
    // IO headers. Their inactive path may release a late lease after dispose.
    for (const name of ['loadSettings', 'setGlobalEnabled', 'previewMedia']) {
      const original = next[name];
      next[name] = (...args) => {
        if (state !== 'open' && !jobs.token()) return Promise.reject(new Error('DSHT_CLOSING'));
        const task = original.apply(next, args); auxiliary.add(task);
        void task.then(() => auxiliary.delete(task), () => auxiliary.delete(task)); return task;
      };
    }
    return next;
  }
  class Boundary extends React.Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(error) { return { error }; }
    componentDidCatch(error) { report(error); }
    render() { return this.state.error ? React.createElement('p', { role: 'alert' }, this.state.error.message) : this.props.children; }
  }
  function View() {
    const [, update] = React.useState(0); renderPage = () => update(n => n + 1);
    const bound = packUi.stageScope.use();
    if (!bound) return React.createElement('p', { role: 'status' }, '正在加载原舞台设置…');
    const nav = ports.stageNav(sessionId);
    const children = page === 'library' ? React.createElement(packUi.App, { enabled: true, binding, sessionId, cardPath,
      nav: { take: ports.packNav.take, subscribe: ports.packNav.subscribe, openTab: nav.openTab } }) :
      React.createElement(packUi.StagePanel, { binding, sessionId, cardPath, nav, prompts: ports.stagePrompts(sessionId) });
    return React.createElement('div', { className: 'fork-tab-scroll' }, children);
  }
  function mount() {
    binding = originalBinding(); renderer = ReactDOM.createRoot(root);
    ReactDOM.flushSync(() => renderer.render(React.createElement(Boundary, null, React.createElement(View))));
  }
  mount();
  async function settleAuxiliary() { while (auxiliary.size) await Promise.allSettled([...auxiliary]); }
  return {
    async prepare(kind) {
      state = 'draining';
      try {
        await jobs.quiesce();
        if (kind !== 'beforeSubmit') {
          ReactDOM.flushSync(() => renderer.unmount()); renderer = undefined; renderPage = undefined;
          binding.dispose(); binding = undefined;
        }
        await settleAuxiliary(); state = 'frozen';
      } catch (error) { await settleAuxiliary(); state = 'frozen'; throw error; }
    },
    resume() { jobs.resume(); state = 'open'; if (!renderer) mount(); },
    retryWrite: id => jobs.retryWrite(id),
    retire() { if (renderer || state !== 'frozen') throw new Error('DSHT_GAL_WORKBENCH_NOT_PREPARED'); jobs.retire(); state = 'retired'; },
    getSnapshot: () => ({ state, page, mounted: !!renderer, jobs: jobs.getSnapshot(), auxiliary: auxiliary.size }),
  };
}
