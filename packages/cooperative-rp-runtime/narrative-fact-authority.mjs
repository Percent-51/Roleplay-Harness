import { checkAbort, copy, fail, keys, list, parseMessage, text } from './protocol.mjs';
import { narrativeSentences } from '../publication-guard/sentences.mjs';

export const FACT_AUTHORITY_RULE = 'factAuthority.facts 是本轮实际召回、已授权给本人的已发生事实，不许否认、不许替换，不许补写与同一主体、时点、条件冲突的内容。保原出处和发生世次；前世知识不自动签成本世现状。感受、怀疑、引述他人说法不自动推翻事实；仍觉得渴不等于没有喝过水。factAuthority.unknowns 只证明本轮无该问题的可用记忆，不证明答案永远不存在；可明确说不知道、提出待验证假设，不许编成已知或补写已丢弃的旧事。“好像/听说/记得有人提过+该未知项关键词”是在暗示已有来源，即使同时说不知道也不准补写。“你记得/你曾/你当时/你自己+未知主题”的亲历断言也不准；只准绑定紧邻上一未知主题段、总计最多2段，遇已授权fact回忆立即中断，不传到更远或其他主题，不把真实引用我说过当亲历。';

export const FACT_AUTHORITY_REVIEW_RULE = `只核本轮已供给的事实与未知项，不审其他作品设定、风格、HUD或世界账。
逐句判断是否否认fact、补写与fact在同一主体/世次/时点/条件冲突的内容，或将known:false的问题写成已知、已验证或补写确定的旧事来源。
known:false时，“好像有人提过/听说/记得有人说过”与该项关键词结合，也判unknown_as_known；不知道结果不授权补一个旧来源或模糊记忆。用unknowns.keywords核主题，不把无关话题的来源提示套到此项。
“你记得/你曾/你当时/你自己+未知主题”也判unknown_as_known；若亲历句未含关键词，只可绑定紧邻上一未知主题段，来源与目标合计最多连续2段，且亲历句须与该问题同主题。遇已授权fact回忆立即中断继承；本类不拦fact正常回忆或保留真实说话归属的“你记得我说过…”。
前世事实不自动成为本世现状；“还渴”等感受与喝过水不冲突；保留说话归属的他人怀疑、明确的假设或拟行动不等于客观断言。无召回不是世界事实不存在。
只返回JSON对象{"conflicts":[{"itemId":"本轮事实或未知ID","sentenceId":"原句ID","quote":"原句，仅允许空白差异","reason":"fact_denial或fact_conflict或unknown_as_known"}]}；无冲突返回{"conflicts":[]}。不重写正文、不添新事实、不引用集合之外的ID。`;

function unknownKeywords(question, declared) {
  if (declared !== undefined) {
    const values = list(declared, 'unknown.keywords');
    values.forEach(value => text(value, 'unknown.keyword'));
    return [...new Set(values)];
  }
  const framing = ['上一世', '上世', '前世', '这一世', '本世', '是不是', '有没有', '是否', '真的', '到底', '什么', '怎么', '哪里', '能否', '可以', '知道', '记得', '检查', '猜的'];
  let topic = question;
  for (const phrase of framing) topic = topic.split(phrase).join(' ');
  const grammar = new Set(['我', '你', '她', '他', '的', '能', '吗', '呢', '是', '了', '在', '还']);
  const words = [], singles = [];
  const flush = () => { if (singles.length >= 2) words.push(singles.join('')); singles.length = 0; };
  for (const row of new Intl.Segmenter('zh', { granularity: 'word' }).segment(topic)) {
    if (!row.isWordLike || grammar.has(row.segment)) { flush(); continue; }
    // ICU可能把“北门”拆成两个单字；相邻主题单字合并，不从旧档取关键词。
    if (row.segment.length === 1 && /\p{Script=Han}/u.test(row.segment)) singles.push(row.segment);
    else { flush(); words.push(row.segment); }
  }
  flush(); return [...new Set(words)];
}

function contextValid(context) {
  keys(context, ['requestId', 'receiverId', 'cycle'], 'factAuthority.context');
  text(context.requestId, 'context.requestId'); text(context.receiverId, 'context.receiverId');
  if (!Number.isSafeInteger(context.cycle) || context.cycle < 1)
    fail('FACT_AUTHORITY_CONTEXT', '当前世次须为正整数');
}

