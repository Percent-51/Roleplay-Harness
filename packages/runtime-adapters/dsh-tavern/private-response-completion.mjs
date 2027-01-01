const terminalEvents = new Set(['response.completed', 'response.incomplete', 'response.failed', 'response.cancelled', 'error']);

/** Witness one raw Responses stream with the original SDK's injected SSE
 * parser, without logging or retaining its contents. */
export function createPrivateResponseCompletion({ createParser } = {}) {
  if (typeof createParser !== 'function') throw new TypeError('Explicit original SSE createParser dependency required');
  let started = false, ended = false, invalid = false, done = false, createdId, completionId;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parser = createParser({ onEvent({ event, data }) {
    if (invalid) return;
    if (done) { invalid = true; return; }
    if (data === '[DONE]' && !event) { done = true; return; }
    let value;
    try { value = JSON.parse(data); } catch { invalid = true; return; }
    const type = value?.type;
    if (typeof type !== 'string' || (event && event !== type) || completionId) { invalid = true; return; }
    if (type === 'response.created') {
      const id = value.response?.id;
      if (createdId || typeof id !== 'string' || !id) invalid = true;
      else createdId = id;
    } else if (terminalEvents.has(type)) {
      const response = value.response;
      if (type !== 'response.completed' || response?.status !== 'completed' || response.error != null ||
        response.incomplete_details != null || typeof response.id !== 'string' || !response.id ||
        (createdId && createdId !== response.id)) invalid = true;
      else completionId = response.id;
    }
  } });
  const feed = (chunk, options) => {
    if (invalid) return;
    try { parser.feed(decoder.decode(chunk, options)); } catch { invalid = true; }
  };

  return Object.freeze({ observe(response) {
    if (started) { invalid = true; return response; }
    started = true;
    if (!response.ok || !response.body || !/^text\/event-stream(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '')) return response;
    // Inspect in the same backpressured read path. No tee/background consumer;
    // cancellation and source errors still reach the original SDK.
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) { feed(chunk, { stream: true }); controller.enqueue(chunk); },
      flush() {
        feed();
        // The installed OpenAI SDK flushes its pending line AND event on EOF,
        // including a final data line without a newline. Match that boundary
        // for the witness only; do not add bytes to the original stream.
        if (!invalid) try { parser.feed('\n\n'); } catch { invalid = true; }
        ended = true;
      },
    }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  },
  confirmed(id) { return !invalid && (ended || done) && Boolean(completionId) && id === completionId; } });
}
