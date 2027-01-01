const CN = '零〇一二两三四五六七八九十百千万';
const digit = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const scale = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
const numberPattern = `[0-9]+(?:\\.[0-9]+)?|[${CN}]+(?:点[零〇一二两三四五六七八九]+)?`;
const number = raw => {
  if (/^\d+(?:\.\d+)?$/u.test(raw)) return Number(raw);
  const [whole, decimal] = raw.split('点');
  if (!whole || [...whole].some(char => digit[char] === undefined && scale[char] === undefined)) return NaN;
  let result = 0, section = 0, current = 0;
  for (const char of whole) {
    if (digit[char] !== undefined) current = current * 10 + digit[char];
    else if (char === '万') { result += (section + current) * 10000; section = 0; current = 0; }
    else { section += (current || 1) * scale[char]; current = 0; }
  }
  return result + section + current + (decimal ? Number('0.' + [...decimal].map(char => digit[char]).join('')) : 0);
};
const units = {
  元: ['money', 100], 块: ['money', 100], 块钱: ['money', 100], 分: ['money', 1], 毛: ['money', 10], 角: ['money', 10],
  公斤: ['mass', 1], 千克: ['mass', 1], kg: ['mass', 1], 斤: ['mass', .5], 克: ['mass', .001], g: ['mass', .001],
  瓶: ['瓶', 1], 份: ['份', 1], 罐: ['罐', 1], 个: ['个', 1], 枚: ['枚', 1],
};
const escape = raw => raw.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const matches = (text, pattern) => [...text.matchAll(new RegExp(pattern, 'gu'))];
const uncertain = text => /[？?]|(?:如果|假如|假设|要是|假定|预计|准备|打算|报价|大约|约莫|差不多|几瓶|几份|几罐)/u.test(text);
const approximate = (text, index) => /(?:约|大概|将近|近|多|少于|超过)\s*$/u.test(text.slice(0, index));
const assertionContext = (text, index) => {
  const separators = /[，,；;。！？!?“”\n]/gu;
  let start = 0, end = text.length;
  for (const match of text.matchAll(separators)) {
    if (match.index < index) start = match.index + 1;
    else { end = match.index + 1; break; }
  }
  return text.slice(start, end);
};
const sources = authority => authority.consistencySources ?? [...(authority.visibleMessages ?? []), ...(authority.visibleMemories ?? [])];
const sourceText = row => typeof row === 'string' ? row : row.text ?? row.content ?? row.input ?? '';
const asserted = (text, match) => !uncertain(assertionContext(text, match.index)) &&
  !/^\s*[“「"']?\s*(?:如果|假如|假设|要是|假定)/u.test(text) &&
  !/(?:没有|尚未|没|未|不曾|并非)[^，,；;。]{0,5}$/u.test(text.slice(0, match.index));
const receiptRows = ledger => ledger?.receipts ?? ledger?.receipt;
const note = (rule, decisions, reason, details = {}) => decisions.push({ ruleId: rule.id ?? null, kind: rule.kind, reason, ...details });
const evidenceSources = authority => [...sources(authority), ...(authority.visibleMessages ?? [])];
const eventIds = authority => new Set(evidenceSources(authority).filter(row => row && typeof row === 'object').map(row => row.id));
const receiptEvidence = (rows, authority) => rows?.length && rows.every(row => typeof row.sourceId === 'string' && eventIds(authority).has(row.sourceId));
const nearbyText = (surface, sentence) => {
  const parts = surface.text.split(/\n\s*\n/u); let offset = 0;
  const index = parts.findIndex(part => { const within = sentence.start >= offset && sentence.start <= offset + part.length; offset += part.length + 2; return within; });
  return index < 0 ? sentence.text : parts.slice(Math.max(0, index - 1), index + 2).join('\n');
};

function valueEvidence(rule, authority, selectedRows) {
  const ledger = authority.ledger;
  if (selectedRows) return receiptEvidence(selectedRows, authority) ? selectedRows.map(row => row.sourceId) : [];
  const ids = ledger?.valueSources?.[rule.key];
  if (Array.isArray(ids)) return ids.length && ids.every(id => eventIds(authority).has(id)) ? ids : [];
  if (rule.key !== 'balanceCents') return [];
  const rows = receiptRows(ledger);
  if (!Array.isArray(rows) || !rows.length) return [];
  const row = rule.ledgerTarget === 'opening' ? rows[0] : rows.at(-1);
  const expected = rule.ledgerTarget === 'opening' ? ledger.opening?.[rule.key] : ledger.after?.[rule.key];
  const linkedValue = rule.ledgerTarget === 'opening' ? row.balanceCents + row.paidCents : row.balanceCents;
  return expected === linkedValue && receiptEvidence([row], authority) ? [row.sourceId] : [];
}

function selectReceipts(rule, authority) {
  const selector = rule.receiptSelector, rows = receiptRows(authority.ledger);
  if (!selector || !Array.isArray(rows)) return;
  if (!['first', 'rest'].includes(selector.position) || typeof selector.field !== 'string')
    throw new Error(`一致性规则${rule.id}的receiptSelector须指定first/rest及field`);
  const selected = selector.position === 'first' ? rows.slice(0, 1) : rows.slice(1);
  if (!selected.length || selected.some(row => !Number.isFinite(row[selector.field]))) return;
  return { rows: selected, values: selected.map(row => row[selector.field]), selector,
    sourceIds: selected.map(row => row.sourceId ?? row.requestId ?? null) };
}

function factEdits(rule, sentence, surface, authority, decisions) {
  if (rule.surfaceContextPatterns && !rule.surfaceContextPatterns.some(pattern => matches(surface.text, pattern).length)) {
    note(rule, decisions, 'missing_event_surface_context'); return [];
  }
  if (rule.allowPatterns?.some(pattern => matches(sentence.text, pattern).length) ||
    rule.surfaceAllowPatterns?.some(pattern => matches(surface.text, pattern).length)) { note(rule, decisions, 'explicit_new_event'); return []; }
  let source, evidence, selected;
  if (rule.receiptSelector) {
    selected = selectReceipts(rule, authority);
    if (!selected) { note(rule, decisions, 'missing_receipt'); return []; }
    if (!receiptEvidence(selected.rows, authority)) { note(rule, decisions, 'missing_corresponding_event'); return []; }
    const every = rule.receiptSelector.every;
    if (!every || !Number.isFinite(every.modulus) || every.modulus <= 0 || !Number.isFinite(every.remainder))
      throw new Error(`一致性规则${rule.id}的收据事实须指定有效every余数条件`);
    if (!selected.values.every(value => value % every.modulus === every.remainder)) { note(rule, decisions, 'receipt_condition_not_met'); return []; }
    source = { id: selected.sourceIds[0] };
    evidence = [JSON.stringify({ field: selected.selector.field, values: selected.values, every })];
  } else {
    for (const row of rule.latestSource ? sources(authority).toReversed() : sources(authority)) {
      const text = sourceText(row);
      evidence = rule.sourcePatterns?.flatMap(pattern => matches(text, pattern)).find(match => asserted(text, match));
      if (evidence) { source = row; break; }
    }
  }
  if (!evidence) { note(rule, decisions, 'missing_corresponding_event'); return []; }
  if (typeof rule.replacement !== 'string' || !rule.replacement.trim()) throw new Error(`一致性规则${rule.id}缺少非空replacement`);
  const edits = (rule.conflictPatterns ?? []).flatMap(pattern => matches(sentence.text, pattern)
    .filter(match => !uncertain(assertionContext(sentence.text, match.index)) &&
      !/(?:之前|以前|曾经).{0,8}(?:说|写)|原话(?:是|为)/u.test(sentence.text.slice(0, match.index)) &&
      (!rule.contextPatterns || rule.contextPatterns.some(pattern => matches(nearbyText(surface, sentence), pattern).length)) &&
      !rule.contextExcludePatterns?.some(pattern => matches(nearbyText(surface, sentence), pattern).length) &&
      (rule.kind !== 'event' || !/看不清|或者|或许|可能是|也许是|好像是|像是/u.test(sentence.text) &&
        !/好像|像是|可能|也许/u.test(assertionContext(sentence.text, match.index))))
    .map(match => ({
    start: match.index, end: match.index + match[0].length, text: rule.replacement,
    kind: rule.kind, ruleId: rule.id, sourceId: source.id ?? null, evidence: evidence[0],
    ...(selected ? { receiptSelector: selected.selector, sourceIds: selected.sourceIds, receipt: selected.rows } : {}),
  })));
  note(rule, decisions, edits.length ? 'conflict_with_corresponding_event' : 'no_supported_conflict', { sourceId: source.id ?? null });
  return edits;
}

export function parseQuantity(raw, rule = {}) {
  const text = raw.replace(/\s+/gu, '').replace(/整$/u, '');
  // “两百九十六块六”中的尾数是毛，而非六元；明写分时按分处理。
  const cash = new RegExp(`^(${numberPattern})(?:块钱|块|元)(?:(${numberPattern})(?:毛|角)?)?(?:(${numberPattern})分)?$`, 'u').exec(text);
  if (cash) return { value: number(cash[1]) * 100 + (cash[2] ? number(cash[2]) * 10 : 0) + (cash[3] ? number(cash[3]) : 0), dimension: 'money' };
  const parsed = new RegExp(`^(${numberPattern})(公斤|千克|块钱|元|块|毛|角|分|斤|克|kg|g|瓶|份|罐|个|枚)$`, 'u').exec(text);
  if (!parsed) return;
  const unit = parsed[2], conversion = rule.unitFactors?.[unit];
  const [dimension, factor] = conversion === undefined ? units[unit] : ['author', conversion];
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`一致性单位${unit}的换算因子须为有限正数`);
  return { value: number(parsed[1]) * factor, dimension };
}
const format = value => String(Number(value.toFixed(8)));

