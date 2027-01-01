import { createHash } from 'node:crypto';
import { authorAppImageProtocol } from '../compatibility/st-compat/bridge/author-app-image.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

const protocol = authorAppImageProtocol();
const local = /^rph-image:[0-9a-f]{64}$/;

// The attachment and the application's own state are saved independently.
// Use the same content address on both sides, even if the application saves
// the URL first. Reload and transport retry flags never identify a new picture.
function referenceFor({ retry, noCache, readOnly, ...picture }) {
  return 'rph-image:' + createHash('sha256').update(JSON.stringify(picture)).digest('hex');
}

export function applicationImageSource(cardRevision, { messageId, panelIndex, sourceEntryId, appId }) {
  return [cardRevision, messageId, panelIndex, sourceEntryId, appId ?? null];
}

export function applicationImageRequest(input, validText) {
  fields(input, ['frameId', 'image', 'readOnly', 'inlineReplyId']);
  const invalid = () => hostError('ST_PANEL_GENERATE_INPUT', '无法读取本次应用配图请求');
  if (typeof input.frameId !== 'string' || !input.frameId || typeof input.image !== 'string' ||
      typeof input.readOnly !== 'boolean' || input.inlineReplyId !== undefined &&
      (input.readOnly || typeof input.inlineReplyId !== 'string' || !input.inlineReplyId)) throw invalid();
  if (local.test(input.image)) return { reference: input.image };
  let intent;
  try { intent = protocol.parse(input.image); } catch { throw invalid(); }
  if (!intent || Object.values(intent).some(value => typeof value === 'string' && value && !validText(value))) throw invalid();
  return { reference: referenceFor(intent), ...(!input.readOnly && !intent.readOnly && intent.retry === undefined && { intent }) };
}

export function inlineIllustration(intent, text) {
  if (!text || !intent || intent.noCache !== false || intent.retry !== undefined || intent.seed !== undefined) return false;
  return intent.prompt === text || (intent.prompt.startsWith(text + ', ') && intent.prompt.slice(text.length + 2).trim() !== '');
}

// Only replace complete image values in a signed application's local storage.
// Author text, ordinary URLs and unrecognized settings still use the normal
// archive rules; a string containing a pasted link is not a picture slot.
export function localApplicationImages(value) {
  if (typeof value !== 'string' || !value.includes('https://')) return value;
  function replace(url) {
    let intent;
    try { intent = protocol.parse(url); } catch { return url; }
    return intent ? referenceFor(intent) : url;
  }
  if (value.startsWith('https://')) return replace(value);
  if (!/^\s*[[{]/.test(value)) return value;
  return value.replace(/([[:,]\s*)"(https:\/\/[^"\\\s]+)"(?=\s*[,\]}])/g,
    (_, before, url) => before + '"' + replace(url) + '"');
}
