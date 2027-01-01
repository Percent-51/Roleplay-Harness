import { isDeepStrictEqual } from 'node:util';
import { ACTION_COST_RULE, CHECK_NARRATION_RULE, PENDING_ACTION_RULE, PANEL_SUBMISSION_RULE } from './action-sources.mjs';
import { clone, failure } from './protocol.mjs';
import { projectWriterImageRequest } from './writer-image-projection.mjs';
import { promptJson } from '../prompt-cache/prompt-json.mjs';
import { resolveProviderQuirks } from '../prompt-cache/provider-quirks.mjs';
import { USE_PLAY_SKILL_TOOL } from './play-skill-tools.mjs';
import { isSceneContinuation } from './writer-output-contract.mjs';
import { createToolCircuit } from '../dsh-harness/tool-circuit.mjs';
import { SEARCH_HISTORY_TOOL, historyContinuationOf } from './history-search-tool.mjs';
import { READ_SETTING_TOOL } from './setting-tools.mjs';
import { READ_TOOL_RESULT_TOOL, deliveredPageLength, settingReadKey, settingReceiptSlots } from './tool-result-pruner.mjs';

const DEFAULT_ROUNDS = 12;
const points = text => Array.from(text).length;
const encodedLength = text => points(JSON.stringify(text)) - 2;

// A host can copy the writer request before handing it to either driver.
// Only the completion of the actual retry carries this mark back to the engine.
export const emptyWriterRetryDone = Symbol('empty writer retry');

export function emptyWriterRetryRequest(packet) {
  const quirks = resolveProviderQuirks(packet.modelSelection);
  const content = quirks.omitToolChoiceNoneOnFinalRound
    ? `${quirks.finalRoundSystemGate}\n上一轮未输出剧情正文。请直接根据已有上下文与工具结果输出本回合完整剧情正文并正常结束。`
    : '上一轮未输出剧情正文。请不要再调用任何工具，直接根据已有上下文与工具结果输出本回合完整剧情正文并正常结束。';
  const retry = { ...packet, messages: [...clone(packet.messages), { role: 'system', content }] };
  if (quirks.omitToolChoiceNoneOnFinalRound) delete retry.toolChoice;
  else retry.toolChoice = 'none';
  return retry;
}

// Only a trusted setting execution can introduce an original. The same body
// under a different ID shares one high-water mark. Offsets in tool-result
// pages count escaped JSON code points, not message or entry characters.
function createReadProgress() {
  const bodies = new Map(), originals = new Map(), handles = new Map();
  const prefixes = new Set();
  function setting({ record, result, msg }, wire) {
    const items = result.items ?? [result];
    const visible = wire.items ?? wire.byRequest ?? [wire];
    const slots = result.items ? settingReceiptSlots(result) : [{ offset: 0 }];
    const ranges = [], starts = new Map([[0, 0]]);
    let unitOffset = result.items ? '{"items":['.length : 0;
    let advanced = items.length > 0;
    for (const [i, item] of items.entries()) {
      const offset = slots[i].offset;
      if (offset !== undefined) starts.set(offset, unitOffset);
      unitOffset += JSON.stringify(item).length + 1;
      if (!record.reads.has(item.id) || !item.text?.trim()) { advanced = false; continue; }
      const prior = handles.get(record.input.handle);
      const body = prior?.body ?? item.text;
      const base = prior?.end ?? 0;
      // Compute the text field address from the serialized fields before it.
      let start = offset + '{"text":"'.length;
      for (const key of Object.keys(item)) {
        if (key === 'text') break;
        start += points(JSON.stringify({ [key]: item[key] })) - 1;
      }
      ranges.push({ body, base, start, end: start + encodedLength(item.text) });
      const part = visible[i];
      if (!part?.text || part.id !== item.id || !item.text.startsWith(part.text)) { advanced = false; continue; }
      const end = base + encodedLength(part.text);
      const seen = bodies.get(body) ?? 0;
      if (base !== seen || end <= seen || (record.input.handle && prior?.next !== record.input.offset)) advanced = false;
      if (!base && part.truncated) {
        if ([...prefixes].some(text => text.startsWith(part.text))) advanced = false;
        prefixes.add(part.text);
      }
      bodies.set(body, Math.max(seen, end));
      if (part.handle && part.truncated) handles.set(part.handle, { body, end, next: part.nextOffset });
    }
    if (ranges.length) originals.set(record.projection.receipt?.id ?? record.view.address ?? msg.tool_call_id,
      { starts, ranges, raw: JSON.stringify(result) });
    return advanced;
  }
  function page(record, wire) {
    const original = originals.get(wire.id ?? wire.toolCallId);
    if (!record.commitPage || !original || !wire.content || !original.starts.has(wire.offset)) return false;
    const index = original.starts.get(wire.offset);
    if (!original.raw.startsWith(wire.content, index)) return false;
    const end = wire.offset + points(wire.content);
    original.starts.delete(wire.offset);
    if (end === wire.next_offset) original.starts.set(end, index + wire.content.length);
    let advanced = false;
    for (const range of original.ranges) {
      const from = Math.max(range.start, wire.offset), to = Math.min(range.end, end);
      if (from >= to) continue;
      const seen = bodies.get(range.body) ?? 0;
      const next = range.base + to - range.start;
      if (range.base + from - range.start <= seen && next > seen) {
        bodies.set(range.body, next);
        advanced = true;
      }
    }
    return advanced;
  }
  return current => {
    let allNew = current.length > 0;
    for (const receipt of current) {
      const wire = JSON.parse(receipt.msg.content);
      if (wire.isError || wire.error) { allNew = false; continue; }
      const fresh = receipt.record.name === READ_TOOL_RESULT_TOOL
        ? page(receipt.record, wire) : setting(receipt, wire);
      if (!fresh) allNew = false;
    }
    return allNew;
  };
}