function receiptClaim(raw, rule, context = '') {
  const text = raw.replace(/\s+/gu, '');
  const range = new RegExp(`^(${numberPattern})(?:(多一点|多)(元|块|分)?|(元|块|分)(出头))$`, 'u').exec(text);
  if (range) {
    const implicitAllowed = rule.implicitUnitPatterns?.some(pattern => matches(context, pattern).length);
    const unit = range[3] ?? range[4] ?? (implicitAllowed ? rule.claimUnit : undefined), [dimension, factor] = units[unit] ?? [];
    if (!factor) return;
    const lower = number(range[1]), lastScale = [...range[1]].reverse().find(char => scale[char]);
    const step = lastScale ? scale[lastScale] : 10 ** (/0+$/u.exec(range[1])?.[0].length ?? 0);
    return { lower: lower * factor, upper: (lower + step) * factor, dimension };
  }
  return parseQuantity(text, rule) ?? (rule.claimUnit && rule.implicitUnitPatterns?.some(pattern => matches(context, pattern).length)
    ? parseQuantity(text + rule.claimUnit, rule) : undefined);
}

function quantityEdits(rule, sentence, surface, authority, decisions, declaration) {
  const ledger = authority.ledger;
  const selected = rule.receiptSelector ? selectReceipts(rule, authority) : null;
  if (rule.receiptSelector && !selected) { note(rule, decisions, 'missing_receipt'); return []; }
  if (selected && selected.values.length !== 1) throw new Error(`一致性数值规则${rule.id}须选择单笔收据`);
  const after = selected ? selected.values[0] : (rule.ledgerTarget === 'opening' ? ledger?.opening : ledger?.after)?.[rule.key];
  if (!Number.isFinite(after)) { note(rule, decisions, 'missing_ledger_value'); return []; }
  const evidenceIds = valueEvidence(rule, authority, selected?.rows);
  if (!evidenceIds.length && !rule.historyField) { note(rule, decisions, 'missing_corresponding_event'); return []; }
  const unitInfo = rule.unitFactors?.[rule.unit] === undefined ? units[rule.unit] : ['author', rule.unitFactors[rule.unit]];
  if (!unitInfo) throw new Error(`一致性规则${rule.id}未知账单位${rule.unit}`);
  const [dimension, factor] = unitInfo;
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`一致性单位${rule.unit}的换算因子须为有限正数`);
  const rawAmount = `(?:${numberPattern})\\s*(?:公斤|千克|块钱|元|块|毛|角|分|斤|克|kg|g|瓶|份|罐|个|枚)(?:[${CN}0-9]+(?:毛|角|分)?)?`;
  const patterns = rule.claimPatterns ?? (rule.terms ?? []).flatMap(term => [
    `${escape(term)}(?:为|是|还有|还剩|剩下|共|有)?\\s*(?<amount>${rawAmount})`,
    `(?<amount>${rawAmount})\\s*(?:的)?${escape(term)}`,
  ]);
  const edits = [];
  for (const pattern of patterns) {
    const rows = receiptRows(ledger);
    const historical = rule.historyField && Array.isArray(rows) ? matches(surface.text, pattern) : [];
    const receiptValues = historical.length === rows?.length && historical.length > 1 && ledger.before?.[rule.key] === after && !ledger.pending
      ? rows.map(row => row[rule.historyField]) : null;
    if (rule.historyField && (!receiptValues || !receiptEvidence(rows, authority))) { note(rule, decisions, 'unlinked_history'); continue; }
    for (const match of matches(sentence.text, pattern)) {
      const amount = match.groups?.amount;
      if (!amount) throw new Error(`一致性规则${rule.id}的claimPatterns须含amount捕获`);
      const localIndex = match.index + match[0].indexOf(amount);
      if (!selected && !rule.historyField && rule.ledgerTarget !== 'opening') {
        const historicalClaim = declaration.rules.filter(row => row.check === 'consistency' && row.kind === 'quantity' && row.historyField && row.key === rule.key)
          .some(row => (row.claimPatterns ?? []).some(pattern => matches(surface.text, pattern)
            .some(other => other.groups?.amount && other.index + other[0].indexOf(other.groups.amount) === sentence.start + localIndex)));
        if (historicalClaim) { note(rule, decisions, 'reserved_for_history_selector', { quote: amount }); continue; }
      }
      if (selected && uncertain(assertionContext(sentence.text, match.index))) continue;
      if (approximate(sentence.text, localIndex) || /(?:约|大概|将近|近)\s*$/u.test(match[0].slice(0, match[0].indexOf(amount)))) continue;
      // 无历史余额选择器时，不拿当前账覆盖过去的余额或未来预估。
      if (!selected && !receiptValues && rule.ledgerTarget !== 'opening' && /(?:当时|那时|曾经|以前|之后|以后|如果|花钱后|付款后)/u.test(assertionContext(sentence.text, match.index))) continue;
      const context = sentence.text.slice(localIndex + amount.length);
      const parsed = selected || rule.allowRange ? receiptClaim(amount, rule, context) : parseQuantity(amount, rule);
      if (!parsed || parsed.dimension !== dimension) { note(rule, decisions, 'unit_not_explicit', { quote: amount }); continue; }
      if (rule.requireSpentMatches) {
        const spent = match.groups?.spent && parseQuantity(match.groups.spent);
        const rows = receiptRows(ledger);
        if (!spent || !receiptEvidence(rows, authority) || spent.value !== rows.reduce((sum, row) => sum + row.paidCents, 0)) {
          note(rule, decisions, 'arithmetic_not_linked_to_receipts'); continue;
        }
      }
      const historyIndex = historical.findIndex(row => row.index + row[0].indexOf(row.groups?.amount) === sentence.start + localIndex);
      const expected = receiptValues && historyIndex >= 0 ? receiptValues[historyIndex] : after;
      if (!Number.isFinite(expected) || (parsed.lower !== undefined ? expected * factor >= parsed.lower && expected * factor < parsed.upper
        : Math.abs(parsed.value - expected * factor) < 1e-7)) { note(rule, decisions, 'consistent', { quote: amount, expected }); continue; }
      // 保持正文单位；口语复合金额改为清晰元数，避免再造歧义。
      const cash = parsed.dimension === 'money' && /块|元/u.test(amount);
      const displayUnit = cash ? '元' : amount.trim().match(/公斤|千克|块钱|元|块|毛|角|分|斤|克|kg|g|瓶|份|罐|个|枚/u)?.[0] ?? rule.claimUnit;
      const displayFactor = rule.unitFactors?.[displayUnit] ?? units[displayUnit]?.[1];
      edits.push({ start: localIndex, end: localIndex + amount.length, text: format(expected * factor / displayFactor) + displayUnit + (/整$/u.test(amount) ? '整' : ''),
        kind: 'quantity', ruleId: rule.id, ...(rule.key !== undefined ? { key: rule.key } : {}),
        ...(parsed.value !== undefined ? { actual: parsed.value / factor } : {}), expected, unit: rule.unit,
        ...(parsed.lower !== undefined ? { claimedRange: { lower: parsed.lower / factor, upper: parsed.upper / factor } } : {}),
        ...(ledger.before?.[rule.key] !== undefined ? { before: ledger.before[rule.key] } : {}),
        after: ledger.after?.[rule.key] ?? after,
        ...(rule.ledgerTarget ? { ledgerTarget: rule.ledgerTarget } : {}), receipt: selected?.rows ?? rows ?? null,
        ...(selected ? { receiptSelector: selected.selector, sourceIds: selected.sourceIds } : {}) });
      note(rule, decisions, 'conflict_with_corresponding_event', { quote: amount, expected,
        sourceIds: selected?.sourceIds ?? (receiptValues ? rows.map(row => row.sourceId) : evidenceIds) });
    }
  }
  return edits;
}

