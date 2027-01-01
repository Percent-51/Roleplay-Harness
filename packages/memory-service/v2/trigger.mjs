import { memoryV2Error } from './scope.mjs';

const intents = new Set(['auto', 'none', 'current', 'exact-quote', 'past-detail', 'identity-trace', 'context-search']);
const support = new Set(['unknown', 'insufficient', 'sufficient']);

// Finite past-reference/question cues, not learned facts, time windows or entity identities.
const pastReference = /(?:当时|以前|上次|最初|之前|此前|早先|前面|从前|初次|最开始|一开始)/u;
const pastSpeech = /(?:说过|讲过|谈到|谈过|聊过|答应过?|承诺过?|提到)/u;
const questionTail = /(?:什么|哪(?:个|件|条|种)[^，,]{0,12}|怎么(?:说|讲)(?:的)?)(?:来着|呢|吗|呀|啊|了|的)?[”’"']?$/u;
const recallBackReference = /^(?:(?:你|您|我|他|她|我们)?(?:还|可否|能否|能)?记得|(?:现在)?(?:请)?(?:帮我)?回忆|(?:现在)?(?:请)?帮我回忆)/u;
const temporalFrame = /^(?:在)?(?:当时|以前|上次|最初|之前|此前|早先|前面|从前|初次(?:交谈|见面)?|最开始|一开始)(?:的时候|交谈时|见面时|时)?$/u;
const speechBackReference = next => {
  if (!next || !recallBackReference.test(next) || !questionTail.test(next)) return false;
  // “现在” may modify the recall command, never its current speech/content target.
  const target = next.replace(/^(?:现在)?(?:请)?(?:帮我)?回忆/u, '')
    .replace(/^(?:你|您|我|他|她|我们)?(?:还|可否|能否|能)?记得/u, '');
  return !/(?:今天|此刻|目前|现在)/u.test(target)
    && /(?:怎么(?:说|讲)|(?:说|讲|答应|承诺).{0,8}(?:什么|哪))[^，,]*$/u.test(target);
};
/** Shared syntax only; it never supplies a speaker or recipient identity. */
export function isMemoryPlayerQuestionPrefix(prefix) {
  return /(?:^|[。！？!?；;\n])\s*我(?:问|问她|问他|问道)\s*[：:]?\s*$/u.test(prefix);
}
function unquotedQuestion(query) {
  return query.replace(/“([^”]*)”|‘([^’]*)’|"([^"]*)"|'([^']*)'/gu, (all, ...args) => {
    const content = args.slice(0, 4).find(value => value !== undefined), offset = args[4];
    // A player's actual question may be written as 我问：“…”. Reported dialogue is not the task.
    const prefix = query.slice(0, offset);
    return isMemoryPlayerQuestionPrefix(prefix)
      || !prefix.trim() && !query.slice(offset + all.length).trim() ? content : ' ';
  });
}
// Eligibility uses the player's task, not a quoted request made by someone else.
// Exclusions concern requested recall, never the truth/polarity of saved sources.
function autoTaskText(query) {
  return unquotedQuestion(query).replace(/([^。！？!?；;\n]+)([。！？!?；;\n]|$)/gu, (all, sentence, ending) => {
    const conditional = /(?:如果|假如|假设|要是|倘若).{0,60}(?:就|那么|的话)/u.test(sentence);
    let inCondition = false;
    return sentence.split(/[，,]/u).map(clause => {
      if (conditional && /(?:如果|假如|假设|要是|倘若)/u.test(clause)) inCondition = true;
      else if (/^\s*(?:另外|另问|另请|此外|现在请|再请)/u.test(clause)) inCondition = false;
      if (inCondition) return ' ';
      const denied = /(?:不要|别|不再|不需要|不必|无需|不用|不想)(?:.{0,4}|(?:\s|逐字|一字不差|地|再|帮我|替我|给我|去|继续|重新|特意|专门|现在){0,4})(?:回忆|记得|追溯|引用|复述)|(?:不是|并非).{0,8}(?:让|要|请).{0,8}(?:回忆|记得|追溯|引用|复述)/u.test(clause);
      if (denied) return ' ';
      const declinedDiscussion = /^\s*(?:我|你|您)?(?:不继续|不再|不用|无需|不必|不需要|不想|不要|别)(?:解释|讨论)/u.test(clause);
      // Declining an explanation does not decline a separately stated recall task.
      const continuation = declinedDiscussion
        ? clause.search(/(?:只需|只想|请)(?:逐字|一字不差)?(?:引用|复述|回忆|追溯|知道|确认|了解)/u) : -1;
      return declinedDiscussion ? continuation < 0 ? ' ' : clause.slice(continuation) : clause;
    }).join('，') + ending;
  });
}
function naturalPastNeed(query) {
  for (const match of unquotedQuestion(query).matchAll(/([^。！？!?；;\n]+)([。！？!?；;\n]|$)/gu)) {
    const clause = match[1], ending = match[2];
    // Preserve speech-act evidence: an indirect wh-word inside a statement is not a question.
    if (!/[？?]/u.test(ending) && !/(?:请.{0,12}回忆|还记得|帮我回忆|我(?:现在)?想知道.{0,12}(?:之前|以前|当时|前面|此前))/u.test(clause)) continue;
    if (/不关心|先不提|(?:不要|别|不再|不需要|不必|无需|不用|不想).{0,4}(?:回忆|记得|追溯)/u.test(clause)
      || /(?:如果|假如|假设).{0,60}(?:就|那么|的话)/u.test(clause)) continue;
    const parts = clause.split(/[，,]/u).map(part => part.trim());
    for (const [index, part] of parts.entries()) {
      const at = part.search(pastReference), framed = index > 0 && temporalFrame.test(parts[index - 1]);
      if (at < 0 && !framed) continue;
      const segment = at < 0 ? part : part.slice(at);
      // A later current action/question must not borrow this part's earlier time marker.
      if (/现在|今天|此刻/u.test(segment)) continue;
      if (/^[^，,]{0,24}(?:怎么称呼(?:我|你|他|她)?|叫什么|什么名字|什么名号)(?:来着|呢|吗|了)?$/u.test(segment)) return 'identity-trace';
      const speechAt = segment.search(pastSpeech), next = parts[index + 1];
      const ask = questionTail.test(segment) || /(?:聊过|谈到|谈过)[^，,]{1,40}吗$/u.test(segment)
        || speechBackReference(next);
      if (speechAt >= 0 && ask) return 'past-detail';
      if (/^[^，,]{0,24}(?:在哪(?:里|儿)|在什么地方|去过哪里|停在哪(?:里|儿)|等候在哪(?:里|儿))(?:工作|等候|停留|来着|呢|吗)?$/u.test(segment))
        return 'past-detail';
    }
  }
  return null;
}

