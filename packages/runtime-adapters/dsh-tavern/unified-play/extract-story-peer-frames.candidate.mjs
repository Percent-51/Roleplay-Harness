import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { extractStoryProjectionRuntime } from './extract-story-projection.candidate.mjs';
import { extractFrameRuntime } from './extract-frame-runtime.mjs';
import { peerFrameStorageLeaseSource } from './peer-frame-storage-lease.candidate.mjs';

/** Bind the original components/retained manager to the actual peer document,
 * sharing the original factory, Session retention, panel registry and queue. */
export async function extractStoryPeerFrameRuntime(input) {
  const base = await extractStoryProjectionRuntime({...input,galRoots:[...new Set([...input.galRoots,'tavernScriptLayers'])]}), plugin = join(resolve(input.sourceRoot), 'tavern-plugin');
  const text = await readFile(join(plugin, 'lib/client.js'), 'utf8');
  const { parse } = createRequire(join(plugin, 'package.json'))('acorn');
  const declarations = new Map();
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && ['TavernMessageFrame', 'TavernRetainedMessageFrame','createTavernMessageFrameLifecycle'].includes(node.id?.name))
      declarations.set(node.id.name, text.slice(node.start, node.end));
    for (const value of Object.values(node)) { if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value); }
  }
  walk(parse(text, { ecmaVersion: 'latest', sourceType: 'script' }));
  if (declarations.size !== 3) throw new Error('DSHT_STORY_PEER_FRAME_COMPONENTS');
  // The Script roots do not select the lifecycle. Reuse the existing Frame
  // extractor's complete native lifecycle with its already-defined explicit
  // coalesced-report flush, rather than calling a method absent in Gal's copy.
  const adapted=await extractFrameRuntime({sourceRoot:input.sourceRoot,requestedRoots:['createTavernMessageFrameLifecycle']});
  const adaptedTree=parse(adapted.source,{ecmaVersion:'latest',sourceType:'module'});
  const lifecycle=adaptedTree.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='createTavernMessageFrameLifecycle');
  if(!lifecycle)throw new Error('DSHT_STORY_PEER_FLUSH_SOURCE');
  const lifecycleBefore=declarations.get('createTavernMessageFrameLifecycle'),lifecycleAfter=adapted.source.slice(lifecycle.start,lifecycle.end);
  const frameSource = peerFrameStorageLeaseSource+`function createStoryFrameRenderer({window: host}) {
    if (!host?.document || host.location.origin !== window.location.origin) throw new Error('DSHT_STORY_FRAME_REALM');
    const originalLifecycle = createTavernMessageFrameLifecycle;
    const offs = [];
    const retention = {...tavernSessionRetention, onLeave(listener) {
      const off = tavernSessionRetention.onLeave(listener); if (typeof off === 'function') offs.push(off); return off;
    }};
    return (() => {
      const window = host;
      const lifecycles = new Set(), nodes = new WeakMap(), documents = new Set(), wrapped = new WeakSet(), readyTokens = new Set(), listeners = new Set();
      const notify = () => { for (const listener of listeners) listener(); };
      function observe(state) {
        for (const descriptor of [state.visibleDocument, state.pendingDocument].filter(Boolean)) {
          if (wrapped.has(descriptor)) continue;
          wrapped.add(descriptor); const ref = descriptor.ref;
          descriptor.ref = node => { ref(node); if (node) { nodes.set(descriptor, node); documents.add(descriptor); }
            else { nodes.delete(descriptor); documents.delete(descriptor); readyTokens.delete(descriptor.token); } notify(); };
        }
      }
      const createTavernMessageFrameLifecycle = initial => {
        const lifecycle = originalLifecycle(initial, {window:host, rpc});
        observe(lifecycle.snapshot());
        // The native lifecycle is frozen. Observe through a caller facade;
        // its own start/update/flush and source/token gates remain intact.
        return Object.freeze({...lifecycle, start(listener) {
          lifecycles.add(lifecycle);
          const stop = lifecycle.start(state => { observe(state); listener(state); notify(); });
          return () => { stop(); lifecycles.delete(lifecycle); notify(); };
        }});
      };
      const tavernRetainedFrames = createRetainedTavernFrames({window:host, retention,
        panels:tavernPanelRegistry, createLifecycle:createTavernMessageFrameLifecycle});
      ${declarations.get('TavernRetainedMessageFrame')}
      ${declarations.get('TavernMessageFrame')}
      const receive = event => {
        if (event.data?.type !== 'dsh-tavern-frame-ready') return;
        for (const lifecycle of lifecycles) {
          const state = lifecycle.snapshot();
          for (const descriptor of [state.visibleDocument,state.pendingDocument].filter(Boolean)) {
            const node = nodes.get(descriptor);
            if (descriptor.token === event.data.token && node?.contentWindow === event.source) {
              readyTokens.add(descriptor.token); queueMicrotask(notify);
            }
          }
        }
      };
      const releaseStorage = retainStoryPeerStorage(host);
      host.addEventListener('message', receive);
      let disposed = false;
      return {Component:TavernMessageFrame,
        async flushRuntime() { for (const lifecycle of [...lifecycles]) await lifecycle.flushRuntime(); },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot() {
          const rows = [...lifecycles].map(lifecycle => lifecycle.snapshot());
          const visible = new Set(rows.map(state => state.visibleDocument));
          return {disposed, frames:rows.length, ready:!disposed && ![...documents].some(descriptor =>
            !visible.has(descriptor) && nodes.get(descriptor)?.isConnected) && rows.every(state => !state.pendingDocument &&
            readyTokens.has(state.visibleDocument.token) && nodes.get(state.visibleDocument)?.isConnected === true)};
        }, dispose() {
        if (disposed) return;
        tavernRetainedFrames.clear();
        host.removeEventListener('message', receive);
        releaseStorage();
        for (const off of offs.splice(0)) off();
        disposed = true; notify(); listeners.clear();
      }};
    })();
  }
  function bindStoryFrameElements(value, Component) {
    if (Array.isArray(value)) return value.map(child => bindStoryFrameElements(child, Component));
    if (!React.isValidElement(value)) return value;
    if (value.type === TavernMessageFrame) return React.createElement(Component, {...value.props, key:value.key});
    if (value.props.children === undefined) return value;
    return React.cloneElement(value, undefined, bindStoryFrameElements(value.props.children, Component));
  }`;
  const projectionBefore = 'const renderProjection = renderTavernProjection;';
  const projectionAfter = 'const renderProjection = props.frameComponent ? (projection, options) => bindStoryFrameElements(renderTavernProjection(projection, options), props.frameComponent) : renderTavernProjection;';
  const returnBefore = `\nreturn {${base.roots.join(',')}};\n}\n`;
  const returned = [...base.roots, 'createStoryFrameRenderer'];
  const returnAfter = `\n${frameSource}\nreturn {${returned.join(',')}};\n}\n`;
  if (base.source.split(projectionBefore).length !== 2 || base.source.split(returnBefore).length !== 2||base.source.split(lifecycleBefore).length!==2)
    throw new Error('DSHT_STORY_PEER_FRAME_SEAM');
  const source = base.source.replace(projectionBefore, projectionAfter).replace(lifecycleBefore,lifecycleAfter).replace(returnBefore, returnAfter);
  if (source.replace(returnAfter, returnBefore).replace(lifecycleAfter,lifecycleBefore).replace(projectionAfter, projectionBefore) !== base.source)
    throw new Error('DSHT_STORY_PEER_FRAME_REVERSE');
  parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  return {...base, source, roots:returned, peerFrames:{originalComponents:[...declarations].filter(([name])=>name!=='createTavernMessageFrameLifecycle'),
    seams:[{before:projectionBefore,after:projectionAfter},{before:lifecycleBefore,after:lifecycleAfter},{before:returnBefore,after:returnAfter}],
    reversedToStoryExact:true, newRuntimeFactories:0, nativeQueue:'same original forkFrameStorage'}};
}