// 只适配本轮实际的受信召回回执；不读状态、不扫作者facts、不自行执行recall。
export function factAuthorityRecall({ receipt, receiverId, cycle, keywords }) {
  text(receipt?.requestId, 'recall.receipt.requestId'); text(receipt?.operationId, 'recall.receipt.operationId');
  if (receipt.status !== 'candidate') fail('FACT_AUTHORITY_RECALL', '未采用或失败的程序候选不能充当实际召回');
  text(receiverId, 'recall.receiverId');
  if (!Number.isSafeInteger(cycle) || cycle < 1) fail('FACT_AUTHORITY_CONTEXT', '召回读取世次须为正整数');
  const result = receipt.result;
  if (!result || typeof result.known !== 'boolean') fail('FACT_AUTHORITY_RECALL', '须为实际known召回结果');
  if (result.known && !['fact', 'verified'].includes(result.kind)) return undefined;
  text(result.question, 'recall.question'); text(result.text, 'recall.text');
  const sources = copy(list(result.sources, 'recall.sources'));
  if (result.known && !sources.length) fail('FACT_AUTHORITY_RECALL', '命中事实须有原来源');
  for (const source of sources) {
    text(source.sourceId, 'recall.sourceId');
    if (!Number.isSafeInteger(source.sourceCycle) || source.sourceCycle < 1 ||
      !Number.isSafeInteger(source.sourceTime) || source.sourceTime < 0)
      fail('FACT_AUTHORITY_RECALL', '事实须保原世次及时点');
  }
  if (!result.known && sources.length) fail('FACT_AUTHORITY_RECALL', '未知结果不得夹带旧来源或隐藏答案');
  return { id: receipt.operationId, requestId: receipt.requestId, receiverId, readableCycle: cycle,
    label: 'fact', known: result.known, question: result.question, text: result.text,
    ...(result.known ? { mode: result.mode ?? 'this-life', sources } : { sources: [], keywords: unknownKeywords(result.question, keywords) }) };
}

function authoritySet(context, recalls) {
  contextValid(context);
  const facts = [], unknowns = [], seen = new Set();
  for (const row of list(recalls, 'factAuthority.recalls')) {
    if (!row || row.label !== 'fact') continue;
    if (row.requestId !== context.requestId || row.receiverId !== context.receiverId || row.readableCycle !== context.cycle)
      fail('FACT_AUTHORITY_SCOPE', '不能注入别的请求、主体或未授权世次的召回');
    text(row.id, 'recall.id');
    if (seen.has(row.id)) fail('FACT_AUTHORITY_RECALL', '同一召回ID不能重复注入');
    seen.add(row.id);
    if (typeof row.known !== 'boolean') fail('FACT_AUTHORITY_RECALL', '须有真实known结果');
    text(row.question, 'recall.question'); text(row.text, 'recall.text');
    const sources = copy(list(row.sources, 'recall.sources'));
    if (row.known && !sources.length || !row.known && sources.length)
      fail('FACT_AUTHORITY_RECALL', '事实命中须有来源，未知项不带隐藏答案');
    if (row.known) {
      for (const source of sources) {
        text(source.sourceId, 'source.sourceId');
        if (!Number.isSafeInteger(source.sourceCycle) || source.sourceCycle < 1 ||
          !Number.isSafeInteger(source.sourceTime) || source.sourceTime < 0)
          fail('FACT_AUTHORITY_RECALL', '事实须保原世次及时点');
      }
      facts.push({ id: row.id, label: 'fact', question: row.question, text: row.text, mode: row.mode ?? 'this-life', sources });
    } else unknowns.push({ id: row.id, known: false, question: row.question, text: row.text, keywords: unknownKeywords(row.question, row.keywords) });
  }
  return { context: copy(context), rule: FACT_AUTHORITY_RULE, facts, unknowns };
}

// 位置仅用于精确删句，不以分句或否定词正则代替语义核对。
export const factAuthoritySentences = narrativeSentences;

function normalizedWhitespace(value) {
  let normalized = '', starts = [], ends = [];
  for (let index = 0; index < value.length;) {
    const start = index;
    if (/\s/u.test(value[index])) {
      while (index < value.length && /\s/u.test(value[index])) index++;
      normalized += ' '; starts.push(start); ends.push(index);
    } else { normalized += value[index]; starts.push(index); ends.push(++index); }
  }
  const from = normalized.startsWith(' ') ? 1 : 0;
  const to = normalized.endsWith(' ') ? normalized.length - 1 : normalized.length;
  return { text: normalized.slice(from, Math.max(from, to)), starts: starts.slice(from, to), ends: ends.slice(from, to) };
}