// Equal pages can lead down different paths. Only the same reader can
// establish that distinction, and each remaining sequence counts once.
function historyRepeats() {
  let reader;
  const continuations = [];
  return (repeated, next) => {
    if (!repeated || !next || reader !== next.reader) continuations.length = 0;
    reader = next?.reader;
    if (!next) return repeated;
    if (continuations.some(floors => isDeepStrictEqual(floors, next.floors))) return true;
    continuations.push(next.floors);
    return repeated && continuations.length === 1;
  };
}

// A page of a ranked directory can shrink after sibling tools are priced.
// Compare only the unseen IDs in that reader's existing order, not the filter text.
function directoryRepeats() {
  const lastByTool = new Map();
  return (record, content) => {
    const { directoryTool, order, directoryCheck: { repeated, known } } = record;
    const { items, offset, total, nextOffset } = JSON.parse(content);
    const rows = order.rows();
    if (!items?.length || offset !== order.full.offset || total !== rows.length ||
        nextOffset !== (offset + items.length < total ? offset + items.length : null) ||
        !items.every((item, i) => item.id === rows[offset + i]?.id)) {
      lastByTool.delete(directoryTool);
      return repeated || known;
    }
    const last = lastByTool.get(directoryTool);
    if (last?.reader !== order.reader || last.content !== content) {
      lastByTool.set(directoryTool, { reader: order.reader, content, orders: [rows] });
      return repeated || known;
    }
    if (known || nextOffset === null) return true;
    for (const prior of last.orders) {
      let i = nextOffset;
      while (i < total && rows[i].id === prior[i].id) i++;
      if (i === total) return true;
    }
    last.orders.push(rows);
    return false;
  };
}

