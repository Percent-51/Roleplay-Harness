import { randomUUID } from 'node:crypto';
import { cannotReplayModelRequest, isEmptyModelResponse } from '../dsh-harness/llm-retry.mjs';

/** Automatic routes get one attempt each; explicit/main routes keep the adapter's JSON retry contract. */
export async function settleWithModelRoutes({ settle, settlementRequest, routes, onDiagnostic }) {
  for (let index = 0; index < routes.length; index++) {
    settlementRequest.signal?.throwIfAborted();
    const { route, automatic } = routes[index], started = performance.now();
    let result, failure, modelResult;
    try {
      result = await settle({ settlementRequest: { ...settlementRequest, modelSelection: route,
        ...(index && settlementRequest.callContext ? { callContext: { ...settlementRequest.callContext, requestId: randomUUID() } } : {}) },
        ...(automatic ? { maxJsonRetries: 0 } : {}), onModelResult: value => { modelResult = value; } });
    } catch (error) { failure = error; }
    const stopped = settlementRequest.signal?.aborted || failure?.code === 'MODEL_CONTENT_FILTERED'
      || cannotReplayModelRequest(failure)
      || (settlementRequest.llmRetry?.retryEmptyResponse === false && isEmptyModelResponse(failure));
    const nextRoute = failure && !stopped ? routes[index + 1]?.route : undefined;
    await onDiagnostic({ code: failure ? (nextRoute ? 'SETTLEMENT_ROUTE_FALLBACK' : 'SETTLEMENT_ROUTE_FAILED') : 'SETTLEMENT_ROUTE_COMPLETED',
      sessionId: settlementRequest.sessionId, branchId: settlementRequest.branchId, revision: settlementRequest.revision,
      modelSelection: route, automatic, elapsedMs: performance.now() - started,
      ...(nextRoute ? { nextRoute } : {}),
      ...(failure ? { error: { code: failure.code ?? failure.name, message: failure.message,
        ...(failure.finishReason === undefined ? {} : { finishReason: failure.finishReason }),
        ...(failure.completionTokens === undefined ? {} : { completionTokens: failure.completionTokens }),
        ...(failure.status === undefined ? {} : { status: failure.status }) } } : {}),
      ...(modelResult ? { usage: modelResult.receipt?.usage ?? modelResult.usage ?? null } : {}) });
    if (!failure) return result;
    if (!nextRoute) throw failure;
  }
}
