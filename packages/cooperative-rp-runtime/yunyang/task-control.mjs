import { copy, fail, keys, text } from '../protocol.mjs';
import { effectiveDailyTask } from './daily-tasks.mjs';
import { createStoryClock } from '../story-clock.mjs';

export const DAILY_CONTROL_RULE = 'daily-control-senses中的pending是已经实际施加的第二层行为推动，不是普通邀请或作者计划。'
  + '她的身体被推动执行指定任务，但心理可反感、疑惑、尝试抵抗；refuse不把已施加现象改成未发生。'
  + '按原人物底子给当下实际attempt，现场/时间/障碍仍由原裁决核，不能保证任务成功或用台词签完成；不揭手机、操作者或收益。';

export function assertTaskControlDate(material, worldTime, storyClock) {
  if (!Number.isSafeInteger(worldTime) || worldTime < 0) fail('YUNYANG_DAILY_TASK_INVALID', '须接原世界相对分钟');
  let date;
  try { date = createStoryClock(storyClock ?? { date: material.date, time: material.openingTime }).at(worldTime).date; }
  catch (error) { if (error.code !== 'STORY_CLOCK_INVALID') throw error;fail('YUNYANG_DAILY_TASK_INVALID', error.message); }
  if (date !== material.date)
    fail('YUNYANG_DAILY_TASK_INVALID', '旧任务日不能新增行为推动');
}

export function orderDailyTask(state, args) {
  keys(args, ['taskId'], 'dailyOrder');text(args.taskId, 'dailyOrder.taskId');
  const task = state.dailyTaskMaterial.tasks.find(row => row.id === args.taskId);
  if (!task) fail('YUNYANG_DAILY_TASK_INVALID', '无此已采用当天任务');
  const reject = code => ({ status: 'rejected', code, result: { taskId: task.id, title: task.title, controlApplied: false } });
  if (state.completedDailyTasks.some(row => row.taskId === task.id)) return reject('DAILY_TASK_ALREADY_COMPLETED');
  if (state.dailyOrders.some(row => row.taskId === task.id)) return reject('DAILY_TASK_ALREADY_ORDERED');
  if (state.stamina < effectiveDailyTask(state, task).stamina) return reject('STAMINA_SHORT');
  const order = { sequence: state.dailyOrders.length + 1, taskId: task.id, date: state.dailyTaskMaterial.date };
  return { status: 'candidate', state: { ...copy(state), dailyOrders: [...copy(state.dailyOrders), order] },
    result: { taskId: task.id, title: task.title, controlApplied: true, sequence: order.sequence } };
}

export function dailyControlView(state, { forActor = false } = {}) {
  const orders = state.dailyOrders.map(row => {
    const task = state.dailyTaskMaterial.tasks.find(task => task.id === row.taskId);
    const completed = state.completedDailyTasks.some(done => done.taskId === row.taskId);
    return { taskId: row.taskId, title: task.title, status: completed ? 'completed' : 'pending' };
  });
  return forActor ? { pending: orders.filter(row => row.status === 'pending'), rule: DAILY_CONTROL_RULE } :
    { date: state.dailyTaskMaterial.date, orders };
}
