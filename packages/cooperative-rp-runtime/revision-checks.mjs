import { fail, ids, keys, list, text } from './protocol.mjs';

// 检查只可引用玩家原话、已公开旧正文及叙事已有读权的材料，不接受自由主持note。
export function validateRevisionChecks(row, { prior, input, canReadSource }) {
  if (row.revisionChecks === undefined) return;
  const invalid = () => fail('REVISION_INVALID', '正文修订依据必须引用原文及叙事可读来源');
  if (row.revisionOf === undefined || prior?.kind !== 'narrate' || typeof prior.result?.text !== 'string') invalid();
  const playerTexts = [input.text, ...(input.communications ?? []).map(value => value.text)];
  const checks = list(row.revisionChecks, 'task.revisionChecks');
  if (!checks.length) invalid();
  for (const check of checks) {
    keys(check, ['reasonCode', 'priorQuote', 'requestQuote', 'sourceIds'], 'revisionCheck');
    if (!row.corrections?.includes(check.reasonCode)) invalid();
    text(check.priorQuote, 'revisionCheck.priorQuote');
    if (!prior.result.text.includes(check.priorQuote)) invalid();
    if (check.requestQuote !== undefined) {
      text(check.requestQuote, 'revisionCheck.requestQuote');
      if (!playerTexts.some(value => value.includes(check.requestQuote))) invalid();
    }
    ids(check.sourceIds, 'revisionCheck.sourceIds');
    if (check.sourceIds.some(id => !canReadSource(id))) invalid();
  }
}

const LOCAL_FACT_REASONS = new Set(['changed_result','changed_commitment','time_reference_error']);

// Work on the immediately superseded draft; ancestor quotes are only diagnostic evidence.
export function narrativePatchSpans(task, priorText) {
  const checks=task.revisionChecks;
  if(!checks?.length||!task.corrections?.length||!task.corrections.every(reason=>
    LOCAL_FACT_REASONS.has(reason)&&checks.some(check=>check.reasonCode===reason)))return;
  const spans=[];
  for(const [index,{priorQuote}] of checks.entries()){
    const start=priorText.indexOf(priorQuote);
    if(start<0||priorText.indexOf(priorQuote,start+1)!==-1)return;
    spans.push({index,start,end:start+priorQuote.length});
  }
  spans.sort((a,b)=>a.start-b.start);
  if(spans.some((span,index)=>index>0&&spans[index-1].end>span.start))return;
  return spans;
}

export function expandNarrativePatch(value, priorText, spans) {
  if(value?.kind!=='narrative_patch')return value;
  if(!spans)fail('NARRATIVE_INVALID','当前修订没有可唯一定位且互不重叠的局部替换目标，须交原整稿');
  keys(value,['kind','replacements','sourceIds'],'narrative_patch');
  const replacements=list(value.replacements,'narrative_patch.replacements');
  if(replacements.length!==spans.length||replacements.some(replacement=>typeof replacement!=='string'))
    fail('NARRATIVE_INVALID','按 revisionChecks 顺序给每项一段替换文本；可为空，但不得省略或新增项');
  const parts=[];
  let cursor=0;
  for(const [position,{index,start,end}] of spans.entries()){
    const replacement=replacements[index];
    const left=cursor<start&&priorText[start-1]==='。';
    const rightChar=end<(spans[position+1]?.start??priorText.length)?priorText[end]:undefined;
    const right=rightChar==='。';
    const sentenceInsideClause=rightChar==='，'&&replacement.endsWith('。')&&priorText[end-1]!=='。';
    // 只检查已知的拼接错误，不清洗未更动的原文或其他标点。
    if(sentenceInsideClause)
      fail('NARRATIVE_INVALID','替换片段的句号接到原句保留的逗号上；只替换圈定片段，不重写其前后分句。若需重写整句，请交完整 narrative。',
        {kind:'narrative_patch_boundary',replacementIndex:index});
    if(replacement==='' ? left&&right :
      (left&&replacement.startsWith('。')&&priorText[start]!=='。')||
      (right&&replacement.endsWith('。')&&priorText[end-1]!=='。'))
      fail('NARRATIVE_INVALID','替换片段与保留原文拼出双句号；只替换圈定原文，不重复保留的句号。需调整更大范围时可交完整 narrative。',
        {kind:'narrative_patch_boundary',replacementIndex:index});
    parts.push(priorText.slice(cursor,start),replacement);
    cursor=end;
  }
  parts.push(priorText.slice(cursor));
  const merged=parts.join('');
  if(merged===priorText)fail('NARRATIVE_INVALID','局部补丁没有改变旧稿');
  return {kind:'narrative',text:merged,sourceIds:value.sourceIds};
}

export const NARRATIVE_PATCH_RULE=`当前检查可对紧邻旧稿作局部修订。若只需修 task.revisionChecks 指定的错句，直接返回 {"kind":"narrative_patch","replacements":["第一项的替换句","第二项的替换句"],"sourceIds":["合成稿实际使用的来源ID"]}。按检查原顺序给每项一个字符串，可删空；只替换圈定范围，不复写圈外词句或原本保留的标点。按来源原粒度和说话人修正，只说实际观察到的范围；一般的“未见新变化”不扩大成逐项确认具体异常，承诺的条件不能泛化。检查域之外若仍有错、需补足原意或无法只靠替换修顺，可交原完整 narrative；待实际行动仍走 coordinate。合成后的整稿会按原路径另次验读。`;

// 投影已验证的修订链，不复制原稿，也不把检查意见作为可引用的事实。
export function revisionHistory(task, getTask, canReadSource) {
  const history = [];
  for (let edit = task; edit?.revisionOf;) {
    const draft = getTask(edit.revisionOf);
    if (draft?.kind !== 'narrate' || draft.result?.kind !== 'narrative') break;
    const corrections = [...edit.corrections];
    const redactQuotes = corrections.includes('hidden_material');
    const checks = (edit.revisionChecks ?? []).map(({ reasonCode, priorQuote, requestQuote, sourceIds }) => ({
      reasonCode,
      ...(!redactQuotes ? { priorQuote } : {}),
      ...(requestQuote === undefined ? {} : { requestQuote }),
      sourceIds: sourceIds.filter(canReadSource),
    }));
    history.push({ draftTaskId: draft.id, draftVersion: draft.version, corrections, checks });
    edit = draft;
  }
  return history.reverse();
}