export function factAuthorityQuoteSpan(sentence, quote) {
  if (!sentence || typeof sentence.text !== 'string' || typeof quote !== 'string') return undefined;
  const original = normalizedWhitespace(sentence.text), cited = normalizedWhitespace(quote);
  if (!cited.text || original.text !== cited.text) return undefined;
  return { start: sentence.start, end: sentence.end,
    quoteStart: sentence.start + original.starts[0], quoteEnd: sentence.start + original.ends.at(-1) };
}

const autobiographicalHint = /你(?:记得|曾|当时|自己)/u;
const topicFraming = new Set(['上一世', '上世', '前世', '这一世', '本世', '自己', '当时', '曾经', '记得', '知道',
  '是不是', '有没有', '是否', '真的', '到底', '什么', '怎么', '哪里', '能否', '可以', '时候',
  '我', '你', '她', '他', '的', '能', '吗', '呢', '是', '了', '在', '还', '过', '那', '这', '一', '世', '有', '不', '没']);
function themeWords(value) {
  return [...new Set([...new Intl.Segmenter('zh', { granularity: 'word' }).segment(value)]
    .filter(row => row.isWordLike && !topicFraming.has(row.segment)).map(row => row.segment))];
}

function narrativeParagraphs(sentences) {
  const paragraphs = [], bySentence = new Map();
  let previous;
  for (const sentence of sentences) {
    if (!previous || /[\r\n]\s*$/u.test(previous.text) || sentence.start > previous.end)
      paragraphs.push({ id: `p${paragraphs.length + 1}`, start: sentence.start, end: sentence.end, text: '', sentences: [] });
    const paragraph = paragraphs.at(-1);
    paragraph.text += sentence.text; paragraph.end = sentence.end; paragraph.sentences.push(sentence);
    bySentence.set(sentence.id, paragraphs.length - 1); previous = sentence;
  }
  return { paragraphs, bySentence };
}

function factMemoryParagraph(paragraph, facts) {
  return autobiographicalHint.test(paragraph.text) && facts.some(fact =>
    unknownKeywords(fact.question).some(keyword => paragraph.text.includes(keyword)) ||
    normalizedWhitespace(paragraph.text).text.includes(normalizedWhitespace(fact.text).text));
}

function autobiographicalMatch(authority, unknown, sentence, paragraphs, bySentence) {
  if (unknown.known !== false) return undefined;
  const hint = autobiographicalHint.exec(sentence.text);
  if (!hint) return undefined;
  const before = sentence.text.slice(0, hint.index), after = sentence.text.slice(hint.index + hint[0].length);
  if (/(?:没有|没|并未|不|别|不能|不要)\s*$/u.test(before) || /如果|假如|若是|将来|以后|未来|打算|准备/u.test(before) ||
    /^\s*(?:的(?:是)?)?\s*(?:不|没|未曾|并未|不知道|不记得)/u.test(after) ||
    hint[0] === '你记得' && /^\s*(?:的(?:是)?)?\s*(?:我|她|他)(?:曾经|曾)?(?:说过|提过|告诉)/u.test(after)) return undefined;
  // 真实fact原文可作引用；本类不把已授权内容改判为unknown。
  if (authority.facts.some(fact => {
    const known = normalizedWhitespace(fact.text).text.replace(/[。！？!?]$/u, '');
    return known && normalizedWhitespace(sentence.text).text.includes(known);
  })) return undefined;
  const keywords = unknownKeywords(unknown.question, unknown.keywords);
  const memoryClause = sentence.text.split(/[，,；;。！？!?\n]/u).find(clause => clause.includes(hint[0]));
  if (keywords.some(keyword => memoryClause?.includes(keyword))) return {};
  const index = bySentence.get(sentence.id), current = paragraphs[index], previous = paragraphs[index - 1];
  if (!previous || factMemoryParagraph(previous, authority.facts) || factMemoryParagraph(current, authority.facts)) return undefined;
  const matchedKeywords = keywords.filter(keyword => previous.text.includes(keyword));
  if (!matchedKeywords.length) return undefined;
  // 只继承显式未知主题；其他已声明主题出现即中断，不把目标段再当来源链式传递。
  if (authority.unknowns.some(other => other.id !== unknown.id && unknownKeywords(other.question, other.keywords)
    .some(keyword => current.text.includes(keyword) || previous.text.includes(keyword)))) return undefined;
  const sentenceWords = themeWords(sentence.text), topicWords = themeWords(unknown.question);
  const matchedThemeWords = topicWords.filter(word => sentenceWords.includes(word));
  if (!matchedThemeWords.length) return undefined;
  return { topicBinding: { mode: 'previous-paragraph', unknownId: unknown.id,
    sourceParagraph: { id: previous.id, start: previous.start, end: previous.end, text: previous.text },
    matchedKeywords, matchedThemeWords } };
}