function transferEdits(rule, sentence, authority, decisions) {
  const before = authority.ledger?.before?.[rule.key], after = authority.ledger?.after?.[rule.key];
  if (!Number.isFinite(before) || !Number.isFinite(after)) { note(rule, decisions, 'missing_ledger_value'); return []; }
  const sourceIds = authority.ledger?.currentValueSources?.[rule.key];
  if (!Array.isArray(sourceIds) || !sourceIds.length || !sourceIds.every(id => eventIds(authority).has(id))) {
    note(rule, decisions, 'missing_corresponding_current_event'); return [];
  }
  const edits = [];
  let offset = 0;
  for (const clause of sentence.text.split(/(?<=[，,；;])/u)) {
    if (rule.terms?.some(term => clause.includes(term)) && !/(?:昨天|以前|之前|当时|上回|上一次|原话)/u.test(clause) &&
      (!rule.subjectPatterns || rule.subjectPatterns.some(pattern => matches(clause, pattern).length))) {
      const positive = /(?:已(?:经)?[^，,；;。]{0,12}交到[^，,；;。]{0,8}手里|(?:已经|已)?(?:给了|收了|拿到了|收到了|获得了|花掉了|花了|付了|支付了|扣了))/gu;
      for (const match of clause.matchAll(positive)) {
        if (/(?:没有|没|未|不|不能|不会|尚未)[^，,；;]{0,4}$/u.test(clause.slice(0, match.index))) continue;
        const spend = rule.direction === 'spend' || /花|付|扣/u.test(match[0]);
        if (spend ? after < before : after > before) continue;
        const core = match[0].replace(/^已经?/u, '');
        const replacement = /交到/u.test(core) ? match[0].replace(/^已经?/u, '尚未')
          : ({ 给了: '尚未给出', 收了: '尚未收到', 拿到了: '尚未拿到', 收到了: '尚未收到', 获得了: '尚未获得',
            花掉了: '尚未花掉', 花了: '尚未花费', 付了: '尚未支付', 支付了: '尚未支付', 扣了: '尚未扣除' })[core];
        edits.push({ start: offset + match.index, end: offset + match.index + match[0].length,
          text: replacement, kind: 'transfer', ruleId: rule.id,
          key: rule.key, before, after, sourceIds, receipt: authority.ledger.receipt ?? null });
      }
      const denial = /(?:本轮)?(?:尚未|没有|并未|未曾|没)(?:交割|交货|收到|拿到|支付|扣款)/gu;
      if (after !== before) for (const match of clause.matchAll(denial)) edits.push({ start: offset + match.index,
        end: offset + match.index + match[0].length, text: '本轮已经' + match[0].match(/交割|交货|收到|拿到|支付|扣款/u)[0],
        kind: 'transfer', ruleId: rule.id, key: rule.key, before, after, sourceIds, receipt: authority.ledger.receipt ?? null });
    }
    offset += clause.length;
  }
  note(rule, decisions, edits.length ? 'conflict_with_corresponding_event' : 'no_supported_conflict', { sourceIds });
  return edits;
}

