import { checkHandoffEcho } from './scene-reply.mjs';
import { requireLwn } from './work.mjs';

const nameLine = /^<name>[\p{ID_Start}_][\p{ID_Continue}]*<\/name>$/u;
const valueLine = /^<parameter name="[\p{ID_Start}_][\p{ID_Continue}]*">[^<>]+<\/parameter>$/u;
const controlLine = /^<\/?toolcall(?=[\s/>]|$)(?:[^<>]*>?|[^<>]*>.*<\/toolcall>)$/iu;
const actionLine = /^<\/?([^\s/<>]+)(?:\s+[^<>]*)?\/?>(?:.*<\/\1>)?$/iu;
const controlName = /^(?:deliver|silence|沉默|step_out|aside|yield_to_scene|offer_return|come_back|speak|meet|reunite|reveal)$/iu;

// Between frames only whitespace is structural. A sentence comparing two tags is still prose.
function onlyFrames(line) {
  const frames = /<\/?([^\s/<>]+)[^<>]*(?:>|$)\s*/uy;
  while (frames.lastIndex < line.length) {
    const name = frames.exec(line)?.[1];
    if (!controlName.test(name) && !/^(?:observe|handoff|toolcall)$/iu.test(name)) return false;
  }
  return true;
}

function controlAction(line, nativeFormat) {
  const name = actionLine.exec(line)?.[1];
  return controlName.test(name) || (nativeFormat && (/^observe$/iu.test(name) || onlyFrames(line)));
}

// Recognize only the envelope. No attribute is captured or used to construct a selection.
const imitation = /^<([a-zA-Z_][\w.-]*)(?:[ \t]+[a-zA-Z_][\w.:-]*[ \t]*=[ \t]*(?:"[^"<>]*"|'[^'<>]*'))*[ \t]*\/>$/u;
function imitatesTool(result, tools, emptyOnly) {
  const { text, finishReason, toolCalls = [] } = result ?? {};
  if (finishReason !== 'stop' || !Array.isArray(toolCalls) || toolCalls.length || result.tool_calls
    || typeof text !== 'string' || !text.isWellFormed()) return false;
  const line = text.trim();
  if (/[\r\n\u2028\u2029]/u.test(line)) return false;
  const name = imitation.exec(line)?.[1];
  if (!name || (emptyOnly && line.includes('='))) return false;
  return tools.some(tool => tool.name === name && (!emptyOnly || !Object.keys(tool.parameters.properties).length));
}

export function needsPlayerFormat(result, tools) {
  return imitatesTool(result, tools, false);
}

export function needsActorFormat(result, tools) {
  return imitatesTool(result, tools, true);
}

export const actorFormatInstruction = '格式纠正：请根据眼前的情形重新决定。言行直接写成正文；若选择工具，请用原生调用，不写标签。';

// This is a single quoted slice, not a tool parser. In particular no escape is decoded.
const draftFrame = /^<speak\s+performance\s*=\s*(?:"([^"<>]+)"|'([^'<>]+)')\s*(?:\/\s*>|(?:>\s*)?<\/speak\s*>)$/u;
export function speakDraft(result) {
  const { text, finishReason, toolCalls = [] } = result ?? {};
  if (finishReason !== 'stop' || !Array.isArray(toolCalls) || toolCalls.length || result.tool_calls
    || typeof text !== 'string') return;
  const match = draftFrame.exec(text.trim());
  if (!match) return;
  const story = match[1] ?? match[2];
  requireLwn(story.trim() && story.isWellFormed(), 'LWN_DELIVERY');
  return story;
}

