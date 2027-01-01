// SPDX-License-Identifier: AGPL-3.0
// Only inspect a writing preamble. Dialogue, private thoughts and mentions of
// software in the story are not evidence of a leaked production instruction.
const limit = 512;
const lead = /^(?:好的|嗯)[，。]?\s*/u;
const start = /^(?:我(?:看到|明白|理解|需要|必须|应该|用户)|用户|系统|根据|作为|首先|让我|本轮|这轮|现在|接下来|主笔)/u;
const request = /^(?:我(?:看到|明白|理解到)?\s*)?用户(?:希望|要求|想要|让)我[^。！？\n：“”]{0,75}(?:写这|续写|写作|来写|继续写|撰写|生成正文|扮演)/u;
const directive = /^(?:(?:我(?:需要|必须|应该)|根据|作为|首先|本轮|这轮|现在|接下来)[^。！？\n：“”]{0,36})?(?:系统提示词|系统指令|主笔(?:任务|要求)|作为主笔|主笔身份)/u;
const planning = /(?:让我(?:先)?分析|我(?:需要|应该|必须|要先)[^。！？\n：“”]{0,36}(?:遵守|根据|分析|检查|写|注意))/u;
const packet = /\b(?:replyFacts|actorStatements|sceneFacts|narrationMode)\b/;
function leaked(text) {
  const head = text.trimStart().slice(0, limit).replace(lead, '');
  if (!start.test(head)) return false;
  const internalPlan = /^(?:现在|首先|接下来)?我(?:需要|必须|应该)(?:先)?(?:根据|分析|检查|核对|遵循)/u.test(head)
    && /\breplyFacts\b/.test(head) && /\bactorStatements\b/.test(head);
  return internalPlan || ((request.test(head) || directive.test(head)) && (planning.test(head) || packet.test(head)));
}
function checkOpening(text) {
  if (leaked(text)) {
    throw Object.assign(new Error('主笔返回了写作分析，已拒签。请从主笔恢复本轮。'), { code: 'NARRATOR_REASONING_LEAK' });
  }
}

function awaitingOpening(text) {
  if (text.length >= limit) return false;
  const head = text.trimStart().replace(lead, '');
  return head.length < 5 || start.test(head);
}

// For transport callbacks carrying cumulative text, before the engine sees a
// final response. Only the foreground stage should throw a recovery error.
export function narratorPreview(text) {
  return awaitingOpening(text) || leaked(text) ? '' : text;
}

async function* checkedStream(source, signal) {
  let pending = '', passed = false;
  for await (const chunk of source) {
    signal?.throwIfAborted();
    if (!passed && chunk?.type === 'delta' && typeof chunk.text === 'string') {
      pending += chunk.text;
      if (awaitingOpening(pending)) continue;
      checkOpening(pending);
      yield { ...chunk, text: pending };
      pending = '';
      passed = true;
      continue;
    }
    if (chunk?.type === 'error') pending = '';
    if (chunk?.type === 'finish' && pending) {
      checkOpening(pending);
      yield { type: 'delta', text: pending };
      pending = '';
    }
    yield chunk;
  }
  if (pending) {
    checkOpening(pending);
    yield { type: 'delta', text: pending };
  }
}

export function guardNarratorBackend(backend) {
  return {
    get model() { return backend.model; },
    get modelSelection() { return backend.modelSelection; },
    ...(backend.resolveModelSelection && { resolveModelSelection: backend.resolveModelSelection.bind(backend) }),
    async call(request) {
      const result = await backend.call(request);
      if (request.role === 'narrator' && typeof result?.text === 'string') {
        request.signal?.throwIfAborted();
        checkOpening(result.text);
      }
      return result;
    },
    ...(typeof backend.stream === 'function' && { stream(request) {
      const source = backend.stream(request);
      return request.role === 'narrator' ? checkedStream(source, request.signal) : source;
    } }),
  };
}
