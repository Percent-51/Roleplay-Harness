import { bindSettingReferenceReader, resolveSettingTitle } from './visible-setting-references.mjs';
import { failure, freeze, object, requireText } from './protocol.mjs';
import { writerLore } from './writer-isolation.mjs';
import { bindReadProjection, activeTurnToolChars } from './tool-result-pruner.mjs';
import { randomUUID } from 'node:crypto';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { READ_SETTING_DESCRIPTION, SEARCH_SETTINGS_DESCRIPTION } from './skill-prompt.mjs';
import { compactDirectoryItem, fitSettingDirectory, omitSettingHint, ruleReasons, settingGrepMatcher, settingSearchRanker } from './setting-injection.mjs';

// 参考/复用自：dsh-tavern tavern-plugin/lib/tools/worldbook-files.js（AGPL-3.0）
// flizzywine 与 dsh-tavern contributors；沿现有工具绑定改造分页与正文检索接口。
// 续读句柄参考 ElecKoi setting-library-tools.mjs 与 tool-result-access.mjs（AGPL-3.0），未复制源码。

export const READ_SETTING_TOOL = 'agent_tavern_read_setting';
export const SEARCH_SETTINGS_TOOL = 'agent_tavern_search_settings';
export const LIST_SETTINGS_TOOL = 'agent_tavern_list_settings';
export const GREP_SETTINGS_TOOL = 'agent_tavern_grep_settings';

const limitParameter = { type: 'integer', minimum: 1, description: '可选，本次主动选择的条数；不传则按剩余模型窗口供给，不设固定条数上限' };
const directoryParameters = { offset: { type: 'integer', minimum: 0, description: '同查询下一页，使用回执nextOffset' },
  family: { type: 'string', enum: ['all', 'rules'], description: 'rules只查公开规则/机制/常驻/初始化候选；默认all' },
  title: { type: 'string', description: '只筛选原标题中包含此字面的条目族，不改正文' } };
function directoryOptions(input) {
  const offset = input.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw failure('SETTING_INPUT', 'offset须为非负整数');
  if (input.family !== undefined && !['all', 'rules'].includes(input.family)) throw failure('SETTING_INPUT', 'family须为all或rules');
  if (input.title !== undefined) requireText(input.title, '标题筛选');
  if (input.categoryPath !== undefined) requireText(input.categoryPath, '分类路径');
  return { offset, ...(input.categoryPath !== undefined && { categoryPath: input.categoryPath }), ...(input.family === undefined ? {} : { family: input.family }), ...(input.title === undefined ? {} : { title: input.title }) };
}
function pageLimit(value) {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1) throw failure('SETTING_INPUT', 'limit须为正安全整数');
  return value;
}

// Direct tool callers have no writer frame; keep the independent page contract.
function fitRelated(high, page, fits, low) {
  if (fits(page(high))) return page(high);
  if (!fits(page(low))) {
    const minimal = compactDirectoryItem(page(1));
    if (fits(minimal)) return minimal;
    throw failure('SETTING_CONTEXT_EXCEEDED', '当前剩余上下文无法容纳一项关联目录');
  }
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(page(mid))) low = mid;
    else high = mid - 1;
  }
  return page(low);
}