/** Cheap eligibility policy, not a claim that the baseline forgot something. */
export function decideMemoryRecall({ query, intent = 'auto', baselineSupport = 'unknown' } = {}) {
  if (typeof query !== 'string' || !query.trim() || !intents.has(intent) || !support.has(baselineSupport)) {
    throw memoryV2Error('MEMORY_V2_TRIGGER', '需要明确问题、合法回忆意图及原版证据状态');
  }
  const skip = reason => ({ recall: false, reason, trigger: null });
  if (intent === 'none' || intent === 'current') return skip('current-context-task');
  if (baselineSupport === 'sufficient') return skip('baseline-sufficient');
  if (intent === 'context-search') return { recall: true, reason: 'model-context-query',
    trigger: { kind: intent, source: 'host-admitted-model-query' } };
  if (intent !== 'auto') return { recall: true, reason: 'explicit-memory-need',
    trigger: { kind: intent, source: 'trusted-host-intent' } };
  const checks = [
    ['exact-quote', /原话|原句|逐字|一字不差|当时.{0,12}怎么说|quote (?:exactly|verbatim)|exact (?:quote|wording)/iu],
    ['identity-trace', /原来叫|旧称|改名前|更名之前|曾用名|formerly (?:called|named)/iu],
    ['past-detail', /(?:当时|以前|上次|很久以前|最初).{0,18}(?:说过|讲过|答应|发生|记得|提到)|(?:记得|回忆|追溯).{0,12}(?:当时|以前|上次|最初)|what did .{0,24}(?:say|promise) (?:before|earlier)/iu],
  ];
  const taskText = autoTaskText(query);
  for (const [kind, expression] of checks) {
    if (expression.test(taskText)) return { recall: true, reason: 'literal-memory-cue',
      trigger: { kind, source: 'literal-query-cue' } };
  }
  // Preserve punctuation and cross-comma history frames for natural questions.
  const naturalKind = naturalPastNeed(taskText);
  if (naturalKind) return { recall: true, reason: 'literal-memory-cue',
    trigger: { kind: naturalKind, source: 'literal-query-cue' } };
  return skip('no-specific-memory-need');
}