// 仅补known:false的来源暗示与一类自传式断言，不改变一般语义核对、不读取世界或旧记忆。
export function factAuthorityImplicitConflicts(authority, sentences) {
  const conflicts = [];
  const { paragraphs, bySentence } = narrativeParagraphs(sentences);
  for (const unknown of authority.unknowns) for (const sentence of sentences) {
    const keywords = unknownKeywords(unknown.question, unknown.keywords);
    const clauses = sentence.text.split(/[，,；;。！？!?\n]/u);
    const matches = clauses.some(clause => {
      if (!keywords.some(keyword => clause.includes(keyword))) return false;
      const hint = /好像|听说|记得[^，,；;。！？!?\n]{0,12}有人(?:提过|说过)/u.exec(clause);
      if (!hint) return false;
      const before = clause.slice(0, hint.index);
      const after = clause.slice(hint.index + hint[0].length);
      if (/(?:没有|没|未曾|并未|不|别|不能|不要|不知道是否|不知道有没有)\s*$/u.test(before) ||
        /如果|假如|若是|将来|以后|未来|打算|准备/u.test(before) ||
        hint[0] === '好像' && /^\s*(?:还)?(?:不知道|不记得|没有听说)/u.test(after)) return false;
      return keywords.some(keyword => {
        const index = clause.indexOf(keyword);
        return Math.abs(index - hint.index) <= 40;
      });
    });
    const autobiography = autobiographicalMatch(authority, unknown, sentence, paragraphs, bySentence);
    if (matches || autobiography) conflicts.push({ itemId: unknown.id, sentenceId: sentence.id, quote: sentence.text,
      reason: 'unknown_as_known', ...autobiography });
  }
  return conflicts;
}

export function factAuthorityValidatedConflicts(result, authority, sentences) {
  keys(result, ['conflicts'], 'factAuthority.review');
  const facts = new Set(authority.facts.map(row => row.id)), unknowns = new Set(authority.unknowns.map(row => row.id));
  const byId = new Map(sentences.map(row => [row.id, row])), seen = new Set();
  return list(result.conflicts, 'review.conflicts').map(row => {
    keys(row, ['itemId', 'sentenceId', 'quote', 'reason', 'topicBinding'], 'review.conflict');
    const sentence = byId.get(row.sentenceId);
    const factReason = ['fact_denial', 'fact_conflict'].includes(row.reason);
    const span = factAuthorityQuoteSpan(sentence, row.quote);
    if (!span ||
      !(factReason && facts.has(row.itemId) || row.reason === 'unknown_as_known' && unknowns.has(row.itemId)))
      fail('FACT_AUTHORITY_REVIEW_INVALID', '命中须引用当前真实项、准确原句及对应原因');
    if (row.topicBinding !== undefined) {
      const implicit = factAuthorityImplicitConflicts(authority, sentences).find(candidate =>
        candidate.itemId === row.itemId && candidate.sentenceId === row.sentenceId && candidate.reason === row.reason);
      if (!implicit?.topicBinding || JSON.stringify(row.topicBinding) !== JSON.stringify(implicit.topicBinding))
        fail('FACT_AUTHORITY_REVIEW_INVALID', '主题继承须对应本轮机械补核的真实来源段，不能伪造审计');
    }
    const key = JSON.stringify([row.itemId, row.sentenceId, row.reason]);
    if (seen.has(key)) fail('FACT_AUTHORITY_REVIEW_INVALID', '核对命中不能重复');
    seen.add(key);
    return { ...copy(row), ...span };
  });
}

function draftValid(draft) {
  if (!draft || !['narrative', 'narrate'].includes(draft.kind) || typeof draft.text !== 'string')
    fail('FACT_AUTHORITY_DRAFT', '此层只接原完整叙事正文，不接裁决或台词');
}