// 无注入计划时只查公开原文；沿既有目录协议，不创建第二套选择器或索引。
function readOnlyLookup(pack, lore, context, injected) {
  context.inputTokens ??= 0;
  const normalize = value => value.normalize('NFKC').trim().toLowerCase();
  // Initial prompt entries cannot fold with an active tool receipt. Keep
  // later reads in the ranked source so a fold can restore their position.
  const fixed = new Set(injected);
  const filtered = ({ family = 'all', title } = {}) => lore.filter(row => !fixed.has(row.id) &&
    (family !== 'rules' || ruleReasons(row, pack.stateSchema).length) &&
    (title === undefined || normalize(row.title).includes(normalize(title))));
  const page = (matches, offset, limit, source, execution) => {
    const folded = execution?.settingDelivery?.folded ?? execution?.settingFolded;
    let candidates, rows;
    const refresh = () => {
      rows = matches.filter(row => !injected.has(row.id) || folded?.(row.id));
      candidates = rows.slice(offset, limit === undefined ? undefined : offset + limit);
    };
    refresh();
    const result = count => ({ items: candidates.slice(0, count), total: rows.length, offset,
      nextOffset: offset + count < rows.length ? offset + count : null,
      truncated: offset + count < rows.length, source });
    const count = candidates.length;
    const resultCost = value => estimateWorldBookTokens(JSON.stringify({ role: 'tool',
      tool_call_id: execution?.toolCallId ?? '', content: JSON.stringify(value) }));
    if (execution?.settingDelivery?.onDirectory) {
      const full = result(count);
      // Folding may put an earlier read back into this directory. Use the order after the last refresh.
      const order = source === 'author-setting-directory' ? { reader: page, full, rows: () => rows } : undefined;
      execution.settingDelivery.onDirectory(result, delivered => { context.inputTokens += resultCost(delivered); }, () => {
        refresh();
        return result(candidates.length);
      }, undefined, order);
      return full;
    }
    const delivered = fitSettingDirectory(result, count, rows.length, offset, execution, context);
    context.inputTokens += resultCost(delivered);
    return delivered;
  };
  return {
    search(query, limit, options, execution) {
      const rankTitle = settingSearchRanker(query);
      const rows = filtered(options).map(row => ({ row, rank: rankTitle(row) }))
        .filter(item => Number.isFinite(item.rank)).sort((a, b) => a.rank - b.rank)
        .map(({ row: { id, title, agentHint } }) => ({ id, title, ...(agentHint ? { agentHint } : {}) }));
      return page(rows, options.offset, limit, 'author-setting-directory', execution);
    },
    list(offset, limit, options, execution) {
      return page(filtered(options).map(({ id, title, agentHint }) => ({ id, title, ...(agentHint ? { agentHint } : {}) })), offset, limit, 'author-setting-directory', execution);
    },
    grep(query, { regex = false, caseSensitive = false, offset, limit, ...options }, execution) {
      const match = settingGrepMatcher(query, { regex, caseSensitive });
      const rows = [];
      for (const row of filtered(options)) {
        const snippet = match(row.text);
        if (snippet !== undefined) rows.push({ id: row.id, title: row.title, snippet });
      }
      return page(rows, offset, limit, 'author-setting-snippets', execution);
    },
  };
}

