import { createTeamStore } from '../team-engine/store.mjs';
import { createLwnEngine } from './engine.mjs';
import { modelInput, validateWindow } from './continuity.mjs';
import { entryError } from './entry.mjs';
import { compileLwnWork, lwnMode, requireLwn } from './work.mjs';

function normalize(response, maxCalls, proposals) {
  const { text, finishReason, tool_calls: calls = [] } = response ?? {};
  requireLwn(typeof text === 'string' && Array.isArray(calls) && !response.toolCalls
    && (finishReason === 'stop' ? !calls.length : finishReason === 'tool_calls'
      && calls.length > 0 && (calls.length <= maxCalls || proposals && calls.every(c => proposals.has(c?.function?.name)))),
  'LWN_INCOMPLETE');
  const toolCalls = calls.map(call => {
    const fn = call?.function;
    requireLwn(call?.type === 'function' && typeof fn?.name === 'string'
      && typeof fn.arguments === 'string', 'LWN_TOOL');
    let args;
    try { args = JSON.parse(fn.arguments); }
    catch { throw Object.assign(new Error('LWN_TOOL'), { code: 'LWN_TOOL' }); }
    requireLwn(args && typeof args === 'object' && !Array.isArray(args), 'LWN_TOOL');
    return { name: fn.name, arguments: args };
  });
  return { text, finishReason, toolCalls };
}

export function trialBackend(runModel, onUsage, mode) {
  return { async call({ role, actorId, system, messages, tools, maxTokens, signal, callContext, onModelProgress, proposalsOnly }) {
    const privateOpportunity = callContext?.privateOpportunity === true;
    const batch = mode.batch && role === 'player' && tools.some(t => t.name === 'reveal');
    const phase = privateOpportunity ? 'private-opportunity' : callContext?.phase ?? role;
    const packet = {
      role, ...(actorId && { actorId }),
      ...modelInput({ system, messages, tools }), maxTokens, signal,
      ...(onModelProgress && { onModelProgress }),
      callContext: { scene: 'lwn', role, phase,
        ...(actorId && { actorId }), ...(privateOpportunity && { privateOpportunity }) },
    };
    signal.throwIfAborted();
    const response = await runModel(packet);
    let outcome = 'incomplete';
    try {
      signal.throwIfAborted();
      let result;
      try {
        // A complete foreground proposal is not a sequence of commands. The
        // scene owner checks its meaning before it grants any effect.
        const proposals = mode.preview && role === 'player' && proposalsOnly
          && new Set(tools.map(t => t.name));
        result = normalize(response, batch ? 64 : mode.composition && role === 'scene' ? 2 : 1, proposals);
      } catch (error) {
        // Only a complete envelope rejected by our own parser can be set aside.
        // Transport, metering, cancellation and truncation are never optional.
        if (mode.preview && error.code === 'LWN_TOOL' && response?.finishReason === 'tool_calls'
          && response.tool_calls?.length === 1 && tools.some(t => t.name === response.tool_calls[0]?.function?.name)) {
          return { malformedCall: true };
        }
        throw error;
      }
      outcome = result.finishReason;
      return result;
    } catch (error) {
      if (batch && !signal.aborted) throw entryError(error, response?.tool_calls, 'player.transport', tools);
      throw error;
    } finally {
      if (onUsage && response?.receipt?.usageRecorded !== true && response?.usageRecorded !== true) {
        await onUsage({ role, privateOpportunity, ...(mode.sceneReply && { phase }),
          usage: response?.receipt?.usage ?? response?.usage ?? null,
          outcome: signal.aborted ? 'cancelled' : outcome });
      }
    }
  } };
}

export function createLwnTrial({ source, runModel, filename = ':memory:', experiment = 'p1c', onUsage,
  openingGrant, writingGuide, sceneOpening, publicRoutes, contextWindow, maxTokens, countTokens }) {
  requireLwn(typeof runModel === 'function' && (onUsage === undefined || typeof onUsage === 'function'), 'LWN_TRIAL');
  const window = { contextWindow, maxTokens, countTokens };
  const mode = lwnMode(experiment);
  if (mode.windowed) validateWindow(window);
  const work = compileLwnWork(source, { experiment, openingGrant, writingGuide, sceneOpening, publicRoutes });
  const store = createTeamStore({ work, filename });
  const { play } = createLwnEngine({ work, store, experiment, ...window, exclusive: true,
    backend: trialBackend(runModel, onUsage, mode) });
  return Object.freeze({ play, close: store.close, openingText: work.openingText, revision: work.revision,
    sourceScope: work.sourceScope });
}
