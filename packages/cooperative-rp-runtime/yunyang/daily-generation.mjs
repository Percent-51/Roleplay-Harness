import { copy, fail, keys } from '../protocol.mjs';
import { createStoryClock } from '../story-clock.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';
import { prepareDailyTaskUpdates, validateDailyTaskMaterial, completeAdoptedDailyTask, dailyTaskView } from './daily-tasks.mjs';

const invalid = message => fail('YUNYANG_DAILY_PLAN_INVALID', message);
const DIMS = ['德', '智', '体', '美', '劳'];
const taskSchema = { type: 'object', properties: {
  category: { type: 'string', enum: DIMS }, title: { type: 'string' }, summary: { type: 'string' },
  stamina: { type: 'integer' }, wealth: { type: 'integer' }, actionPoints: { type: 'integer' }, affinity: { type: 'integer' },
  gains: { type: 'object', properties: Object.fromEntries(DIMS.map(dim => [dim, { type: 'integer' }])), additionalProperties: false },
}, required: ['category', 'title', 'summary', 'stamina', 'wealth', 'actionPoints', 'affinity', 'gains'], additionalProperties: false };

export function currentDailyPlan(state, worldTime) {
  const clock = createStoryClock(state.dailyStoryClock).at(worldTime);
  return { ...clock, needsPlan: state.dailyTaskMaterial.date !== clock.date };
}

export function generatedDailyView(state, context, { forActor = false } = {}) {
  const current = currentDailyPlan(state, context.worldTime);
  const tasks = current.needsPlan ? [] : dailyTaskView(state, { forActor });
  const recent = state.dailyTaskHistory.map(row => ({ date: row.date, titles: row.tasks, completed: row.done }));
  return forActor ? { date: current.date, time: current.time, needsPlan: current.needsPlan, tasks, recent } :
    { date: current.date, time: current.time, needsPlan: current.needsPlan, materialDate: state.dailyTaskMaterial.date,
      stamina: state.stamina, wealth: state.wealth, actionPoints: state.actionPoints, affinity: state.affinity, trust: state.trust,
      dims: state.dims, tasks };
}

export function prepareDailyTaskGeneration({ content, material, normalizeTasks }) {
  if (typeof normalizeTasks !== 'function') invalid('须由受信宿主提供原normalizeTasks，不读取作品自带脚本');
  const base = prepareDailyTaskUpdates({ content, material }), actorId = `heroine-${material.heroineId.toLowerCase()}`;
  const storyClock = createStoryClock({ date: material.date, time: material.openingTime, worldMinute: 0 }).binding;
  const updates = [
    { id: 'daily.plan', sourceKinds: ['event', 'state'],
      description: 'daily-task-senses.needsPlan为true时，按本人底子、当前剧情日和实际局面提出3—4项今天可做的计划；'
        + '不预写未来，不把计划当已完成，不指定日期/id。参考recent避重复，普通人地点合理演绎；'
        + '成本收益只给原范围名义提议，程序规整，不报最终余额。须引本轮本人可读的实际event/state。已有当天卡不重新生成。',
      inputSchema: { type: 'object', properties: { tasks: { type: 'array', items: taskSchema } }, required: ['tasks'], additionalProperties: false } },
    { id: 'daily.complete', sourceKinds: ['event', 'state'],
      description: '仅当daily-task-senses当天任务实际完成，引用本轮本人可读成果并给当前taskId。计划/控制/台词不签完成，旧日或已完成不再提出。',
      inputSchema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'], additionalProperties: false } },
  ];
  function installPlan(state, args, evidence) {
    keys(args, ['tasks'], 'dailyPlan');
    if (evidence.actorId !== actorId) invalid('只有本人可提出自己的计划');
    const current = currentDailyPlan(state, evidence.worldTime);
    if (!current.needsPlan) return { status: 'rejected', code: 'DAILY_PLAN_ALREADY_CURRENT', result: { date: current.date, installed: false } };
    if (current.date < state.dailyTaskMaterial.date) invalid('不能将已经采用的日计划退回旧日期');
    if (!Array.isArray(args.tasks) || args.tasks.length < 3 || args.tasks.length > 4) invalid('须提出3—4项计划');
    const archived = { date: state.dailyTaskMaterial.date, tasks: state.dailyTaskMaterial.tasks.map(task => task.title), pool: [],
      done: state.dailyTaskMaterial.tasks.filter(task => state.completedDailyTasks.some(done => done.taskId === task.id)).map(task => task.title) };
    const history = [...copy(state.dailyTaskHistory), archived].slice(-7);
    const daily = { history, recent: archived };
    const tasks = normalizeTasks(copy(args.tasks), { heroine_id: material.heroineId, current_date: current.date,
      dims: copy(state.dims), daily });
    if (!tasks) invalid('新计划未通过原归一化，不改用模板');
    const accepted = validateDailyTaskMaterial({ ...copy(state.dailyTaskMaterial), date: current.date,
      source: { ...copy(state.dailyTaskMaterial.source), selection: 'authored' }, tasks }, content);
    const archivedOrders = (state.dailyOrders ?? []).map(order => ({ ...copy(order),
      title: state.dailyTaskMaterial.tasks.find(task => task.id === order.taskId).title,
      status: state.completedDailyTasks.some(done => done.taskId === order.taskId) ? 'completed' : 'expired' }));
    return { status: 'candidate', state: { ...copy(state), dailyTaskMaterial: accepted, dailyTaskHistory: history,
      ...(state.dailyOrders ? { dailyOrders: [], dailyOrderHistory: [...copy(state.dailyOrderHistory), ...archivedOrders].slice(-28) } : {}) },
      result: { date: current.date, installed: true, taskCount: tasks.length } };
  }
  return { material: base.material,
    initial: { ...base.initial, dailyStoryClock: storyClock, dailyTaskHistory: [], dailyOrderHistory: [] },
    adoptedPrograms: createAdoptedWorkPrograms({ id: `yunyang-daily-generated-${material.heroineId.toLowerCase()}`, version: '1', updates,
      actors: { [actorId]: updates.map(row => row.id) }, implementations: { 'daily.plan': installPlan, 'daily.complete': completeAdoptedDailyTask } }) };
}
