import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';

// Auditable additions around the original port, not a new HTTP implementation.
// Every replacement is unique and reversible; original r1 stays byte-for-byte.
const seams = [
  ['function createPackTransport({fetch: request = fetch, interval = 2000} = {}) {',
    'function createPackTransport({fetch: request = fetch, interval = 2000, observe} = {}) {\n' +
    "            if (typeof observe !== 'function') throw new TypeError('DSHT_GAL_PACK_OBSERVER');\n" +
    '            let feedEnabled = true, feedStarted = false, feedVersion = 0;'],
  ['async function send(path, options = {}, binary = false, timeoutMs = 30000) {',
    "const send = (...args) => observe('send', args, () => nativeSend(...args));\n" +
    '            async function nativeSend(path, options = {}, binary = false, timeoutMs = 30000) {'],
  ['function sendWithProgress(path, body, onProgress, timeoutMs) {',
    "const sendWithProgress = (...args) => observe('upload', args, () => nativeSendWithProgress(...args));\n" +
    '            function nativeSendWithProgress(path, body, onProgress, timeoutMs) {'],
  ['async function connect() {',
    "const connect = () => feedEnabled ? observe('connect', [], () => nativeConnect()) : Promise.resolve();\n" +
    '            async function nativeConnect() {'],
  ['if (!active) return;\n\t\t            if (caps.apiVersion',
    'if (!active || !feedEnabled) return;\n\t\t            if (caps.apiVersion'],
  ['if (active) timer = setTimeout(connect, Math.max(interval,5000));',
    'if (active && feedEnabled) timer = setTimeout(connect, Math.max(interval,5000));'],
  ['if (!active) return;\n\t\t            if (ready)',
    'if (!active || !feedEnabled) return;\n\t\t            if (ready)'],
  ['events = new EventSource(root', 'const feedEpoch = ++feedVersion; events = new EventSource(root'],
  ['events.onmessage = event => { if (active) acceptFeed(JSON.parse(event.data)); };',
    'events.onmessage = event => { if (active && feedEnabled && feedEpoch === feedVersion) acceptFeed(JSON.parse(event.data)); };'],
  ['events.onerror = () => { events?.close();',
    'events.onerror = () => { if (!active || !feedEnabled || feedEpoch !== feedVersion) return; events?.close();'],
  ['start() { void connect(); },',
    'start() { feedStarted = true; if (feedEnabled) void connect(); },\n' +
    '                pauseFeed() { feedEnabled = false; ++feedVersion; clearTimeout(timer); events?.close(); events = undefined; },\n' +
    '                resumeFeed() { if (!active || feedEnabled) return; feedEnabled = true; if (feedStarted) void connect(); },'],
];
function replaceOnce(text, before, after) {
  if (text.split(before).length !== 2) throw new Error(`DSHT_GAL_PACK_LIFETIME_SEAM:${before}`);
  return text.replace(before, after);
}
export function restoreOriginalGalPackTransport(source) {
  for (const [before, after] of [...seams].reverse()) source = replaceOnce(source, after, before);
  return source;
}
export async function extractNativeGalPackLifetime(input) {
  const original = await extractNativeGalRuntime({ ...input, roots: ['createPackTransport'] });
  let source = original.source;
  for (const [before, after] of seams) source = replaceOnce(source, before, after);
  if (restoreOriginalGalPackTransport(source) !== original.source) throw new Error('DSHT_GAL_PACK_LIFETIME_READBACK');
  return { ...original, source, lifetimeSeams: seams.map(([before]) => before) };
}