// Both adapters count the batch once, after projection. Physical round numbers
// remain untouched for usage, tracing and the explicit hard cap.
export function createWriterRounds(maxToolRounds) {
  const advancing = createReadProgress();
  const repeatedHistory = historyRepeats();
  const repeatedDirectory = directoryRepeats();
  let lastHistoryPage;
  const recovered = new Set();
  let charged = 0, resumedRound = -1, repeatedRound = -1;

  function recoveryPage(current) {
    if (current.length !== 1) return;
    const { record, msg, result } = current[0];
    const id = record.input.title === undefined ? record.input.id : result.id;
    if (!record.recovery || !record.reads.has(id) || recovered.has(id)) return;
    const page = JSON.parse(msg.content);
    if (page.id === id && page.truncated && page.handle && page.offset === 0 && page.text &&
        page.nextOffset === points(page.text) && page.nextOffset < page.totalCharacters) return id;
  }
  return {
    async prepare(request, messages, tools, round, stopped, delivery) {
      const options = { toolChoice: stopped ? 'none' : request.toolChoice, modelSelection: request.modelSelection,
        continuation: request.continuation, inputIntent: request.inputIntent, imageSource: request };
      const build = () => toolRoundRequest(messages, tools, round, maxToolRounds, { ...options, charged });
      const packet = { ...request, ...build() };
      if (stopped) packet.tools = [];
      if (resolveProviderQuirks(request.modelSelection).omitToolChoiceNoneOnFinalRound && packet.toolChoice === 'none') delete packet.toolChoice;
      const decision = await delivery.prepare(packet, (current, batch = current) => {
        if (!round) return false;
        const calls = messages.findLast(m => m.role === 'assistant' && m.tool_calls?.length)?.tool_calls ?? [];
        if (stopped) {
          const room = maxToolRounds === undefined ? charged + 1 < DEFAULT_ROUNDS : round < maxToolRounds;
          if (room && request.toolChoice !== 'none' && calls.length === 1 && recoveryPage(current)) return 'reproject';
          return false;
        }
        // Keep setting progress separate from the complete priced batch.
        // Even when a sibling advanced, remember the page actually shown.
        let covered = batch.length > 0 && batch.length === calls.length;
        // Deferring a directory must not erase a sibling's ordinary stop decision.
        const deferred = batch.some(({ record }) => record.directoryCheck);
        for (const { record, msg } of batch) {
          const alreadySeen = deferred && record.repeated;
          if (record.name === SEARCH_HISTORY_TOOL) {
            const next = record.historyContinuation?.(msg.content === record.historyReceipt?.content
              ? undefined : JSON.parse(msg.content));
            const repeated = repeatedHistory(!!next && lastHistoryPage === msg.content, next);
            lastHistoryPage = next && msg.content;
            if (!repeated && !alreadySeen) covered = false;
          } else if (record.directoryCheck) {
            if (!repeatedDirectory(record, msg.content)) covered = false;
          } else if (!alreadySeen && !record.range?.covered(deliveredPageLength(JSON.parse(msg.content), record.input))) covered = false;
        }
        if (covered) {
          // Removing declarations may buy more space. Never enlarge these pages
          // after deciding that the projected batch contains no new text.
          for (const { record, msg } of batch) record.finalPage = msg.content;
          repeatedRound = round;
          return 'reproject';
        }
        if (maxToolRounds !== undefined) return false;
        if (advancing(current) && calls.length === current.length && !current.some(({ record }) => record.recovery)) return false;
        charged++;
        if (!tools.length) return false;
        // Replace only our own tail, preserving actual delivered messages and any directory reduction.
        const next = build();
        packet.messages[packet.messages.length - 1] = next.messages.at(-1);
        if (charged < DEFAULT_ROUNDS) return false;
        packet.tools = next.tools;
        if (next.toolChoice !== undefined) packet.toolChoice = next.toolChoice;
        else delete packet.toolChoice;
        return true;
      }, round === 0 ? request.tools?.[READ_SETTING_TOOL]?.parameters : undefined);
      if (decision === 'reproject') {
        if (repeatedRound === round) {
          options.toolChoice = 'none';
          const final = { ...request, ...build(), tools: [] };
          if (resolveProviderQuirks(request.modelSelection).omitToolChoiceNoneOnFinalRound) delete final.toolChoice;
          await delivery.prepare(final);
          return final;
        }
        // Test the stopped frame first: declaring tools must not by itself
        // manufacture a missing page. Charge the recovery like an ordinary call.
        const retry = toolRoundRequest(messages, tools, round, maxToolRounds, {
          ...options, toolChoice: request.toolChoice, charged: charged + 1,
        });
        const resumed = { ...request, ...retry };
        let id;
        const result = await delivery.prepare(resumed, current => {
          id = recoveryPage(current);
          if (!id) return 'reproject';
          advancing(current);
          return false;
        });
        if (result !== 'reproject') {
          recovered.add(id);
          resumedRound = round;
          charged++;
          return resumed;
        }
        // A changed projection no longer needs a continuation. Commit the stop.
        const final = { ...request, ...build(), tools: [] };
        if (resolveProviderQuirks(request.modelSelection).omitToolChoiceNoneOnFinalRound) delete final.toolChoice;
        await delivery.prepare(final);
        return final;
      }
      return packet;
    },
    check(round, stopped) {
      if (round === repeatedRound || (stopped && resumedRound !== round) || (maxToolRounds === undefined ? charged >= DEFAULT_ROUNDS : round >= maxToolRounds))
        throw failure('MODEL_TOOL_LIMIT', '工具轮次用尽：已完成' + round + '批查阅');
    },
  };
}

