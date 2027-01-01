// The same Helper owner supplies native write settlement; no transport or lifecycle of its own.
let writes = null, pause = null, flush = null;
export function registerStHelperMessageWrites(settle, pauseWrites) {
  if (typeof settle !== 'function' || typeof pauseWrites !== 'function' || writes) throw new TypeError('Original Helper message write settler and pause gate must register once');
  writes = settle; pause = pauseWrites;
}
export function pauseStHelperMessageWrites() { return pause ? pause() : () => {}; }
export function registerStHelperWorldbookFlush(flushWorldbooks) {
  if (typeof flushWorldbooks !== 'function' || flush) throw new TypeError('Original native worldbook flush must register once');
  flush = flushWorldbooks;
}
export async function settleStHelperMessageWrites() { if (writes) await writes(); }
export async function flushStHelperWorldbooks() {
  if (!writes) return;
  if (!flush) throw Object.assign(new Error('Original native worldbook flush is not registered'), { code: 'ST_HELPER_WORLD_FLUSH_REQUIRED' });
  await flush();
}
