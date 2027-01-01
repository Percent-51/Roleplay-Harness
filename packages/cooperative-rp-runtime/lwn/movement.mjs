import { assertCurrent } from './commit.mjs';
import { explicitPerformance } from './audience.mjs';
import { performanceGap } from './contact.mjs';
import { createContinuity, fitsContent } from './continuity.mjs';
import { responseScope } from './experience.mjs';
import { departureView, outsideExperience, outsideInstruction, validExperience } from './outside.mjs';
import { projectPresence } from './presence.mjs';
import { readPerformance } from './performance.mjs';
import { formatCorrection } from './scene-reply.mjs';
import { lwnMode, requireLwn } from './work.mjs';

export const pairInstruction = '写本人完整的公开表演，或接着正文写完；不要重复同一动作。';

function movementTool(name, description, paired = false) {
  return { name, description, parameters: { type: 'object', additionalProperties: false, required: [],
    properties: { performance: { type: 'string', minLength: 1,
      description: paired ? pairInstruction : '仅在正文留空时填入本人这次完整的公开表演；正文已写则不填。' } } } };
}

// Only authorized public tools reach this path, never a private reply or a scene gap.
export function pairedPerformance(name, text, args, journey = false, proseBoundary = false) {
  const { performance, destination, afterExit, experience } = args;
  for (const part of [text, performance]) {
    requireLwn(validExperience(part), 'LWN_MOVEMENT');
    if (proseBoundary) continue;
    formatCorrection('actor', { text: part, name }, []);
    requireLwn(!part.split(/[\r\n\u2028\u2029]/u).some(line =>
      /^<(?:step_out|come_back|offer_return|silence|aside|yield_to_scene|handoff|meet|reunite|reveal)(?:\s[^<>]*)?\/>$/u.test(line.trim())),
    'LWN_MOVEMENT');
  }
  if (!journey && destination !== undefined) requireLwn(typeof destination === 'string'
    && (text.includes(destination) || performance.includes(destination)), 'LWN_MOVEMENT');
  const joined = text.trim() === performance.trim() ? text : text + performanceGap(text, performance) + performance;
  const note = afterExit ?? experience;
  if (note !== undefined) requireLwn(validExperience(note)
    && ![text, performance, joined].some(part => part.trim() === note.trim()), 'LWN_MOVEMENT');
  return joined;
}

function readDecision(result, name, { contact, movementPair, proseBoundary, shared }) {
  const journey = contact?.journey;
  const { text, finishReason, toolCalls = [] } = result ?? {};
  requireLwn(typeof text === 'string' && Array.isArray(toolCalls) && !result.tool_calls
    && finishReason === (toolCalls.length ? 'tool_calls' : 'stop'), 'LWN_INCOMPLETE');
  if (!toolCalls.length) {
    requireLwn(name === 'step_out' && text.trim(), 'LWN_MOVEMENT');
    return null;
  }
  const call = toolCalls[0];
  const args = call?.arguments;
  requireLwn(toolCalls.length === 1 && args && typeof args === 'object' && !Array.isArray(args), 'LWN_TOOL');
  if (Object.hasOwn(args, 'experience')) requireLwn(name === 'come_back' && validExperience(args.experience), 'LWN_TOOL');
  if (call.name === 'silence') {
    requireLwn(!text && Object.keys(args).every(key => key === 'experience'), 'LWN_TOOL');
    return null;
  }
  requireLwn(call.name === name && Object.keys(args).every(key => key === 'performance' || key === 'experience'
    || (contact && (key === 'destination' || key === 'afterExit')) || (journey && key === 'contact')
    || (shared && key === 'aside')), 'LWN_TOOL');
  if (movementPair && text && Object.hasOwn(args, 'performance')) return pairedPerformance(name, text, args, journey, proseBoundary);
  requireLwn(Object.hasOwn(args, 'performance') === (text === ''), 'LWN_TOOL');
  const performance = text || args.performance;
  requireLwn(typeof performance === 'string' && performance.trim() && performance.isWellFormed(), 'LWN_MOVEMENT');
  if (proseBoundary) return performance;
  formatCorrection('actor', { text: performance, name }, []);
  requireLwn(!performance.split(/[\r\n\u2028\u2029]/u).some(line => /^<(?:step_out|come_back|silence)(?:\s[^<>]*)?\/>$/u.test(line.trim())),
    'LWN_MOVEMENT');
  return performance;
}