// Retain permission/error handling in the shared circuit. A new transport ID or
// another JSON envelope around a delivered page does not advance a lookup.
export function createReadingCircuit() {
  const observe = createToolCircuit(), pages = new Set(), reads = new Map(), ranges = new Map();
  const repeatedHistory = historyRepeats();
  return (name, input, result, receiptId, delivery) => {
    // Different failed titles are different targets. Successful aliases share the original ID.
    const target = name === READ_SETTING_TOOL && typeof input?.title === 'string'
      ? { id: result?.id ?? ['title', input.title] } : input;
    const repeated = observe(name, target, result);
    if (result?.isError || result?.error || result?.ok === false) return false;
    if (name === SEARCH_HISTORY_TOOL) {
      // The shared circuit compares the current page. Only equal pages from
      // the same lookup source can earn a continuation for a different tail.
      const next = historyContinuationOf(result);
      // Reuse the original floor order unless the priced page changed.
      delivery?.onHistoryContinuation?.(page => page ? historyContinuationOf(result, page) : next);
      const seen = repeatedHistory(repeated, next);
      if (seen) delivery?.onRepeat?.();
      return seen;
    }
    if (name === READ_TOOL_RESULT_TOOL) {
      const source = result.id ?? result.toolCallId ?? input.id;
      const nested = pages.has(source);
      if (receiptId) pages.add(receiptId);
      if (nested) {
        delivery?.onRange({ covered: () => true });
        return true;
      }
      if (typeof result.content !== 'string' || !Number.isSafeInteger(result.offset)) return false;
      const start = result.offset, length = deliveredPageLength(result, input);
      const range = {
        covered: count => !count || ranges.get(source)?.some(([a, b]) => a <= start && b >= start + count) === true,
        commit(count) {
          if (!count) return;
          // The stored intervals are disjoint and non-adjacent. Only merge
          // ranges touching the delivered prefix, never an unread gap.
          let left = start, right = start + count;
          const rest = [];
          for (const [a, b] of ranges.get(source) ?? []) {
            if (b < left || right < a) rest.push([a, b]);
            else { left = Math.min(left, a); right = Math.max(right, b); }
          }
          ranges.set(source, [...rest, [left, right]]);
        },
      };
      const known = range.covered(length);
      if (delivery) delivery.onRange(range);
      else if (!known) range.commit(length);
      return known;
    }
    const key = settingReadKey(name, target);
    if (!key) return repeated;
    let normalized = result;
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      const { toolCallId: _toolCallId, callId: _callId, ...payload } = result;
      normalized = payload;
    }
    const seen = reads.get(key) ?? [];
    const known = seen.some(previous => isDeepStrictEqual(previous, normalized));
    if (!known) {
      seen.push(structuredClone(normalized));
      reads.set(key, seen);
    }
    if (delivery?.deferDirectory?.(result, repeated, known)) return false;
    if (repeated || known) delivery?.onRepeat?.();
    return repeated || known;
  };
}

