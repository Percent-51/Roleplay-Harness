import { safeJson, uiError } from './custom-ui/protocol.mjs';
const keys = ['workspaceId','runtimeId','workId','sessionId','branchId'];
const optionSources = ['author-panel','disabled','platform','failed'];
const text = value => typeof value === 'string' && value.trim();

// The two product clients can receive a raw play or workshop reply without the unified gateway.
export function boundAtHudSource(play) {
  const hint = play?.agentTavern, visual = play?.visualUi?.snapshot, scope = play?.memoryScope;
  if (!['agent-tavern', 'agent-tavern-runtime'].includes(play?.runtimeId) || !scope || !hint?.scope || !visual?.scope
    || !Object.hasOwn(hint, 'hudSource') || !['declared', 'state', 'empty'].includes(hint.hudSource)) return;
  if (!keys.every(key => text(scope[key]) && scope[key] === hint.scope[key] && scope[key] === visual.scope[key])) return;
  if (play.runtimeId !== scope.runtimeId || play.workId !== scope.workId || play.sessionId !== scope.sessionId
    || play.branchId !== undefined && play.branchId !== scope.branchId
    || play.workspaceId !== undefined && play.workspaceId !== scope.workspaceId) return;
  if (!Number.isSafeInteger(visual.revision) || visual.revision < 0 || String(visual.revision) !== hint.revision
    || play.revision !== visual.revision && play.revision !== hint.revision) return;
  return hint.hudSource;
}

/** Hints are tied to the issued play snapshot; they are not a new action or model authority. */
export function validateAgentTavernPresentation(value, play) {
  if (value === undefined) return undefined;
  const fail = () => { throw uiError('INVALID_RUNTIME_REPLY', 'Agent酒馆提示与当前回合不一致'); };
  if (!['agent-tavern','agent-tavern-runtime'].includes(play.runtimeId) || value?.revision !== play.revision
    || !value.scope || Object.keys(value.scope).length !== keys.length
    || !keys.every(key => text(value.scope[key]) && value.scope[key] === play.memoryScope?.[key])) fail();
  if (Object.hasOwn(value, 'optionsSource') && value.optionsSource !== undefined && !optionSources.includes(value.optionsSource)) fail();
  const hudSource = boundAtHudSource({ ...play, agentTavern: value });
  if (value.hudSource !== undefined && hudSource === undefined) fail();
  const outline = value.outline;
  if (!outline || !['actId','title','summary'].every(key => text(outline[key])) || !Number.isSafeInteger(outline.step)
    || !Number.isSafeInteger(outline.total) || outline.step < 0 || outline.total < 1 || outline.step > outline.total
    || !Array.isArray(value.suggestedActions) || value.suggestedActions.length === 1 || value.suggestedActions.length > 4) fail();
  const seen = new Set(), suggestedActions = value.suggestedActions.map(row => {
    if (!row || !['id','label','text'].every(key => text(row[key])) || seen.has(row.id)) fail();
    seen.add(row.id); return { id: row.id, label: row.label, text: row.text };
  });
  return safeJson({ scope: value.scope, revision: value.revision, outline: { actId: outline.actId, title: outline.title,
    summary: outline.summary, step: outline.step, total: outline.total },
    ...(value.optionsSource !== undefined ? { optionsSource: value.optionsSource } : {}),
    ...(hudSource !== undefined ? { hudSource } : {}),
    suggestedActions }, true);
}