// 现有模型/Mock backend都可注入；不自行开连接、不读取凭据，不带完整作品。
export function createFactAuthorityReviewer({ invoke }) {
  if (typeof invoke !== 'function') fail('FACT_AUTHORITY_REVIEW_REQUIRED', '须注入已有核对调用边界');
  return async ({ authority, sentences, attempt, signal }) => {
    checkAbort(signal);
    const result = await invoke({ agentId: 'narrative-fact-review', definition: FACT_AUTHORITY_REVIEW_RULE,
      messages: [{ role: 'user', content: JSON.stringify({ authority, sentences, attempt }) }], signal });
    checkAbort(signal);
    return parseMessage(result.text);
  };
}

export function createNarrativeFactAuthority({ enabled = false, review, onRecord = () => {} } = {}) {
  if (typeof enabled !== 'boolean') fail('FACT_AUTHORITY_OPTION', 'enabled须明确为boolean');
  if (enabled && typeof review !== 'function') fail('FACT_AUTHORITY_REVIEW_REQUIRED', '启用机制须提供轻核对依赖');
  if (typeof onRecord !== 'function') fail('FACT_AUTHORITY_OPTION', 'onRecord须为记录函数');
  return {
    // generate是原叙事生成边界；返回原kind/text/sourceIds。裁决、时间与硬账不进入本层。
    async narrate({ payload, context, recalls = [], generate, signal }) {
      if (typeof generate !== 'function') fail('FACT_AUTHORITY_GENERATE_REQUIRED', '须有原叙事生成边界');
      checkAbort(signal);
      if (!enabled) {
        const draft = await generate(payload); checkAbort(signal);
        return { draft, publishable: Boolean(draft?.text?.trim()), audit: [] };
      }
      const authority = authoritySet(context, recalls), audit = [];
      if (!authority.facts.length && !authority.unknowns.length) {
        const draft = await generate(payload); checkAbort(signal);
        return { draft, publishable: Boolean(draft?.text?.trim()), audit };
      }
      const record = async entry => { audit.push(copy(entry)); await onRecord(copy(entry)); };
      const base = { ...copy(payload), factAuthority: copy(authority) };
      await record({ type: 'fact_authority.supplied', context, facts: authority.facts, unknowns: authority.unknowns });
      checkAbort(signal);
      let draft = await generate(copy(base)); checkAbort(signal); draftValid(draft);
      for (let attempt = 0; attempt <= 1; attempt++) {
        const sentences = factAuthoritySentences(draft.text);
        const judged = await review({ rule: FACT_AUTHORITY_REVIEW_RULE, authority: copy(authority), sentences: copy(sentences), attempt, signal });
        checkAbort(signal);
        const modelConflicts = factAuthorityValidatedConflicts(judged, authority, sentences);
        const implicitConflicts = factAuthorityValidatedConflicts({ conflicts: factAuthorityImplicitConflicts(authority, sentences) }, authority, sentences);
        const conflicts = [...new Map([...modelConflicts, ...implicitConflicts]
          .map(row => [JSON.stringify([row.itemId, row.sentenceId, row.reason]), row])).values()];
        await record({ type: 'fact_authority.reviewed', context, attempt, draft: copy(draft), conflicts, modelConflicts, implicitConflicts });
        if (!conflicts.length) return { draft, publishable: Boolean(draft.text.trim()), audit };
        if (attempt === 0) {
          await record({ type: 'fact_authority.retry', context, attempt: 1, conflicts });
          checkAbort(signal);
          draft = await generate({ ...copy(base), factAuthorityCorrection: {
            attempt: 1, priorText: draft.text, conflicts: copy(conflicts),
            instruction: '只修命中的事实否认、冲突或未知变已知句；保其他正常叙事，不改事实、不重跑世界。此轮仅重生成一次。' } });
          checkAbort(signal); draftValid(draft);
          continue;
        }
        const spans = [...new Map(conflicts.map(row => [row.sentenceId, row])).values()].sort((a, b) => a.start - b.start);
        let body = '', cursor = 0;
        for (const span of spans) { body += draft.text.slice(cursor, span.start); cursor = span.end; }
        body += draft.text.slice(cursor);
        await record({ type: 'fact_authority.suppressed', context, attempt, conflicts, originalText: draft.text, finalText: body });
        return { draft: { ...draft, text: body }, publishable: Boolean(body.trim()), audit };
      }
    },
  };
}