/** 有来源或硬账才改写；规则仅选择事实关系，不构建另一套记忆/结算状态。 */
export function localConsistencyRewrite({ declaration, authority, surface, sentence }) {
  if (/^\s*[“「"']?\s*(?:如果|假如|假设|要是|假定)/u.test(sentence.text)) return { decisions: [{ reason: 'hypothetical' }] };
  const edits = [], decisions = [];
  for (const rule of declaration.rules.filter(row => row.check === 'consistency')) {
    if (rule.kind === 'fact' || rule.kind === 'event') edits.push(...factEdits(rule, sentence, surface, authority, decisions));
    if (rule.kind === 'quantity' && (rule.receiptSelector || !uncertain(sentence.text))) edits.push(...quantityEdits(rule, sentence, surface, authority, decisions, declaration));
    if (rule.kind === 'transfer' && !uncertain(sentence.text)) edits.push(...transferEdits(rule, sentence, authority, decisions));
  }
  const ordered = edits.sort((a, b) => a.start - b.start || b.end - a.end), accepted = [];
  let end = -1;
  for (const edit of ordered) if (edit.start >= end) { accepted.push(edit); end = edit.end; }
  if (!accepted.length) return { decisions: decisions.length ? decisions : [{ reason: 'no_supported_claim' }] };
  let text = sentence.text;
  for (const edit of accepted.toReversed()) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return { replacement: text, corrections: accepted, ruleId: accepted[0].ruleId, decisions };
}