function append(ctx, base, transition, performance, receivers) {
  const { text, actorId } = ctx;
  const source = { origin: 'story', start: text.length, end: text.length + performance.length,
    author: actorId, kind: 'performance', public: true, receivers, transition };
  const candidate = { ...ctx, text: text + performance, sources: [...base.sources, source] };
  return { text: candidate.text, transition, ...projectPresence(candidate) };
}

function exitScope(ctx, base) {
  const { work, actorId, audience } = ctx;
  const { nextState: { present }, sources } = base;
  if (!work.nameOf(actorId) || !present.includes(actorId) || !Array.isArray(audience)
    || !present.every(id => audience.includes(id)) || new Set(audience).size !== audience.length
    || sources.some(s => s.author === actorId && s.transition)
    || !sources.some(s => s.receivers.includes(actorId))) return null;
  // The proposed audience is not evidence that a guest joined this exchange.
  const receivers = [];
  for (const id of audience) {
    if (work.nameOf(id)) {
      if (!present.includes(id)) continue;
    } else if (!sources.some(s => s.public && s.receivers.includes(id) && s.receivers.includes(actorId))) {
      return null;
    }
    receivers.push(id);
  }
  const scope = responseScope(sources, actorId, receivers);
  return scope.public ? scope : null;
}

export function stepOutTool(ctx) {
  if (ctx.contact) {
    const scope = ctx.replyScope ?? responseScope(ctx.sources, ctx.actorId, ctx.audience);
    if (!ctx.audience.includes(ctx.actorId) || !scope.public) return null;
    const tool = movementTool('step_out', '本人实际离开时只写在原处可见的整段表演。不代玩家同行。', lwnMode(ctx.work.experiment).movementPair);
    tool.parameters.properties.destination = { type: 'string', description: '去向可见时照录本人表演里的新地点短名；未知省略。' };
    tool.parameters.properties.afterExit = { type: 'string', minLength: 1, description: '可选。只写离开后本人随即经历的片段，仅本人记得，不写进公开表演。' };
    if (ctx.contact.journey) {
      tool.parameters.properties.destination.description = '可省略。口头去向短名，不代表已经到达。';
      tool.parameters.properties.contact = { type: 'string', enum: ['leading'],
        description: '仅本人已公开走在前面，玩家仍可紧跟时填 leading，不与 afterExit 并用。只提去向、失去视线或不确定就省略。' };
    }
    return tool;
  }
  if (!exitScope(ctx, projectPresence(ctx))) return null;
  return movementTool('step_out', '本人实际离开时，用这次调用完成离场。可直接把整段表演写在 performance 里，正文已写则传空参数。打算走或走到门边仍在场时不用。');
}

export function applyStepOut(ctx, result) {
  const mode = lwnMode(ctx.work.experiment);
  const performance = readDecision(result, 'step_out', { contact: ctx.contact, movementPair: ctx.contact && mode.movementPair,
    proseBoundary: mode.proseBoundary, shared: ctx.sharing });
  if (performance === null) return null;
  ctx.signal?.throwIfAborted();
  assertCurrent(ctx.store, ctx.branch);
  if (ctx.sharing) {
    const args = result.toolCalls[0].arguments;
    requireLwn(!args.aside || result.text.trim() !== args.aside.trim(), 'LWN_DELIVERY');
    return { ...explicitPerformance(ctx, performance, args, true), nextState: ctx.contact.nextState };
  }
  if (ctx.contact) return ctx.contact.leave(ctx, performance, result.toolCalls[0].arguments);
  const base = projectPresence(ctx);
  const scope = exitScope(ctx, base);
  requireLwn(scope, 'LWN_MOVEMENT');
  return append(ctx, base, 'leave', performance, scope.receivers);
}

const experience = { type: 'string', minLength: 1,
  description: '可选私记，只写本人外出经历、挂念或误会，更新时保留仍有影响的前情。未填沿用上次，不作公开表演。' };

