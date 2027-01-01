const string = { type: 'string' }, integer = { type: 'integer', minimum: 0 };
const argumentError = message => Object.assign(new Error(message), { code: 'HARNESS_TOOL_INPUT_INVALID', recoverableTool: true });

function argumentsOf(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw argumentError('工具参数须为对象');
  for (const key of Object.keys(input)) if (!keys.includes(key)) throw argumentError(`工具不接受 ${key}；附件只能通过 attachmentId 读取`);
  return input;
}

function pageOf(input, defaultLimit = 50) {
  const offset = input.offset ?? 0, limit = input.limit ?? defaultLimit;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1) throw argumentError('分页 offset 须为非负整数，limit 须为正整数');
  return { offset, limit };
}

function definition(description, properties, required, execute) {
  return Object.assign(execute, { description, spillHandled: true, parameters: { type: 'object', properties, required, additionalProperties: false } });
}

// Only the original handler can hand retention to a host that budgets the
// complete next request. No option on the public tool or its arguments.
const attachmentReaders = new WeakMap();
export const attachmentReadForDelivery = handler => attachmentReaders.get(handler);

/** Standard read-only Agent tools, independent of any Workshop or play runtime. */
export function createFsTools({ attachments, spill, attachmentSnapshot } = {}) {
  if (!attachments || !spill) throw new TypeError('Attachment and spill stores required');
  const allowed = attachmentSnapshot && new Set(attachmentSnapshot.map(row => row.attachmentId));
  const list = () => attachmentSnapshot ?? attachments.list();
  function checkedId(id) {
    if (allowed && !allowed.has(id)) throw Object.assign(new Error('该附件不在派出考据时的材料范围内'),
      { code: 'SUBAGENT_ATTACHMENT_SCOPE', recoverableTool: true });
    return id;
  }
  const guarded = (name, execute) => {
    const read = async (input, context) => {
      context?.signal?.throwIfAborted();
      return execute(input ?? {}, context);
    };
    const handler = async (input, context) => spill.guard(await read(input, context), { toolName: name });
    attachmentReaders.set(handler, read);
    return handler;
  };
  return Object.freeze({
    list_attachments: definition('列出本会话附件的紧凑元信息；大文本使用 doc_outline、fs_grep 和 fs_read，不读取整个附件。',
      { offset: integer, limit: { type: 'integer', minimum: 1 } }, [], guarded('list_attachments', async input => {
        argumentsOf(input, ['offset', 'limit']); const { offset, limit } = pageOf(input), all = await list();
        return { attachments: all.slice(offset, offset + limit), total: all.length, offset, nextOffset: offset + limit < all.length ? offset + limit : null };
      })),
    doc_outline: definition('分页读取小说卷章或 Markdown 标题目录；chapter 从 1 开始，按返回的 chapter 用 fs_read 精准读取。',
      { attachmentId: string, offset: integer, limit: { type: 'integer', minimum: 1 } }, ['attachmentId'], guarded('doc_outline', async input => {
        argumentsOf(input, ['attachmentId', 'offset', 'limit']); const { offset, limit } = pageOf(input, 30);
        const all = await attachments.outline(checkedId(input.attachmentId));
        return { attachmentId: input.attachmentId, chapters: all.slice(offset, offset + limit), total: all.length, offset,
          nextOffset: offset + limit < all.length ? offset + limit : null };
      })),
    fs_read: definition('按 1 起始行区间或 doc_outline 的 chapter 号读取文本。大结果保存为 spill，按 read_spill 游标续读。',
      { attachmentId: string, startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 }, chapter: { type: 'integer', minimum: 1 } },
      ['attachmentId'], guarded('fs_read', async input => {
        argumentsOf(input, ['attachmentId', 'startLine', 'endLine', 'chapter']);
        if (input.chapter !== undefined && (input.startLine !== undefined || input.endLine !== undefined)) throw argumentError('chapter 与行区间不能同时指定');
        return attachments.readLines(checkedId(input.attachmentId), input);
      })),
    fs_grep: definition('在本会话文本附件中检索关键词或正则，返回命中行号及上下文；offset/limit 分页，total 是完整命中行数。',
      { attachmentId: string, query: string, regex: { type: 'boolean' }, flags: string, context: integer, offset: integer, limit: { type: 'integer', minimum: 1 } },
      ['query'], guarded('fs_grep', async (input, toolContext) => {
        argumentsOf(input, ['attachmentId', 'query', 'regex', 'flags', 'context', 'offset', 'limit']);
        if (typeof input.query !== 'string' || !input.query) throw argumentError('query 须为非空关键词或正则');
        const { offset, limit } = pageOf(input, 8), context = input.context ?? 1;
        if (!Number.isSafeInteger(context) || context < 0) throw argumentError('context 须为非负整数');
        let expression;
        if (input.regex) {
          try { expression = new RegExp(input.query, input.flags ?? 'u'); }
          catch (error) { throw Object.assign(error, { code: 'HARNESS_REGEX_INVALID', recoverableTool: true }); }
        } else if (input.flags !== undefined) throw argumentError('flags 仅用于 regex:true');
        const files = input.attachmentId ? [await attachments.get(checkedId(input.attachmentId))] : (await list()).filter(row => row.textReadable);
        const matches = []; let total = 0;
        for (const file of files) {
          toolContext?.signal?.throwIfAborted();
          const previous = [], active = [];
          for await (const line of attachments.iterateLines(file.attachmentId)) {
            toolContext?.signal?.throwIfAborted();
            for (const pending of active) if (pending.remaining > 0) { pending.row.context.push({ ...line }); pending.remaining--; }
            while (active[0]?.remaining === 0) active.shift();
            if (expression) expression.lastIndex = 0;
            const matched = expression ? expression.test(line.text) : line.text.includes(input.query);
            if (matched) {
              if (total >= offset && matches.length < limit) {
                const row = { attachmentId: file.attachmentId, name: file.name, lineNumber: line.number, line: line.text,
                  context: [...previous.map(row => ({ ...row })), { ...line }] };
                matches.push(row); if (context) active.push({ row, remaining: context });
              }
              total++;
            }
            previous.push(line); if (previous.length > context) previous.shift();
          }
        }
        return { query: input.query, matches, total, offset, nextOffset: offset + matches.length < total ? offset + matches.length : null };
      })),
    read_spill: definition('按 UTF-8 字节分页续读本会话溢出结果；offset 使用返回的 nextOffset，页面有界且不会重复溢出。',
      { spillId: string, offset: integer, limit: { type: 'integer', minimum: 1 } }, ['spillId'], async input => {
        argumentsOf(input ?? {}, ['spillId', 'offset', 'limit']); return spill.read(input);
      }),
  });
}