function currentPlayerInput(messages) {
  // Compatibility prompts may end with an author-supplied user-role entry. That is never player consent.
  const current = messages.find(row => row.id === 'current-input' && row.role === 'user');
  if (current) return typeof current.content === 'string' ? current.content : '';
  if (messages.some(row => row.kind === 'writer-context')) return ''; // trigger-only
  const latest = messages.findLast(row => row.role === 'user' && row.kind !== 'writer-control' && !row.worldbookEntryId && !row.worldbookEntryIds);
  if (typeof latest?.content !== 'string') return '';
  if (latest.content.includes('{')) {
    try { return promptJson(latest.content, value => typeof value.input === 'string').value.input; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  return latest.content;
}

function turnGuidance(messages, round, { continuation, inputIntent }) {
  const playerInput = continuation || inputIntent?.triggerOnly || inputIntent?.transformed ? '' : currentPlayerInput(messages);
  const sceneOnly = continuation || (inputIntent ? inputIntent.triggerOnly || inputIntent.sceneOnly
    : !playerInput || isSceneContinuation(playerInput));
  // This is a host marker, not text from a card, a player or a tool result.
  const nativeAction = !sceneOnly && playerInput && messages.some(row => row.role === 'user' && row.nativeWriterTail === 'directory');
  const facts = nativeAction
    ? '事实边界：目录ID、标题、摘要只指路。依原文和本支经历认清所指，称呼不符可澄清。按先后核实变更，不能只凭新说法。问句的假设、猜测和备选情节不改写往事。数量、编号、布局和现状无据留白。'
    : '事实边界：只使用已供给的事实，未供给或未读到的事实不编造，保留未知。目录ID、标题和摘要只是查阅线索，不是原文事实；数量、编号、地点布局、物品现状和已发生事件须有已供给原文或历史依据，不把猜测写成确认事实。';
  const interaction = nativeAction ? [
    '核对原规对谁、何时、在什么条件下生效。条件不够先停。提议不算获准，询问不算承诺。破例照实记，不改通则。人物可直答、隐瞒或沉默；按作者要求保密，不写查阅过程。',
    '顺原意接戏，不代玩家决定或接受新代价。私话只给受话人听。',
  ] : [
    '接住玩家的提问，遵守作者明确的互动规则。人物愿答就直说，也能隐瞒或沉默；不泄露作者规定不得公开的内容，不把查阅过程写成答复。',
    '顺着原意接动作和对白，不替玩家另作决定。私下的交代只给受话人听。',
  ];
  const rules = [
    facts,
    ...(sceneOnly ? [continuation ? '只续接上段断句，不重新执行玩家输入。'
      : '让人物或环境接戏，遵守玩家先前的更正。人物问玩家的问题仍由玩家作答，不拿备选回复替玩家答话或做决定。'] : [
      ...(round > 0 ? ['查阅回执已经返回，只供幕后核实，不赋予人物新见闻。'] : []),
      ...interaction,
    ]),
  ];
  return { rules, echo: sceneOnly ? '' : playerInput, nativeAction };
}

// Only fixed instructions follow the writer into an additional read. Player
// text, panel rules and cacheable history do not fund a larger search result.
export function readFollowupRules(request) {
  if (request.toolChoice === 'none' || !request.tools.some(tool => tool.function?.name === READ_SETTING_TOOL)) return '';
  return turnGuidance(request.messages, 1, request).rules.join('\n');
}

/** Tell the model the existing execution budget before it can request another batch. */
export function toolRoundRequest(messages, tools, round, maxToolRounds, { toolChoice, modelSelection, continuation, inputIntent, charged = round, imageSource } = {}) {
  if (!tools.length) return projectWriterImageRequest({ messages: clone(messages), tools: [] }, imageSource);
  const hasSkills = tools.some(tool => tool.function?.name === USE_PLAY_SKILL_TOOL);
  // The same fixed declaration applies before and after the first tool batch.
  const limit = maxToolRounds ?? DEFAULT_ROUNDS;
  const used = maxToolRounds === undefined ? charged : round;
  const remaining = toolChoice === 'none' ? 0 : limit - used;
  const quirks = resolveProviderQuirks(modelSelection);
  const omitToolChoiceNone = remaining <= 0 && quirks.omitToolChoiceNoneOnFinalRound;
  const readPurpose = hasSkills ? '仅查阅完成当前玩家回合所需的设定、记忆或Skill方法' : '仅查询完成当前玩家回合所需设定';
  // Keep messages[0] 100% static across tool rounds so DeepSeek/OpenAI/Anthropic KV prefix cache stays warm.
  const staticInstruction = `本轮工具预算：常规额度${limit}批；同一次回复里的多个工具调用计一批。${readPurpose}，不重复已读内容；独立缺口在同一批查清。当前原文、状态与已给规则足以接戏就直接写，不为背景词逐一搜书。仅在新线索确实影响本轮且仍缺依据时继续查询。查阅后直接完成正文，工具结果不是新的玩家行动。`;
  const dynamicBudget = remaining > 0
    ? `当前剩余工具预算：还可调用${remaining}批。` + (maxToolRounds === undefined ? '整批读到新设定正文或连续补读原文不扣此额度。' : '')
    : omitToolChoiceNone
      ? `${quirks.finalRoundSystemGate}\n根据已收到的工具结果和上下文完成正文并正常结束，不再发起工具调用；尚未查明的设定保留未知，不编造，不把查阅过程或预算说明写进正文。`
      : '工具轮次用尽：本轮工具预算已用完，当前请求禁止再调用工具。根据已收到的工具结果和上下文完成正文并正常结束，不再发起工具调用；尚未查明的设定保留未知，不编造，不把查阅过程或预算说明写进正文。';
  const projected = clone(messages), system = projected.find(message => message.role === 'system');
  if (system) {
    if (!system.content.includes(staticInstruction)) system.content += '\n' + staticInstruction;
  } else projected.unshift({ role: 'system', content: staticInstruction });
  const { rules, echo, nativeAction } = turnGuidance(messages, round, { continuation, inputIntent });
  // A player may be asking about an event that never happened. Attribute the
  // request before checking the evidence, including after a tool reply.
  const guard = [
    dynamicBudget,
    ...(nativeAction ? ['本轮玩家原意（指引，不证明往事）：' + JSON.stringify(echo)] : []),
    ...rules,
    ...(!nativeAction && echo ? ['本轮玩家原意（供核对，不必复述）：' + JSON.stringify(echo)] : []),
    ...(!continuation && (inputIntent?.previousPanel || inputIntent?.panelSubmitted) ? [
      inputIntent.panelSubmitted ? PANEL_SUBMISSION_RULE : PENDING_ACTION_RULE,
      ACTION_COST_RULE, CHECK_NARRATION_RULE,
      '先按 authoritativeState 和作者规则核对本次尝试的执行资格，再叙述结果。若已有确证，面板锁定的检定只决定执行时的结果，不额外授予时机、距离或资源。',
      '按先后逐项核对需要什么、现在还剩多少。若第一步就缺条件，停在意图和眼前阻碍，后续位置、接触和成效都未发生；即使面板显示成功也不能先写成再交给后台找补。保留原判定，不重掷、不预扣、不代排。',
      '仅在作者规定的转换条件确已满足时，先写清阶段交接、其他参与者反应和实际恢复，再写可执行部分。单凭换楼、余额为零或预判成功不能推定阶段更替。',
    ] : []),
  ].join('\n');
  // On the opening tool frame keep an author's closing system entry in place,
  // without moving any trace index. A user-role example never closes the guard.
  const last = projected.at(-1);
  const scene = round === 0 && remaining > 0 && !continuation && last?.role === 'system' &&
    last.kind === 'worldbook' && last.source === 'author-rule' &&
    projected.find(row => row.kind === 'writer-context' && row.role === 'system');
  if (scene) scene.content += '\n' + guard;
  else projected.push({ role: 'system', content: guard });
  return projectWriterImageRequest({
    messages: projected,
    tools: used >= limit && tools.some(t => t.function?.name === READ_TOOL_RESULT_TOOL) ? [] : tools,
    ...(remaining > 0 || omitToolChoiceNone ? {} : { toolChoice: 'none' }),
  }, imageSource);
}
