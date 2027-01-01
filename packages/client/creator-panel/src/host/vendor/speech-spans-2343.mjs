const PANEL_OPEN = '[PANEL_DATA]';
const PANEL_CLOSE = '[/PANEL_DATA]';
const THOUGHT_OPEN = '\u300e';
const THOUGHT_CLOSE = '\u300f';
const SPEECH_OPEN = '\u300c';
const SPEECH_CLOSE = '\u300d';

/**
 * Returns quote-delimited external speech spans that are wholly outside
 * 『…』 thought nesting. Internal 「…」 inside a thought is not external speech.
 * This is a bounded lexical selector, not a semantic classifier.
 */
export function selectPublicSpeechSpans(text, { format = 'legacy-panel-data@1' } = {}) {
  if (!['legacy-panel-data@1', 'separate-native-state@1'].includes(format)) throw new Error('speech format invalid');
  if (typeof text !== 'string' || text.length === 0) throw new Error('text required');
  const panel = text.indexOf(PANEL_OPEN);
  const panelClose = text.indexOf(PANEL_CLOSE, panel + PANEL_OPEN.length);
  if (format === 'legacy-panel-data@1' && (panel < 1 || panelClose < 0)) throw new Error('PANEL block missing');
  if (format === 'separate-native-state@1' && (panel >= 0 || text.includes(PANEL_CLOSE))) throw new Error('PANEL block forbidden for separate native state');
  const publicArea = format === 'legacy-panel-data@1' ? text.slice(0, panel) : text;
  const spans = [];
  let thoughtDepth = 0;
  let speechStart = -1;
  for (let index = 0; index < publicArea.length; index += 1) {
    const char = publicArea[index];
    if (char === THOUGHT_OPEN) {
      if (speechStart !== -1) throw new Error('thought inside speech');
      thoughtDepth += 1;
      continue;
    }
    if (char === THOUGHT_CLOSE) {
      if (speechStart !== -1) throw new Error('thought inside speech');
      if (thoughtDepth === 0) throw new Error('unbalanced thought close');
      thoughtDepth -= 1;
      continue;
    }
    if (char === SPEECH_OPEN) {
      if (thoughtDepth > 0) continue; // any 「 inside 『…』 is internal and never selected
      if (speechStart !== -1) throw new Error('nested speech');
      speechStart = index;
      continue;
    }
    if (char === SPEECH_CLOSE) {
      if (thoughtDepth > 0) continue; // close of internal quote, not external
      if (speechStart === -1) throw new Error('unbalanced speech close');
      if (!publicArea.slice(speechStart + 1, index).trim()) throw new Error('empty speech span');
      spans.push({ start: speechStart, end: index + 1 });
      speechStart = -1;
    }
  }
  if (thoughtDepth !== 0) throw new Error('unbalanced thought open');
  if (speechStart !== -1) throw new Error('unbalanced speech open');
  if (spans.length === 0) throw new Error('no explicit external speech span');
  for (let index = 1; index < spans.length; index += 1) {
    if (spans[index].start < spans[index - 1].end) throw new Error('overlap');
  }
  return spans;
}
