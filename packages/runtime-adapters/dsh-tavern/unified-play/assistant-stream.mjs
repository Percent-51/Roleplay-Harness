import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { runtimeError } from '../adapter.mjs';

/** Use the installed fixed DSH assembler, not another stream/Agent engine. */
export function createAssistantStreamReader({ dependencyAnchor = process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR } = {}) {
  let module;
  return async opening => {
    const attempt = opening.assistantStream?.activeAttempt;
    if (!attempt) return null;
    if (!dependencyAnchor) throw runtimeError('DSHT_RUNTIME_DEPENDENCY', '缺少本实例固定DSH依赖入口，不能投影流式正文');
    const require = createRequire(dependencyAnchor);
    module ??= import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm/assistant-stream')).href);
    const { assembleAssistantStream, expandAssistantStream } = await module;
    // Validate detached wire data with the original validator before assembly.
    [...expandAssistantStream(attempt.stream)];
    const blocks = assembleAssistantStream(attempt.stream).blocks().map(block => ({ ...block, kind: block.type }));
    return { turn: attempt.turn, step: attempt.step, attemptId: attempt.attemptId, blocks };
  };
}
