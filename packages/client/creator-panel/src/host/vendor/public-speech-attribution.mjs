import { selectPublicSpeechSpans } from './speech-spans-2343.mjs';

export const PUBLIC_SPEECH_ATTRIBUTION = 'public-name-prefix@1';
const fail = code => { throw Object.assign(new Error(code), { code }); };

/** Only already-public identifiers/names belong here; never pass private personas. */
export function validatePublicSpeakers(value) {
  if (!Array.isArray(value) || value.length === 0) fail('PUBLIC_SPEAKERS_INVALID');
  const ids = new Set(); const names = new Set();
  for (const row of value) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).length !== 2 || !Object.hasOwn(row, 'id') || !Object.hasOwn(row, 'name')
      || typeof row.id !== 'string' || row.id.trim() !== row.id || !row.id
      || typeof row.name !== 'string' || row.name.trim() !== row.name || !row.name
      || /[\r\n：:「」『』]/u.test(row.name)) fail('PUBLIC_SPEAKERS_INVALID');
    if (ids.has(row.id) || names.has(row.name)) fail('PUBLIC_SPEAKERS_AMBIGUOUS');
    ids.add(row.id); names.add(row.name);
  }
  return value;
}

/** Exact paragraph-prefix syntax, no pronoun resolution, no actor inference. */
export function selectAttributedPublicSpeechSpans(text, { format = 'separate-native-state@1', publicSpeakers } = {}) {
  validatePublicSpeakers(publicSpeakers);
  const spans = selectPublicSpeechSpans(text, { format });
  return spans.map(span => {
    const lineStart = text.lastIndexOf('\n', span.start - 1) + 1;
    const prefix = text.slice(lineStart, span.start);
    const matched = publicSpeakers.find(row => prefix === row.name + '：');
    if (!matched) fail('PUBLIC_SPEECH_ATTRIBUTION_INVALID');
    return { start: lineStart, end: span.end };
  });
}
