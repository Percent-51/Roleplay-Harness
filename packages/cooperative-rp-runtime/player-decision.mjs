import { copy, fail, keys, text } from './protocol.mjs';

// 只校验裁决明确声明的选择点，不从自然语言、读数或作品阈值猜测风险。
export function validatePlayerDecision(ruling, playerEntityId) {
  const decision = ruling.playerDecision;
  if (decision === undefined) return;
  keys(decision, ['effectIndex', 'reasonCode', 'evidenceQuote'], 'ruling.playerDecision');
  const effect = ruling.effects[decision.effectIndex];
  const invalid = message => fail('RULING_INVALID', message, { kind: 'player_decision' });
  if (!Number.isSafeInteger(decision.effectIndex) || !effect) invalid('playerDecision须关联实际后果索引');
  if (!['new_risk', 'new_choice'].includes(decision.reasonCode)) invalid('playerDecision须声明new_risk或new_choice');
  text(decision.evidenceQuote, 'playerDecision.evidenceQuote');
  if (!effect.readerVisible || !effect.observers.includes(playerEntityId)) invalid('玩家新选择须已有玩家实际感知的公开后果');
  if (!effect.text.includes(decision.evidenceQuote)) invalid('playerDecision.evidenceQuote须逐字命中关联后果的新条件');
}

function earliestDecision(tasks, eligible) {
  let earliest;
  for (const task of tasks) {
    if (task.kind !== 'adjudicate' || !task.result?.playerDecision || !eligible(task)) continue;
    const time = task.baseTime + task.result.advanceMinutes;
    if (!earliest || time < earliest.time) earliest = { taskId: task.id, time, ...copy(task.result.playerDecision) };
  }
  return earliest;
}

export function playerDecisionBoundary(tasks, { applied, publications, selectedTaskIds = [] }) {
  const selected = new Set(selectedTaskIds);
  const boundary = earliestDecision(tasks, task => applied.has(task.id) || task.status === 'resolved' && selected.has(task.id));
  if (!boundary) return undefined;
  const source = publications.find(row => row.taskId === boundary.taskId && row.effectIndex === boundary.effectIndex);
  return source ? { ...boundary, sourceId: source.sourceId } : boundary;
}

export function assertPlayerDecisionTime(boundary, { taskId, endsAt, currentTime }) {
  if (!boundary || endsAt <= boundary.time && currentTime <= boundary.time) return;
  fail('PLAYER_DECISION_REQUIRED', '已到玩家新选择点，本request不能继续延长等待；先交实际结果和新条件，不代玩家选择',
    { kind: 'player_decision_boundary', boundary: copy(boundary), taskId, endsAt, currentTime });
}

// 未选候选只要求主持作出明确决定；仍不能凭候选建立世界事实。
export function assertPendingPlayerDecision(tasks, { adopting, superseded, currentTime, endsAt, handoff }) {
  if (!handoff && endsAt === currentTime) return;
  const candidate = earliestDecision(tasks, task => task.status === 'resolved' && !adopting.has(task.id) && !superseded.has(task.id));
  if (!candidate || !(endsAt > candidate.time || handoff && endsAt === candidate.time)) return;
  fail('PLAYER_DECISION_REQUIRED', '较早的玩家选择候选尚未处理：先核并采用真实选择，或明确取代不成立的候选，再推进或交回',
    { kind: 'player_decision_pending', candidate, currentTime, endsAt, handoff });
}

export function assertPlayerDecisionReview(boundary, review) {
  if (!boundary || !review?.items.some(row => row.status === 'blocked')) return;
  if (review.items.some(row => row.status === 'blocked' && row.sourceIds.some((id, index) =>
    id === boundary.sourceId && row.evidenceQuotes[index]?.includes(boundary.evidenceQuote)))) return;
  fail('REQUEST_REVIEW_INVALID', 'blocked须引用已发表选择点的具体新条件，未返回/未完成本身不能代替新阻断',
    { kind: 'request_review', reason: 'decision_evidence_required', boundary: copy(boundary) });
}

export function assertNarrativeDecisionCitation(boundary, narrative) {
  const sourceId=boundary?.sourceId;
  if(!sourceId||narrative.sourceIds.includes(sourceId))return;
  fail('NARRATIVE_INVALID','正文遗漏实际已发表的最早玩家选择来源；交回新条件，不代玩家选择',
    {kind:'player_decision_citation',sourceId});
}

export const NARRATIVE_DECISION_RULE='playerDecisionBoundary.sourceId是已发表的最早新条件。用它说明玩家现在遇到了什么、为何停在此处，把选择交回；不得替玩家选择或跳过去。sourceIds须引用该原后果，可自然改述，不必复抄证据原句。';
export const REVIEW_DECISION_RULE='有已发表的playerDecisionBoundary时，核正文是否真的交回该具体变化及当前选择；列了sourceId却没说明或已经替玩家决定，都须修订，不能通过。';
export const PLAYER_OFFER_RULE='核每项即时选项的必要前提：尚未发生的动作、未到手的资源或未取得的同意，不得写成已经具备。值得保留的建议须说清缺什么、何时才可做；保人物实际说法，不能替玩家把前提做完。前提已经有依据时照常给选项，能尝试不等于会成功。';