export function createSettingTools({ pack, session = {}, characterFilterContext, assertCurrent, signal, plan, context = {}, injectedEntryIds = [] }) {
  if (typeof assertCurrent !== 'function') throw failure('TOOL_BINDING', '查阅工具需要当前生成身份检查');
  const category = plan?.autonomous ? { categoryPath: { type: 'string', description: '分类路径，使用 / 分层，包含子类' } } : {};
  const parameters = plan?.autonomous ? { ...directoryParameters, ...category,
    limit: { ...limitParameter, description: '默认8项，使用nextOffset继续，可主动指定页长' } } : directoryParameters;
  const handles = new Map(), activeReads = new Map(), relatedPages = new Map();
  const injected = new Set(injectedEntryIds);
  const lore = plan ? null : writerLore(pack, session, undefined, characterFilterContext);
  const byId = plan ? null : new Map(lore.map(row => [row.id, row]));
  const readableEntry = plan ? plan.readableEntry : id => byId.get(id);
  const hasLinks = (lore ?? pack.worldbook).some(row => row.relatedEntryIds?.length && readableEntry(row.id) &&
    row.relatedEntryIds.some(id => id !== row.id && readableEntry(id)));
  const lookup = plan ?? (pack.stCompatibility ? readOnlyLookup(pack, lore, context, injected) : null);
  function relatedCatalog(row, execution) {
    const folded = execution?.settingDelivery?.folded ?? execution?.settingFolded;
    const items = [];
    for (const id of new Set(row.relatedEntryIds ?? [])) {
      if (!id || id === row.id) continue;
      const target = readableEntry(id);
      if (target) items.push({ id, title: target.title, ...(target.agentHint ? { agentHint: target.agentHint } : {}),
        alreadyInjected: !folded?.(id) && Boolean(plan ? plan.alreadyInjected(id) : injected.has(id)) });
    }
    return items;
  }
  function rememberRelated(item, rows, owner) {
    if (item.relatedCursor) relatedPages.set(item.relatedCursor, {
      id: item.id, owner, remaining: rows.slice(item.relatedCatalog?.length ?? 0).map(row => row.id),
    });
  }
  // Outside the writer delivery loop these pages use the same remaining
  // request space as directory queries, not the body read progress counter.
  const relatedCost = (item, execution) => estimateWorldBookTokens(JSON.stringify({ role: 'tool',
    tool_call_id: execution?.toolCallId ?? '', content: JSON.stringify(item) }));
  function chargeRelated(tokens) {
    const budget = plan?.context ?? context;
    if (budget.inputTokens == null && budget.used != null) budget.used += tokens;
    else budget.inputTokens = (budget.inputTokens ?? 0) + tokens;
  }
  const stale = () => failure('SETTING_HANDLE_INVALID', '关联目录已失效，请重新查阅原条目');
  // A spent cursor proves nothing about a later frame. Retain just the
  // delivered links, not the cursor's tail or the packet that paid for it.
  function retainedRelated(id, entries, links) {
    return () => {
      signal?.throwIfAborted(); assertCurrent();
      const current = readableEntry(id)?.relatedEntryIds;
      if (!current) throw stale();
      const related = current === links && Object.isFrozen(current) ? null : new Set(current);
      for (const entry of entries) {
        const target = readableEntry(entry.id);
        if ((related && !related.has(entry.id)) || !target || target.title !== entry.title ||
            (target.agentHint || undefined) !== entry.agentHint)
          throw stale();
      }
    };
  }
  function resumeRelated(input, execution, available) {
    if (Object.keys(input).length !== 1) throw failure('SETTING_INPUT', '续关联目录只接受relatedCursor');
    const key = requireText(input.relatedCursor, '关联目录游标');
    const saved = relatedPages.get(key), delivery = execution?.settingDelivery;
    if (!saved || saved.owner !== delivery?.owner) throw stale();
    let links;
    const currentRows = () => {
      signal?.throwIfAborted(); assertCurrent();
      const source = readableEntry(saved.id);
      if (!source || relatedPages.get(key) !== saved) throw stale();
      links = source.relatedEntryIds;
      const rows = relatedCatalog(source, execution).slice(-saved.remaining.length);
      if (rows.length !== saved.remaining.length || rows.some((row, i) => row.id !== saved.remaining[i])) throw stale();
      return rows;
    };
    let rows = currentRows();
    const next = randomUUID();
    const page = count => ({ id: saved.id, source: 'author-setting-directory', relatedCatalog: rows.slice(0, count),
      ...(count < rows.length && { relatedCursor: count ? next : key }) });
    const commit = item => {
      if (!item.relatedCatalog.length) return;
      relatedPages.delete(key);
      rememberRelated(item, rows, delivery?.owner);
      if (delivery) return retainedRelated(saved.id, item.relatedCatalog, links);
    };
    if (delivery) {
      if (!delivery.claimRelated(key)) throw stale();
      delivery.check(currentRows);
      delivery.onDirectory(page, commit, () => {
        rows = currentRows();
        return page(rows.length);
      });
      return page(rows.length);
    }
    const result = fitRelated(rows.length, page, item => relatedCost(item, execution) <= (available ?? 8192), 1);
    chargeRelated(relatedCost(result, execution));
    commit(result);
    return result;
  }
  const checkDirectory = execution => {
    const validate = () => { signal?.throwIfAborted(); assertCurrent(); };
    validate();
    execution?.settingDelivery?.check(validate);
  };
  const tools = Object.freeze({ [READ_SETTING_TOOL]: Object.freeze({
    description: READ_SETTING_DESCRIPTION + (hasLinks
      ? '已有全文也可按ID查作者的一跳关联目录relatedCatalog；按需点读关联ID，目录本身不是正文。' : ''),
    parameters: freeze({ type: 'object', properties: { ...category, id: { type: 'string', description: '首次读取的单条设定ID' },
      ids: { type: 'array', items: { type: 'string' }, minItems: 1, description: '按序合读设定ID（自动去重）' },
      title: { type: 'string', description: '唯一静态条目的完整原标题，逐字匹配。不确定或重名时先搜索，再按ID读' },
      handle: { type: 'string', description: '当前生成内上次回执的正文续读句柄' },
      offset: { type: 'integer', minimum: 0, description: '续读必填，原样使用上次nextOffset' },
      ...(hasLinks && { relatedCursor: { type: 'string', description: '单独传回上次relatedCursor，续取一跳关联目录，不读正文' } }) },
      anyOf: [{ required: ['id'] }, { required: ['ids'] }, { required: ['title'] }, { required: ['handle', 'offset'] },
        ...(hasLinks ? [{ required: ['relatedCursor'] }] : [])], additionalProperties: false }),
    execute(input, execution) {
      signal?.throwIfAborted(); assertCurrent();
      const readContext = plan?.context ?? context;
      const window = execution?.contextWindow ?? readContext.contextWindow;
      const messages = execution?.messages;
      const delivery = execution?.settingDelivery;
      const used = messages && !delivery ? estimateWorldBookTokens(JSON.stringify(messages)) + estimateWorldBookTokens(JSON.stringify(execution.tools ?? []))
        : readContext.inputTokens ?? readContext.used ?? 0;
      const availableTokens = window == null ? null : window - used - (execution?.outputTokens ?? readContext.outputTokens ?? 0);
      if (object(input) && Object.hasOwn(input, 'relatedCursor')) return resumeRelated(input, execution, availableTokens);
      const native = plan?.autonomous;
      delivery?.check(() => { signal?.throwIfAborted(); assertCurrent(); });
      const slots = Array.isArray(input?.ids) ? new Set(input.ids).size : 1;
      if (!delivery && native && input && typeof input === 'object') {
        const prior = messages ? activeTurnToolChars(messages.slice(messages.findLastIndex(m => m.role === 'assistant') + 1)) : 0;
        const cap = availableTokens == null ? undefined : Math.min(6000 * slots, 12000 - prior, Math.floor(availableTokens * 0.8));
        if (cap != null && cap < 240) throw failure('SETTING_CONTEXT_EXCEEDED', '剩余上下文或本批额度不足以交付设定，请缩小本批查询');
        bindReadProjection(input, cap);
      }
      const readSingle = (singleInput, exec, batchState = null) => {
        let progress;
        if (Object.hasOwn(singleInput, 'handle')) {
          requireText(singleInput.handle, '续读句柄');
          progress = handles.get(singleInput.handle);
          if (!progress) throw failure('SETTING_HANDLE_INVALID', '续读句柄不属于当前生成，请按id重新读取');
          if (!Number.isSafeInteger(singleInput.offset) || singleInput.offset !== progress.nextOffset)
            throw failure('SETTING_OFFSET_INVALID', '续读offset须等于上次回执的nextOffset');
        } else requireText(singleInput.id, '设定ID');
        const row = progress?.row ?? readableEntry(singleInput.id);
        const path = input.categoryPath;
        if (!row || path !== undefined && row.categoryPath !== path && !row.categoryPath?.startsWith(path + '/'))
          throw failure('SETTING_NOT_FOUND', '没有可读取的此项设定');
        const missing = (delivery?.folded ?? exec?.settingFolded)?.(row.id);
        const supplied = !missing && (plan ? plan.alreadyInjected(row.id) : injected.has(row.id));
        if (!supplied && !progress && activeReads.has(row.id)) {
          const active = activeReads.get(row.id);
          return { id: row.id, title: row.title, handle: active.handle, nextOffset: active.nextOffset,
            totalCharacters: active.characters.length, truncated: true, alreadyRead: true, source: 'author-setting' };
        }
        // 同一批的首份原文还没有投递，后续调用不能提前宣称已有全文。
        const previous = delivery?.pendingRead?.(row.id);
        if (previous) return { id: row.id, source: 'author-setting', sameBatchAs: previous };
        // 正文去重不能吞掉作者声明的一跳目录。沿同一份读权取标题，不递归读关联正文。
        const links = progress ? [] : relatedCatalog(row, exec);
        const characters = supplied ? [] : progress?.characters ?? Array.from(row.text), offset = progress?.nextOffset ?? 0;
        const complete = supplied ? { id: row.id, title: row.title, source: 'author-setting', alreadyInjected: true,
          ...(links.length && { relatedCatalog: links }) } : {
          id: row.id, title: row.title, text: characters.slice(offset).join(''), source: 'author-setting',
          ...(plan?.autonomous && { categoryPath: row.categoryPath ?? '' }),
          ...(row.agentHint ? { agentHint: row.agentHint } : {}),
          ...(links.length ? { relatedCatalog: links } : {}),
          ...(progress ? { handle: progress.handle, offset, nextOffset: null, totalCharacters: characters.length, truncated: false } : {}) };
        let result = complete, end = characters.length;
        if (supplied && !links.length) return complete;
        if (delivery) {
          if (supplied) {
            delivery.onRelated(row.id, item => rememberRelated(item, links, delivery.owner));
            return complete;
          }
          delivery.onRead(row.id, item => {
            rememberRelated(item, links, delivery.owner);
            const deliveredEnd = item.nextOffset ?? end;
            if (plan) plan.read(row, { offset, end: deliveredEnd, text: item.text, reissued: missing });
            else if (!item.truncated) injected.add(row.id);
            if (item.truncated) {
              const next = { row, characters, handle: item.handle, nextOffset: deliveredEnd };
              handles.set(next.handle, next);
              activeReads.set(row.id, next);
            } else if (progress) {
              activeReads.delete(row.id);
              handles.delete(progress.handle);
            }
            // Only this reader's commit can attest to a complete original.
            // The returned identity stays with the local delivery slot.
            if (native && !offset && !item.truncated && !item.alreadyInjected && item.source === complete.source &&
                item.id === row.id && item.title === row.title && item.text === row.text) return tools[READ_SETTING_TOOL];
          });
          return complete;
        }
        if (lookup && (window != null || native)) {
          const available = batchState ? batchState.remaining : availableTokens ?? 8192;
          const allowance = batchState
            ? Math.max(0, Math.floor(batchState.remaining / Math.max(1, batchState.itemsLeft)))
            : Math.floor(available / 2);
          const resultCost = value => batchState
            ? estimateWorldBookTokens(JSON.stringify(native ? JSON.stringify(value) : value)) + 2
            : estimateWorldBookTokens(JSON.stringify({ role: 'tool',
                tool_call_id: exec?.toolCallId ?? '', content: JSON.stringify(value) }));
          const fits = value => resultCost(value) <= allowance && (!native || Array.from(JSON.stringify(value)).length <= 6000);
          if (complete.agentHint && !fits(complete)) result = omitSettingHint(complete);
          if (!fits(result)) {
            const cursor = links.length ? randomUUID() : null;
            const first = count => ({ ...result, relatedCatalog: links.slice(0, count), relatedCursor: cursor });
            if (cursor && fits(first(0))) {
              result = fitRelated(links.length - 1, first, fits, 0);
            } else if (supplied) {
              throw failure('SETTING_CONTEXT_EXCEEDED', '当前剩余上下文无法容纳关联目录的续读游标');
            } else {
              const handle = progress?.handle ?? randomUUID();
              const page = length => ({ id: row.id, title: row.title, text: characters.slice(offset, offset + length).join(''),
                source: 'author-setting', handle, offset, nextOffset: offset + length, totalCharacters: characters.length, truncated: true,
                ...(cursor && { relatedCursor: cursor }) });
              let low = 0, high = characters.length - offset - (native ? 1 : 0);
              while (low < high) {
                const middle = Math.ceil((low + high) / 2);
                if (fits(page(middle))) low = middle;
                else high = middle - 1;
              }
              if (!low) throw failure('SETTING_CONTEXT_EXCEEDED', '当前剩余模型上下文无法容纳续读回执与一个原文字符，请减少历史或更换更大窗口模型',
                { contextWindow: window, availableTokens: available, pageTokens: allowance });
              end = offset + low; result = page(low);
              progress = { row, characters, handle, nextOffset: end };
              handles.set(handle, progress); activeReads.set(row.id, progress);
            }
          }
          if (batchState) {
            batchState.remaining = Math.max(0, batchState.remaining - resultCost(result));
            batchState.itemsLeft = Math.max(1, batchState.itemsLeft - 1);
          }
        }
        if (supplied) {
          if (lookup) chargeRelated(relatedCost(result, exec));
          rememberRelated(result, links);
          return result;
        }
        const deferred = plan?.read(row, { offset, end, text: result.text });
        if (deferred && !missing) return deferred;
        rememberRelated(result, links);
        if (!plan && lookup) context.inputTokens += estimateWorldBookTokens(JSON.stringify({ role: 'tool',
          tool_call_id: exec?.toolCallId ?? '', content: JSON.stringify(result) }));
        if (end === characters.length) {
          if (!plan && lookup) injected.add(row.id);
          activeReads.delete(row.id);
          if (progress) handles.delete(progress.handle);
        }
        return result;
      };
      if (!object(input) || Object.keys(input).some(key => !['id', 'ids', 'title', 'handle', 'offset', ...Object.keys(category)].includes(key)))
        throw failure('SETTING_INPUT', '首次查阅只接受id、ids或title；续读只接受handle和offset');
      if (input.categoryPath !== undefined) {
        if (Object.hasOwn(input, 'handle')) throw failure('SETTING_INPUT', '续读只接受handle和offset');
        requireText(input.categoryPath, '分类路径');
      }
      const modes = ['id', 'ids', 'title', 'handle'].filter(key => Object.hasOwn(input, key));
      if (modes.length !== 1 || (modes[0] !== 'handle' && Object.hasOwn(input, 'offset')))
        throw failure('SETTING_INPUT', '首次查阅只接受id、ids或title；续读只接受handle和offset');
      if (modes[0] === 'title') {
        const id = resolveSettingTitle(pack, requireText(input.title, '设定原标题'), readableEntry);
        if (!id) throw failure('SETTING_NOT_FOUND', '没有可读取的此项设定');
        return readSingle({ id }, execution);
      }
      if (modes[0] === 'ids') {
        if (!Array.isArray(input.ids) || !input.ids.length)
          throw failure('SETTING_INPUT', 'ids须为非空设定ID数组');
        const uniqueIds = [...new Set(input.ids.map(value => requireText(value, '设定ID')))];
        let batchState = null;
        if (!delivery && lookup && (window != null || native)) {
          const wrapperOverhead = estimateWorldBookTokens(JSON.stringify({
            role: 'tool', tool_call_id: execution?.toolCallId ?? '',
            content: JSON.stringify({ items: [], count: uniqueIds.length, source: 'author-setting' }),
          })) + 8;
          const totalAvailable = Math.max(0, (availableTokens ?? 8192) - wrapperOverhead);
          batchState = { remaining: Math.floor(totalAvailable * 0.85), itemsLeft: uniqueIds.length };
        }
        const items = uniqueIds.map(id => {
          try { return readSingle({ id }, execution, batchState); }
          catch (err) {
            if (err?.code === 'SETTING_NOT_FOUND') {
              if (batchState) batchState.itemsLeft = Math.max(1, batchState.itemsLeft - 1);
              return { id, notFound: true, source: 'author-setting' };
            }
            throw err;
          }
        });
        return { items, count: items.length, source: 'author-setting' };
      }
      return readSingle(input, execution);
    },
  }), ...(lookup ? { [SEARCH_SETTINGS_TOOL]: Object.freeze({
    description: plan?.autonomous ? '按分类和原文定位设定，命中后按需用agent_tavern_read_setting核对全文。' : SEARCH_SETTINGS_DESCRIPTION,
    parameters: freeze({ type: 'object', properties: { query: { type: 'string', description: '作者原文中的短词，例如地点名、规则名或物件名' }, limit: limitParameter, ...parameters }, required: ['query'], additionalProperties: false }),
    execute(input, execution) {
      checkDirectory(execution);
      if (!object(input) || Object.keys(input).some(key => !['query', 'limit', 'offset', 'family', 'title', ...Object.keys(category)].includes(key)) || !Object.hasOwn(input, 'query'))
        throw failure('SETTING_INPUT', '搜索参数只接受query、limit、offset、family、title');
      requireText(input.query, '设定查询');
      return lookup.search(input.query, pageLimit(input.limit), directoryOptions(input), execution);
    },
  }), [LIST_SETTINGS_TOOL]: Object.freeze({
    description: '不知道名称时，按作者顺序浏览公开设定目录；family=rules浏览规则候选，title筛原标题。用nextOffset继续。',
    parameters: freeze({ type: 'object', properties: { limit: limitParameter, ...parameters,
      ...(plan?.autonomous && { categoriesOnly: { type: 'boolean', description: '列直属分类和子树条数，传categoryPath下钻，每页最多32类' } }) }, additionalProperties: false }),
    execute(input, execution) {
      checkDirectory(execution);
      if (!object(input) || Object.keys(input).some(key => !['offset', 'limit', 'family', 'title', ...Object.keys(category)].includes(key) &&
        !(plan?.autonomous && key === 'categoriesOnly' && typeof input.categoriesOnly === 'boolean')))
        throw failure('SETTING_INPUT', '浏览参数只接受offset、limit、family、title');
      const options = directoryOptions(input);
      if (input.categoriesOnly) options.categoriesOnly = true;
      return lookup.list(options.offset, pageLimit(input.limit), options, execution);
    },
  }), [GREP_SETTINGS_TOOL]: Object.freeze({
    description: `已知原文用词时搜索正文；默认字面匹配，regex=true使用正则。text是全文，snippet只供定位，按需用${READ_SETTING_TOOL}按id读取。`,
    parameters: freeze({ type: 'object', properties: { query: { type: 'string', description: '作者原文中的词句；regex=true时填写正则表达式' },
      regex: { type: 'boolean' }, caseSensitive: { type: 'boolean', description: '是否区分大小写，默认false' },
      limit: limitParameter, ...parameters }, required: ['query'], additionalProperties: false }),
    execute(input, execution) {
      checkDirectory(execution);
      if (!object(input) || Object.keys(input).some(key => !['query', 'regex', 'caseSensitive', 'limit', 'offset', 'family', 'title', ...Object.keys(category)].includes(key)) || !Object.hasOwn(input, 'query'))
        throw failure('SETTING_INPUT', '正文检索参数只接受query、regex、caseSensitive、limit、offset、family、title');
      requireText(input.query, '正文查询');
      for (const key of ['regex', 'caseSensitive']) if (input[key] !== undefined && typeof input[key] !== 'boolean')
        throw failure('SETTING_INPUT', `${key}须为布尔值`);
      return lookup.grep(input.query, { ...input, limit: pageLimit(input.limit), ...directoryOptions(input) }, execution);
    },
  }) } : {}) });
  const book = pack.stCompatibility?.worldbook;
  const ordinary = pack.cardOrigin?.family === 'legacy-st' && !book?.groupIsCategory;
  const classified = pack.cardOrigin?.family === 'legacy-workshop' && book?.groupIsCategory;
  if (book && (ordinary || classified) && !pack.workshopSemantics?.enabled) {
    bindSettingReferenceReader(tools[READ_SETTING_TOOL].parameters, { pack, book, readableEntry, check: checkDirectory,
      titleReferences: ordinary,
      actionReference: plan?.actionReference,
      supplied: id => plan ? plan.alreadyInjected(id) : injected.has(id) });
  }
  return tools;
}
