import { copy, fail, keys, text } from './protocol.mjs';
import { createStoryClock } from './story-clock.mjs';
import { createAdoptedWorkPrograms } from './adopted-work-programs.mjs';

// An optional author calculator over the original state, not an autonomous clock.
export function createRestProgress({ id, version, actorId, storyClock, recoveryPerHour, maxRecoveryMinutes, staminaCeiling }) {
  text(actorId, 'rest.actorId');
  const integer = (value, low, high) => {
    if (!Number.isSafeInteger(value) || value < low || value > high) fail('REST_PROGRAM_INVALID', '休息数值须在声明的整数范围内');
  };
  integer(recoveryPerHour, 1, 100);integer(maxRecoveryMinutes, 1, 1440);integer(staminaCeiling, 1, 100);
  const clock = createStoryClock(storyClock), policy = { recoveryPerHour, maxRecoveryMinutes, staminaCeiling };
  const updates = ['begin', 'end'].map(kind => ({ id: `rest.${kind}`, sourceKinds: ['event', 'state'],
    description: (kind === 'begin' ? '仅在本人实际开始休息的已采用结果后提出；意向、台词或过零点不算开始。' :
      '仅在本人实际结束休息的已采用结果后提出；按已有开始与实际结束时间结算，不报duration或体力。') +
      ` 每小时恢复${recoveryPerHour}，最多${maxRecoveryMinutes}分钟，体力上限${staminaCeiling}；只引用实际涉及本人的sourceId。`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } }));
  function atResult(state, args, evidence) {
    keys(args, [], 'rest.args');integer(state.stamina, 0, staminaCeiling);
    integer(evidence.worldTime, 0, Number.MAX_SAFE_INTEGER);
    if (evidence.actorId !== actorId || !Array.isArray(evidence.sourceIds) || !evidence.sourceIds.length || !Array.isArray(evidence.records))
      fail('WORK_UPDATE_SOURCE_INVALID', '休息须有本人的实际采用结果');
    const selected = evidence.sourceIds.map(id => evidence.records.find(row => row.id === id));
    if (selected.some(row => !row || !['event', 'state'].includes(row.kind) || !row.knownBy?.includes(actorId) ||
        !row.entityIds?.includes(actorId) || !Number.isSafeInteger(row.time) || row.time < 0 || row.time > evidence.worldTime))
      fail('WORK_UPDATE_SOURCE_INVALID', '休息只取涉及本人、本人可读的实际结果时间，不以台词或旁人事实替代');
    return Math.max(...selected.map(row => row.time));
  }
  function begin(state, args, evidence) {
    const at = atResult(state, args, evidence);
    if (state.restPending) return { status: 'rejected', code: 'REST_ALREADY_PENDING', result: { started: false } };
    const previous = state.restCompleted.at(-1);
    if (previous && at < previous.endedWorldTime) fail('REST_PROGRAM_INVALID', '新休息不能与已结算时段重叠');
    const restPending = { startedWorldTime: at, startedAt: clock.at(at), sourceIds: copy(evidence.sourceIds), requestId: evidence.requestId };
    return { status: 'candidate', state: { ...copy(state), restPending }, result: { started: true, staminaDelta: 0 } };
  }
  function end(state, args, evidence) {
    const at = atResult(state, args, evidence), pending = state.restPending;
    if (!pending) return { status: 'rejected', code: 'REST_NOT_PENDING', result: { ended: false } };
    if (at <= pending.startedWorldTime) fail('REST_PROGRAM_INVALID', '实际结束必须晚于本段实际开始');
    const minutes = at - pending.startedWorldTime, recovered = Math.floor(Math.min(minutes, maxRecoveryMinutes) * recoveryPerHour / 60);
    const stamina = Math.min(staminaCeiling, state.stamina + recovered), staminaDelta = stamina - state.stamina;
    const record = { ...copy(pending), endedWorldTime: at, endedAt: clock.at(at), minutes, staminaDelta,
      endSourceIds: copy(evidence.sourceIds), endRequestId: evidence.requestId };
    return { status: 'candidate', state: { ...copy(state), stamina, restPending: null, restCompleted: [...copy(state.restCompleted), record] },
      result: { ended: true, minutes, staminaDelta } };
  }
  return { initial: { restStoryClock: clock.binding, restRecovery: policy, restPending: null, restCompleted: [] },
    adoptedPrograms: createAdoptedWorkPrograms({ id, version, updates, actors: { [actorId]: updates.map(row => row.id) },
      implementations: { 'rest.begin': begin, 'rest.end': end } }),
    read(state) { return { stamina: state.stamina, resting: !!state.restPending,
      startedAt: state.restPending ? copy(state.restPending.startedAt) : null,
      lastEndedAt: state.restCompleted.length ? copy(state.restCompleted.at(-1).endedAt) : null }; } };
}
