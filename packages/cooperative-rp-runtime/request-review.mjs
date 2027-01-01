import { copy, fail, keys, list, text } from './protocol.mjs';

export function validateRequestReview(value, { input, requestId, records, canReadSource, version, blockedDangerReview }) {
  if (value === undefined) return undefined;
  const allowedSourceIds = records.filter(record => record.id.startsWith(`${requestId}:material:`) &&
    ['event', 'told', 'state'].includes(record.kind) && canReadSource(record)).map(record => record.id);
  const invalid = (reason, message, details = {}) => fail('REQUEST_REVIEW_INVALID', message,
    { kind: 'request_review', reason, ...details, allowedSourceIds,
      ...(blockedDangerReview?{blockedDangerSourceIds:blockedDangerReview.sourceIds}:{}) });
  if (!Array.isArray(value)) invalid('invalid_shape',
    '输出requestReview须为核对项数组；输入payload.requestReview的{version,items}是只读快照，不能直接回填。',
    { expectedShape: 'array_of_review_items' });
  const texts = [input.text, ...(input.communications ?? []).map(row => row.text)];
  const covered = texts.map(value => Array(value.length).fill(false));
  const rows = list(value, 'requestReview').map((raw, itemIndex) => {
    keys(raw, ['requestQuote', 'status', 'sourceIds', 'evidenceQuotes', 'evidence'], 'requestReview.item');
    if (raw.evidence === undefined) return raw;
    if (raw.sourceIds !== undefined || raw.evidenceQuotes !== undefined) invalid('mixed_evidence_shape',
      '同一核对项使用evidence成对列表或原sourceIds/evidenceQuotes数组之一，不能混用或猜配对', { itemIndex });
    const pairs = list(raw.evidence, 'requestReview.evidence');
    for (const pair of pairs) keys(pair, ['sourceId', 'quote'], 'requestReview.evidence.item');
    return { requestQuote:raw.requestQuote, status:raw.status,
      sourceIds:pairs.map(pair => pair.sourceId), evidenceQuotes:pairs.map(pair => pair.quote) };
  });
  if (!rows.length) invalid('empty_review', 'requestReview不能为空数组；尚未使用时省略此可选字段，或按完整原话给pending，不用未发表结果补handled');
  for (const [itemIndex, row] of rows.entries()) {
    keys(row, ['requestQuote', 'status', 'sourceIds', 'evidenceQuotes'], 'requestReview.item');
    text(row.requestQuote, 'requestReview.requestQuote');
    if (!['pending', 'handled', 'blocked'].includes(row.status)) invalid('invalid_status', 'requestReview.status只可为pending、handled或blocked', { itemIndex });
    let matched = false;
    texts.forEach((value, index) => {
      for (let start = value.indexOf(row.requestQuote); start !== -1; start = value.indexOf(row.requestQuote, start + 1)) {
        matched = true; covered[index].fill(true, start, start + row.requestQuote.length);
      }
    });
    if (!matched) invalid('unmatched_request_quote', 'requestQuote须逐字引用本轮input.text或communications.text', { itemIndex });
    for (const id of list(row.sourceIds, 'requestReview.sourceIds')) text(id, 'requestReview.sourceId');
    list(row.evidenceQuotes, 'requestReview.evidenceQuotes');
    if (row.sourceIds.length !== row.evidenceQuotes.length) invalid('evidence_pair_count', '每个sourceId索引须对应同索引引文，两数组长度须相等', { itemIndex });
    if (row.status === 'pending') { if (row.sourceIds.length) invalid('pending_evidence', 'pending的sourceIds和evidenceQuotes都须为空', { itemIndex }); continue; }
    if (!row.sourceIds.length) invalid('evidence_required', 'handled/blocked须引用实际已发表的本request公开结果，未有结果应保pending', { itemIndex });
    const dangerBlock=row.status==='blocked'&&blockedDangerReview&&
      (blockedDangerReview.scope.includes(row.requestQuote)||blockedDangerReview.wholeRequest&&row.requestQuote===input.text);
    const seen = new Set();
    row.sourceIds.forEach((id, index) => {
      const record = records.find(row => row.id === id), quote = row.evidenceQuotes[index];
      if (!allowedSourceIds.includes(id)&&!(dangerBlock&&record&&canReadSource(record)&&blockedDangerReview.sourceIds.includes(id)))
        invalid('evidence_source', blockedDangerReview?
          '证据须取allowedSourceIds中的实际原始材料ID；只有交回当前危险未做动作的 blocked 项可用 blockedDangerSourceIds' :
          '证据须取allowedSourceIds中的实际原始材料ID；任务别名、旧轮、私密或同plan尚未发表结果不可用', { itemIndex, evidenceIndex: index });
      if (typeof quote !== 'string' || !quote.trim() || !record.text.includes(quote)) invalid('evidence_quote', 'evidenceQuote须逐字命中同索引sourceId的真实文本', { itemIndex, evidenceIndex: index });
      const pair = JSON.stringify([id, quote]);
      if (seen.has(pair)) invalid('duplicate_evidence_pair', '同一核对项不能重复同一个来源及引句组合', { itemIndex, evidenceIndex: index });
      seen.add(pair);
    });
  }
  for (let index = 0; index < texts.length; index++) for (let position = 0; position < texts[index].length; position++) {
    if (/\S/u.test(texts[index][position]) && !covered[index][position]) invalid('incomplete_coverage', 'requestQuote须覆盖input.text及全部communications.text的每个非空白字符', { textIndex: index });
  }
  return { version, items: copy(rows) };
}

export function requestReviewFinishReason(review, version, required=false) {
  if (!review) return required ? 'missing_review' : undefined;
  if (review.version !== version) return 'stale_review';
  if (review.items.some(row => row.status === 'pending')) return 'pending_review';
}

export function assertRequestReviewFinish(review, version, required=false) {
  const reason = requestReviewFinishReason(review, version, required);
  if (reason) {
    fail('REQUEST_REVIEW_INVALID', reason==='missing_review'?'须用已发表证据核完整原请求，才能接受正文':'原请求仍待处理或核对已过期，不能接受正文',
      { kind: 'request_review', reason, version, ...(review ? {reviewVersion:review.version} : {}) });
  }
}
