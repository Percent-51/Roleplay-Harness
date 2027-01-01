import { failure, object, requireText } from './protocol.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { projectWriterImageText } from './writer-image-projection.mjs';

export const MEMORY_DIRECTORY_TOOL = 'agent_tavern_memory_directory';
export const MEMORY_READ_TOOL = 'agent_tavern_memory_read';

// The tool may have reached the end, while the writer only saw part of its last page.
export function memoryDirectoryPrefix(page, input, count) {
  if (count === page.items.length) return page;
  const nextOffset = page.offset + count;
  const next = page.continuation?.input ?? input;
  return { ...page, items: page.items.slice(0, count), hasMore: true, nextOffset,
    continuation: { tool: MEMORY_DIRECTORY_TOOL, input: { ...next, offset: nextOffset } } };
}

export function memoryContextExceeded(ids, recordTokens, inputTokens, outputTokens, contextWindow) {
  return failure('MEMORY_CONTEXT_EXCEEDED', `点名记录 ${ids.join(', ')} 共 ${recordTokens} token；完整输入 ${inputTokens} token 加输出预留 ${outputTokens} token，当前模型 ${contextWindow} token 窗口装不下（本地估算）。请减少历史或更换更大上下文模型；记录未截断。`,
    { ids: [...ids], recordTokens, inputTokens, outputTokens, contextWindow, estimator: 'dsh-unicode-estimate' });
}

/** Read-only tools bound to the original writer's session, revision and perspective. */
export function createMemoryTools({ memory, sessionId, query, limit, assertCurrent, signal, projectDirectory }) {
  const check = () => { signal?.throwIfAborted(); assertCurrent(); };
  const validate = (name, readTicket, readPage) => content => {
    check();
    let interpretations;
    const options = name === MEMORY_DIRECTORY_TOOL ? { directoryPage: readPage }
      : readTicket && { readTicket, readPage, onInterpretations(matches) { interpretations = matches; } };
    if (memory.allowsReceipt && !memory.allowsReceipt(sessionId, { name, content }, options))
      throw failure('MEMORY_CONTEXT_STALE', '查阅期间记忆来源或可读范围已改变，请核对当前记录');
    return interpretations;
  };
  const validateRead = (ticket, page) => {
    const verify = validate(MEMORY_READ_TOOL, ticket, page);
    // Bind before handing the page to the adapter. Different originals can
    // produce the same wire image marker; only the original proves access.
    const original = JSON.stringify(page);
    const projection = projectWriterImageText(original);
    if (!projection.replaced) return verify;
    return content => {
      const notes = verify(original);
      if (content !== projection.text)
        throw failure('MEMORY_CONTEXT_STALE', '点读页与本次原记录的换图结果不一致');
      // A quotation can be only part of an image URI. Do not append it
      // after projection, even if that fragment alone looks like plain text.
      if (notes?.length) {
        const intact = new Set(page.items.filter(item => !projectWriterImageText(JSON.stringify(item)).replaced)
          .map(item => item.id));
        return notes.filter(note => intact.has(note.id));
      }
    };
  };
  const fields = (input, keys) => {
    if (!object(input) || Object.keys(input).some(key => !keys.includes(key))) throw failure('MEMORY_INPUT', '记忆工具参数无效');
  };
  return Object.freeze({
    [MEMORY_DIRECTORY_TOOL]: Object.freeze({
      description: '浏览当前受权记忆目录。常驻和查询相关条目在前，其余可按continuation继续翻页；只读，不改变历史。',
      parameters: { type: 'object', properties: { offset: { type: 'integer', minimum: 0 }, query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 40 } }, additionalProperties: false },
      execute(input = {}, context) {
        check(); fields(input, ['offset', 'query', 'limit']);
        const raw = memory.directoryPage(sessionId, { query, boundQuery: query, limit, ...input });
        const page = context?.currentToolResults && projectDirectory ? projectDirectory(input, raw) : raw;
        const verify = validate(MEMORY_DIRECTORY_TOOL, undefined, raw);
        const prefix = count => memoryDirectoryPrefix(page, input, count);
        context?.settingDelivery?.check(page === raw ? verify : content => {
          // Admission can shorten the directory by whole rows. Check exactly
          // that prefix against the original, never authorize a marker as text.
          const count = JSON.parse(content).items?.length;
          if (count === undefined || content !== JSON.stringify(prefix(count)))
            throw failure('MEMORY_CONTEXT_STALE', '目录与本次原记录的换图结果不一致');
          verify(JSON.stringify(memoryDirectoryPrefix(raw, input, count)));
        });
        context?.settingDelivery?.onDirectory(prefix);
        return page;
      },
    }),
    [MEMORY_READ_TOOL]: Object.freeze({
      description: '按记忆目录的ids读取1–6条完整原记录。只读；不能读取其它会话、屏蔽或无有效来源的条目。',
      parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6,
        uniqueItems: true } }, required: ['ids'], additionalProperties: false },
      execute(input, context) {
        check(); fields(input, ['ids']);
        if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 6) throw failure('MEMORY_INPUT', '点名读取需要1–6条记忆ID');
        input.ids.forEach(id => requireText(id, '记忆ID'));
        const readTicket = context?.settingDelivery && Symbol();
        const result = memory.readRecords(sessionId, { ids: input.ids, readTicket });
        // A routed writer evaluates the entire batch, with the real tool declarations and prior results.
        if (context?.settingDelivery) context.settingDelivery.check(validateRead(readTicket, result));
        else if (context?.contextWindow != null) {
          const recordTokens = estimateWorldBookTokens(JSON.stringify(result));
          const messages = [...context.messages, { role: 'tool', tool_call_id: context.toolCallId, content: JSON.stringify(result) }];
          const inputTokens = estimateWorldBookTokens(JSON.stringify(messages)) + estimateWorldBookTokens(JSON.stringify(context.tools));
          const outputTokens = context.outputTokens ?? 0;
          if (inputTokens + outputTokens > context.contextWindow)
            throw memoryContextExceeded(input.ids, recordTokens, inputTokens, outputTokens, context.contextWindow);
        }
        return result;
      },
    }),
  });
}
