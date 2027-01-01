// Private replay only: the caller must supply the reviewed source in memory.
import { createHash } from 'node:crypto';

// This is a protocol marker in historical responses, never a filesystem path.
const marker = '/* world-runtime-helper-4.12.1-event-stop */';
export const hasEventStopProjection = source => typeof source === 'string' && source.includes(marker);

// Pin the original lexical sites as a group. Keep unrelated cumulative edits,
// but reject missing, repeated or changed sites before any transformation.
export function reviewedHelperSites(source, sites, integrity, error) {
  const fragments = sites.map(([anchor, length, fromEnd = false]) => {
    const index = source.indexOf(anchor);
    if (index < 0 || source.lastIndexOf(anchor) !== index) throw error;
    const start = fromEnd ? index + anchor.length - length : index;
    if (start < 0) throw error;
    return source.slice(start, start + length);
  });
  if (createHash('sha384').update(JSON.stringify(fragments)).digest('hex') !== integrity) throw error;
  return fragments;
}

export function projectHelper4121EventStopSource(source, { version } = {}) {
  const error = Object.assign(new Error('Expected the reviewed original Helper callback sites exactly once'),
    { code: 'ST_HELPER_EVENT_SOURCE_DRIFT' });
  if (version !== '4.12.1' || typeof source !== 'string' || hasEventStopProjection(source)) throw error;
  const [on, last, first, once, map, wrapper, handle, remove] = reviewedHelperSites(source, [
    ['function HU(', 76], ['function WU(', 82], ['function GU(', 83], ['function KU(', 88],
    ['var LU=', 123], ['function BU(', 397], ['function VU(', 52], ['function YU(', 100],
  ], 'e3baa3770fce02cd198de7b273c7ac0f6089709ef430cc493cdd51f8c30dbe8ab0a19a9f95d6867eda34401eb66e136a', error);
  let projected = source.replace(on,
    'function HU(e,t){let r=zU.call(this,e).get(t),n=BU.call(this,e,t),i=VU.call(this,e,t,n);return r||k.on(e,n),i}');
  for (const reorder of [last, first]) {
    projected = projected.replace(reorder, reorder.replace(';return k.', ',i=VU.call(this,e,t,n);return k.')
      .replace('(e,n),VU.call(this,e,n)', '(e,worldRuntimeHelperOnceWrappers.get(n)??n),i'));
  }
  // Preserve the actual outer callback so explicit cancellation retires it too.
  projected = projected.replace(once,
    'function KU(e,t){if(zU.call(this,e).has(t))return VU.call(this,e,t,zU.call(this,e).get(t));let n=BU.call(this,e,t,{once:!0}),i=VU.call(this,e,t,n),r=function(){k.removeListener(e,r);n.apply(this,arguments)};worldRuntimeHelperOnceWrappers.set(n,r);return k.on(e,r),i}');
  projected = projected.replace(map, 'var worldRuntimeHelperOnceWrappers=new WeakMap;' + map)
    .replace(wrapper, wrapper.replace('!zU.call(this,e)?.has(t)', 'zU.call(this,e).get(t)!==r')
      .replace('n.once&&YU.call(this,e,t)', 'n.once&&zU.call(this,e).get(t)===r&&YU.call(this,e,t)'))
    .replace(handle, 'function VU(e,t,n){return{stop:()=>{zU.call(this,e).get(t)===n&&YU.call(this,e,t)}}}')
    .replace(remove, remove.replace('k.removeListener(e,r)',
      'k.removeListener(e,worldRuntimeHelperOnceWrappers.get(r)??r),worldRuntimeHelperOnceWrappers.delete(r)'));
  return projected + '\n' + marker + '\n';
}