// Boundary lines grant neither an action nor an audience. A complete stop can
// end an open draft; only a real closing line owns the preceding line break.
export function dialogueDraft(result, openDraft = false) {
  const { text, finishReason, toolCalls = [] } = result ?? {};
  if (finishReason !== 'stop' || !Array.isArray(toolCalls) || toolCalls.length || result.tool_calls
    || typeof text !== 'string') return;
  const frame = text.trimStart();
  const header = /^<speak>(?:\r\n|[\r\n\u2028\u2029])/u.exec(frame);
  if (!header) return;
  const draft = frame.slice(header[0].length);
  const closing = /(?:\r\n|[\r\n\u2028\u2029])<\/speak>\s*$/u.exec(draft);
  if (!closing && !openDraft) return;
  const body = draft.slice(0, closing?.index);
  requireLwn(body.trim() && body.isWellFormed() && !/[<>{}\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(body)
    && !/^\s*(?:\x60{3}|~{3})/mu.test(body), 'LWN_DELIVERY');
  return body;
}

const preamble = /^<\s*tool\s+calls\s*>$/iu;
const machineLine = /^<\s*\/?\s*(?:tool(?:\s+calls\s*(?:>\s*(?:$|<)|$)|$)|(?:speak|aside|step_out)(?:\s+[^\s/>]|$))/iu;

// Split only to recognize complete lines. The delivered text is always one original slice.
function narrative(text, nativeFormat, handoff, actorProse) {
  if (typeof text !== 'string' || !text) return text;
  requireLwn(text.isWellFormed(), 'LWN_DELIVERY');
  if (!text.includes('<')) return text;
  const lines = Array.from(text.matchAll(/([^\r\n\u2028\u2029]*)(?:\r\n|[\r\n\u2028\u2029]|$)/gu),
    m => ({ line: m[1].trim(), start: m.index, end: m.index + m[1].length }));
  let i = 0;
  while (lines[i]?.line === '') i++;
  let start = 0;
  while (lines[i]?.line === '<toolcall>') {
    requireLwn(nameLine.test(lines[i + 1]?.line), 'LWN_DELIVERY');
    i += 2;
    while (valueLine.test(lines[i]?.line)) i++;
    requireLwn(lines[i]?.line === '</toolcall>', 'LWN_DELIVERY');
    do { i++; } while (lines[i]?.line === '');
    requireLwn(lines[i], 'LWN_DELIVERY');
    start = lines[i].start;
  }
  const story = text.slice(start);
  requireLwn(!/^<deliver(?:\s+[^<>]*)?>[\s\S]*<\/deliver>$/iu.test(story.trim()), 'LWN_DELIVERY');
  let fence, end = start;
  for (; i < lines.length; i++) {
    const { line } = lines[i];
    if (!line) continue;
    const marker = /^(~{3,}|\x60{3,})/u.exec(line)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line) fence = undefined;
    } else if (marker) fence = marker;
    else if (line.startsWith('<')) {
      if (actorProse) requireLwn(!machineLine.test(line), 'LWN_DELIVERY');
      if (/^<\/?handoff(?=[\s/>]|$)/iu.test(line)
        && (handoff || (nativeFormat ? onlyFrames(line) : !line.includes('>') || line.endsWith('>')))) {
        requireLwn(!lines.slice(i + 1).some(row => row.line), 'LWN_SCENE_FORMAT');
        checkHandoffEcho(line, handoff);
        return text.slice(start, end);
      }
      requireLwn(!controlLine.test(line) && !/^<toolcall>\s*<name[>\s]/iu.test(line)
        && !controlAction(line, nativeFormat), 'LWN_DELIVERY');
    }
    end = lines[i].end;
  }
  return story;
}

function readCall(call, nativeFormat, actorProse) {
  const args = call?.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return call;
  const copy = { ...args };
  for (const key of ['performance', 'afterExit', 'experience', 'aside']) {
    if (Object.hasOwn(copy, key)) copy[key] = narrative(copy[key], nativeFormat, undefined, actorProse);
  }
  return { ...call, arguments: copy };
}

// Only a completed, action-free optional turn may fail locally as prose.
// Metering, transport, authorization and actual decisions are outside this read.
export function optionalPerformance(result, packet) {
  const { text, finishReason, toolCalls = [] } = result ?? {};
  if (finishReason !== 'stop' || typeof text !== 'string' || !Array.isArray(toolCalls)
    || toolCalls.length || result.tool_calls) return readPerformance(result, packet, true, true);
  try {
    const reply = readPerformance(result, packet, true, true);
    return reply.text.trim() ? reply : undefined;
  } catch (error) {
    if (error.code !== 'LWN_DELIVERY' && error.code !== 'LWN_SCENE_FORMAT') throw error;
  }
}

// Run after transport metering, never on the classification response or the input being quoted.
export function readPerformance(result, packet, nativeFormat, actorProse = false) {
  const { text, toolCalls = [], finishReason } = result ?? {};
  requireLwn(typeof text === 'string' && Array.isArray(toolCalls) && !result.tool_calls
    && finishReason === (toolCalls.length ? 'tool_calls' : 'stop'), 'LWN_INCOMPLETE');
  const recall = packet.role === 'actor' && packet.tools.find(t => t.name === 'recall');
  if (recall) requireLwn(!imitatesTool(result, [recall], false), 'LWN_DELIVERY');
  const handoff = packet.role === 'scene' && toolCalls.find(c => c?.name === 'handoff');
  const [call] = toolCalls;
  const headerOnly = actorProse && packet.role === 'actor' && toolCalls.length === 1
    && ['speak', 'aside', 'step_out'].includes(call?.name) && packet.tools.some(t => t.name === call.name)
    && typeof call.arguments?.performance === 'string' && call.arguments.performance.trim() && preamble.test(text.trim());
  const story = headerOnly ? '' : narrative(text, nativeFormat, handoff?.arguments, actorProse);
  if (!headerOnly && text && !story) requireLwn(handoff && !toolCalls.some(c => c?.name === 'meet'
    && Object.hasOwn(c.arguments ?? {}, 'performance')), 'LWN_SCENE_FORMAT');
  if (story.trim() && packet.role === 'actor' && packet.callContext?.phase !== 'return-opportunity'
    && packet.tools.some(t => t.name === 'silence') && toolCalls.length === 1 && call?.name === 'silence') {
    const args = call.arguments;
    requireLwn(args && typeof args === 'object' && !Array.isArray(args) && !Object.keys(args).length, 'LWN_TOOL');
    return { text: story, finishReason: 'stop', toolCalls: [] };
  }
  return { ...result, text: story, toolCalls: toolCalls.map(call => readCall(call, nativeFormat, actorProse)) };
}