// Fit the normal packet first. Optional material never displaces a signed row or the private note.
function supplementReturn(ctx, packet, content, context) {
  const { work, actorId } = ctx;
  const { current, material, outsideExperience: previous } = context;
  const queries = [current.filter(p => p.kind === 'afterExit'), previous ? [{ excerpt: previous }] : [],
    current.filter(p => p.kind !== 'afterExit')];
  const recalled = new Set();
  for (const query of queries) {
    if (!query.length) continue;
    for (const { excerpt } of work.retrieve(actorId, query)) {
      if (!material.some(row => row.includes(excerpt))) recalled.add(excerpt);
      if (recalled.size === 4) break;
    }
    if (recalled.size === 4) break;
  }
  if (!recalled.size) return content;
  const candidate = JSON.stringify({ ...JSON.parse(content), recalledMaterial: [...recalled] });
  return fitsContent(packet, candidate, ctx) ? candidate : content;
}

export async function offerReturn(ctx) {
  const { store, work, branch, actorId, backend, signal, maxTokens } = ctx;
  signal.throwIfAborted();
  assertCurrent(store, branch);
  const active = store.getActiveBranchId();
  const base = ctx.contact ? { nextState: ctx.contact.nextState, sources: ctx.sources } : projectPresence(ctx);
  requireLwn(!base.nextState.present.includes(actorId), 'LWN_DEPARTURE');
  const { current, cutoff } = departureView(ctx);
  const continuity = createContinuity(store, work, { contextWindow: ctx.contextWindow, maxTokens, countTokens: ctx.countTokens });
  continuity.begin(cutoff);
  const context = { ...work.project(actorId), self: { id: actorId, name: work.nameOf(actorId) }, history: [], current };
  const previous = outsideExperience(ctx);
  if (previous) Object.assign(context, { recalledHistory: undefined, outsideExperience: previous });
  const { outsideAgency, movementPair, proseBoundary, nativeFormat, actorProse } = lwnMode(work.experiment);
  const packet = { role: 'actor', actorId, signal, maxTokens, callContext: { scene: 'lwn', phase: 'return-opportunity' },
    system: '只按本人原设和经历决定是否回到离开的地方。current 是离开时的亲历，不是现在的消息。示例不是亲历。没有必要回来就调用 silence；决定返场则调用 come_back，按作品笔法只写本人已经回来的公开表演，不代演旁人。',
    tools: [movementTool('come_back', '本人决定并实际回到原处。', movementPair),
      { name: 'silence', description: '不返场，不输出正文。',
        parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] } }] };
  packet.system += outsideInstruction;
  if (outsideAgency) packet.system += '离开后你也在过自己的生活。可顺着原设和自己的计划，在 experience 里记下小事或误会，也可以平常无事。不强造奇遇，不替别人或未定事实下结论。';
  for (const tool of packet.tools) tool.parameters.properties.experience = { ...experience };
  const supplement = outsideAgency && context.partialSource && (base => supplementReturn(ctx, packet, base, context));
  const content = continuity.fit(packet, context, actorId, [], new Set([cutoff.state.turn]), undefined, supplement);
  requireLwn(content !== null, 'LWN_BUDGET');
  packet.messages = [{ role: 'user', content }];
  function verifyReturn() {
    continuity.verifyRecall();
    if (ctx.contact && previous) requireLwn(outsideExperience(ctx) === previous, 'LWN_STALE_SOURCE');
  }
  // b10 verifies the main request in full; register this local verifier only after its own checks.
  if (!proseBoundary) ctx.trackReturn?.(verifyReturn);
  function verify() {
    signal.throwIfAborted();
    requireLwn(store.getActiveBranchId() === active, 'LWN_CHANGED');
    assertCurrent(store, branch);
    ctx.verifyMain?.();
    if (ctx.contact && previous) requireLwn(outsideExperience(ctx) === previous, 'LWN_STALE_SOURCE');
    continuity.finish();
  }
  verify();
  const reply = await backend.call(packet);
  verify();
  if (proseBoundary) ctx.trackReturn?.(verifyReturn);
  const result = proseBoundary ? readPerformance(reply, packet, nativeFormat, actorProse) : reply;
  departureView(ctx);
  if (previous) requireLwn(outsideExperience(ctx) === previous, 'LWN_STALE_SOURCE');
  const performance = readDecision(result, 'come_back', { movementPair, proseBoundary });
  const candidate = ctx.contact ? ctx.contact.resolveReturn(ctx, performance)
    : performance === null ? { text: ctx.text, transition: null, ...base }
    : append(ctx, base, 'return', performance, [...base.nextState.present, actorId]);
  const note = result.toolCalls[0].arguments.experience;
  if (note !== undefined) candidate.outside = { actorId, departure: branch.state.actors[actorId].lwnDeparture, experience: note };
  return candidate;
}
