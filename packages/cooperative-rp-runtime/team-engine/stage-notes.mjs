// 只接收完成视野筛选的材料。不能从全局人物、存档或原始判词补字段。
const stanceText = new Map([
  ['agree', '同意'], ['refuse', '拒绝'], ['cautious', '有保留'], ['evade', '避而不答'],
]);
const sceneText = { beforeMove: '分开前', afterMove: '接触后' };

// 旧事是一段本人视角的回忆，不是下一份模型输出的格式示范。
export function actorMemory(turn, perceptions, own, result) {
  const lines = [];
  for (const p of perceptions) {
    const how = p.kind === 'seen' ? '我看见' : p.kind === 'addressed' ? '对我说' : '我听到';
    lines.push((p.private ? '私下' : '') + how + '：' + JSON.stringify(p.excerpt));
    if (p.needsCooperation || p.tradeOffer) lines.push(p.tradeOffer ? '这是向我提出的交易。' : '这是请我配合的事。');
  }
  if (own) {
    const when = sceneText[own.scenePart] ?? '当时';
    const stance = stanceText.get(own.stance);
    lines.push(when + (own.atLocationId ? '在' + own.atLocationId : '') + '，我' + (stance ?? (own.spoken ? '开口' : '没说话')) + '。');
    if (own.spoken) lines.push((own.privateSpeech ? '我私下说' : '我说') + '：' + JSON.stringify(own.spoken));
    if (own.counterOffer) lines.push('我另提的条件：' + JSON.stringify(own.counterOffer));
    if (own.consent) lines.push('我当时明确同意，不代表已经交割。');
    if (own.cooperationReply) lines.push('对求助另答：' + JSON.stringify(own.cooperationReply));
    if (own.actionHeld) lines.push('动作未做成。');
    else if (own.action) lines.push('我的动作：' + JSON.stringify(own.action));
    if (own.publicDetail) lines.push('当时的细节：' + JSON.stringify(own.publicDetail));
  }
  return { role: 'user', content: JSON.stringify({ turn, 本人旧事: lines.join(' '), confirmedResult: result }) };
}

function stageCue(packet) {
  const cast = packet.actorStatements ?? packet.sceneParts?.flatMap(part => part.performances ?? []) ?? [];
  const cues = [];
  for (const a of cast) {
    const name = a.actorName || a.actorId;
    const beats = [];
    if (a.privateSpeech) beats.push('私下说，只给收件人');
    if (a.spoken && !a.privateSpeech) beats.push(a.overheardOnly ? '旁听后开口，不是受托人' : '按本人立场');
    if (a.spoken && stanceText.has(a.stance)) beats.push(stanceText.get(a.stance));
    if (a.counterOffer) beats.push('另提条件');
    if (a.actionHeld) beats.push('动作未成');
    else if (a.action && !a.spoken) beats.push('只演动作');
    if (!a.spoken && !a.counterOffer) beats.push('不补台词');
    cues.push((sceneText[a.scenePart] ?? '') + name + '：' + beats.join('，'));
  }
  if (packet.sceneTraces?.some(t => t.观察时间?.startsWith('此前'))) cues.push('旧迹只供回看，后来的实际动作优先');
  if (packet.readerAsides?.length) cues.push('心声只给读者，不是同场人听到的话');
  if (packet.openChoices?.length) cues.push('新条件或追问等主角选择，独立发生的事照常落笔');
  if (packet.ledgerReceipt?.pendingOffers?.length || packet.ledgerReceipt?.unexecuted) cues.push('未确认的收付仍未发生');
  if (packet.ledgerReceipt?.changes?.length) cues.push('账上已变的部分直接写结果');
  return cues.join('；');
}

// 分区换行，同时保留宿主、原楼重写及密语还原依赖的 JSON 键和零基序号。
// 每个字段只写一次；场记只指明动作/原话的用途，不再抄一份台词或账目。
export function narratorSheet(packet) {
  const cue = stageCue(packet);
  const rows = [];
  if (cue) rows.push(['场记', cue]);
  for (const [key, value] of Object.entries(packet)) {
    if (key === '场记' || value === undefined || (key === 'acquiredKnowledgeIndex' && !value?.length)) continue;
    rows.push([key, value]);
  }
  return '{' + rows.map(([key, value]) => JSON.stringify(key) + ':' + JSON.stringify(value)).join(',\n') + '}';
}
