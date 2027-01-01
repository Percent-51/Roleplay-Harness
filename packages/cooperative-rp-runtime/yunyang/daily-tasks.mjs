import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { validateYunyangContent } from './import-content.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';
import { createStoryClock } from '../story-clock.mjs';

const FORMAT = 'yunyang-independent-daily-tasks@1', DIMS = ['德', '智', '体', '美', '劳'];
const invalid = message => fail('YUNYANG_DAILY_TASK_INVALID', message);
function integer(value, low, high) { if (!Number.isSafeInteger(value) || value < low || value > high) invalid('任务数值超出原范围'); }
function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid('须为合法剧情日期');
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) invalid('剧情日期无效');
  return ms;
}
function dateAt(material, worldTime, storyClock) {
  integer(worldTime, 0, Number.MAX_SAFE_INTEGER);
  try { return createStoryClock(storyClock ?? { date: material.date, time: material.openingTime }).at(worldTime).date; }
  catch (error) { if (error.code !== 'STORY_CLOCK_INVALID') throw error;invalid(error.message); }
}

export function validateDailyTaskMaterial(value, content) {
  const bundle = validateYunyangContent(content);
  keys(value, ['format', 'source', 'heroineId', 'date', 'openingTime', 'tasks'], 'dailyTaskMaterial');
  if (value.format !== FORMAT || !bundle.characters.some(row => row.heroine.id === value.heroineId)) invalid('任务素材身份不匹配');
  keys(value.source, ['kind', 'selection', 'modules'], 'dailyTaskSource');
  if (value.source.kind !== 'yunyang-independent' || !['original-template', 'authored'].includes(value.source.selection) ||
      JSON.stringify(value.source.modules) !== JSON.stringify(['engine/daily.js', 'engine/tasks.js'])) invalid('任务素材来源无效');
  dateValue(value.date);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.openingTime) ||
      value.openingTime !== bundle.characters.find(row => row.heroine.id === value.heroineId).openingGuidance.time) invalid('任务时钟须对应原人物开场');
  if (!Array.isArray(value.tasks) || value.tasks.length < 3 || value.tasks.length > 4) invalid('须有原归一化的3–4项任务');
  let affinity = 0, ap = 0;
  for (const [index, task] of value.tasks.entries()) {
    keys(task, ['id', 'category', 'title', 'summary', 'stamina', 'wealth', 'actionPoints', 'affinity', 'gains'], 'dailyTask');
    if (task.id !== `${value.date}:t${index + 1}` || !DIMS.includes(task.category)) invalid('任务身份或分类错误');
    text(task.title, 'task.title');text(task.summary, 'task.summary');
    integer(task.stamina, 2, 18);integer(task.wealth, 0, 30);integer(task.actionPoints, 0, 1);integer(task.affinity, 0, 2);
    affinity += Number(task.affinity > 0);ap += task.actionPoints;
    keys(task.gains, DIMS, 'task.gains');
    if (!Object.keys(task.gains).length || Object.keys(task.gains).length > 2) invalid('任务五维增量不符合原范围');
    for (const gain of Object.values(task.gains)) integer(gain, 1, 3);
  }
  if (affinity > 1 || ap > 1) invalid('任务好感或行动点超过原批次约束');
  return copy(value);
}

export async function importDailyTaskMaterial({ gameRoot, content, heroineId, date, selection, rawTasks, loadModule = url => import(url.href) }) {
  const bundle = validateYunyangContent(content), root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const row = bundle.characters.find(row => row.heroine.id === heroineId);
  if (!row) fail('YUNYANG_HEROINE_UNKNOWN', '无对应任务人物');
  if (!['original-template', 'authored'].includes(selection) || selection === 'original-template' && rawTasks !== undefined) invalid('明确选择原模板或已接受的任务稿，不静默回退');
  dateValue(date);
  const original = await loadModule(pathToFileURL(join(root, 'engine/daily.js')));
  const state = { heroine_id: heroineId, current_date: date, dims: copy(row.heroine.dims) };
  const tasks = selection === 'original-template' ? original.fallbackTasks(state) : original.normalizeTasks(rawTasks, state);
  if (!tasks) invalid('任务稿未通过原归一化，不改用模板');
  return validateDailyTaskMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', selection, modules: ['engine/daily.js', 'engine/tasks.js'] },
    heroineId, date, openingTime: row.openingGuidance.time, tasks }, bundle);
}

export function effectiveDailyTask(state, task) {
  for (const dim of DIMS) integer(state.dims?.[dim], 0, 100);
  const mult = Math.max(0.9, Math.min(1.4, 1 + (state.dims['劳'] - 50) / 100));
  return { ...copy(task), wealth: task.wealth ? Math.round(task.wealth * mult) : 0,
    stamina: Math.max(2, task.stamina - Math.max(0, Math.floor((state.dims['体'] - 60) / 10))),
    affinity: task.affinity ? task.affinity + Number(state.dims['德'] >= 75) : 0 };
}

export function completeAdoptedDailyTask(state, args, evidence) {
  keys(args, ['taskId'], 'dailyTaskCompletion');text(args.taskId, 'taskId');
  const material = state.dailyTaskMaterial, task = material?.tasks.find(row => row.id === args.taskId);
  if (!task || state.heroineId !== material.heroineId || evidence.actorId !== `heroine-${material.heroineId.toLowerCase()}`) invalid('任务／人物不属于该保存面');
  if (dateAt(material, evidence.worldTime, state.dailyStoryClock) !== material.date) invalid('旧任务卡不能在另一剧情日结算');
  if (!Array.isArray(evidence.sourceIds) || !evidence.sourceIds.length || !Array.isArray(evidence.records) ||
      evidence.sourceIds.some(id => !evidence.records.some(row => row.id === id && ['event', 'state'].includes(row.kind) &&
        row.knownBy.includes(evidence.actorId) && row.time <= evidence.worldTime))) fail('WORK_UPDATE_SOURCE_INVALID', '日常完成须有本人可读实际成果，台词不签完成');
  if (state.completedDailyTasks.some(row => row.taskId === args.taskId)) return { status: 'rejected', code: 'DAILY_TASK_ALREADY_COMPLETED', result: { taskId: task.id, completed: false, duplicate: true } };
  for (const [key, max] of [['stamina', 100], ['wealth', 999], ['actionPoints', 12], ['affinity', 100], ['trust', 100]]) integer(state[key], 0, max);
  const effective = effectiveDailyTask(state, task);
  if (state.stamina < effective.stamina) invalid('体力不足，不能提交任务完成与收益');
  const first = state.dailyTrustDate !== material.date;
  const next = { ...copy(state), stamina: state.stamina - effective.stamina, wealth: Math.min(999, state.wealth + effective.wealth),
    actionPoints: Math.min(12, state.actionPoints + effective.actionPoints), affinity: Math.min(100, state.affinity + effective.affinity),
    trust: Math.min(100, state.trust + Number(first)), dailyTrustDate: first ? material.date : state.dailyTrustDate,
    dims: Object.fromEntries(DIMS.map(dim => [dim, Math.min(100, state.dims[dim] + (effective.gains[dim] ?? 0))])) };
  next.completedDailyTasks.push({ taskId: task.id, date: material.date, sourceIds: copy(evidence.sourceIds), requestId: evidence.requestId });
  return { status: 'candidate', state: next, result: { taskId: task.id, completed: true,
    deltas: { stamina: next.stamina - state.stamina, wealth: next.wealth - state.wealth,
      actionPoints: next.actionPoints - state.actionPoints, affinity: next.affinity - state.affinity, trust: next.trust - state.trust,
      dims: Object.fromEntries(DIMS.map(dim => [dim, next.dims[dim] - state.dims[dim]])) } } };
}

export function prepareDailyTaskUpdates({ content, material: value }) {
  const material = validateDailyTaskMaterial(value, content), actorId = `heroine-${material.heroineId.toLowerCase()}`;
  const row = content.characters.find(row => row.heroine.id === material.heroineId), stamina = Number(row.heroine.initial.stamina);
  integer(stamina, 0, 100);for (const dim of DIMS) integer(row.heroine.dims[dim], 0, 100);
  const updates = material.tasks.map(task => ({ id: `daily.complete:${task.id}`, sourceKinds: ['event', 'state'],
    description: `仅当实际完成当天任务「${task.title}」才提出；计划、台词自称、承诺不算完成，已有完成不重复提。`,
    inputSchema: { type: 'object', properties: { taskId: { type: 'string', enum: [task.id] } }, required: ['taskId'], additionalProperties: false } }));
  return { material, adoptedPrograms: createAdoptedWorkPrograms({ id: `yunyang-daily-${material.heroineId.toLowerCase()}`, version: '1', updates,
    actors: { [actorId]: updates.map(row => row.id) }, implementations: Object.fromEntries(updates.map(row => [row.id, completeAdoptedDailyTask])) }),
    initial: { stamina, dims: copy(row.heroine.dims), dailyTaskMaterial: material, completedDailyTasks: [], dailyTrustDate: '' } };
}

export function dailyTaskView(state, { forActor = false } = {}) {
  return state.dailyTaskMaterial.tasks.map(task => {
    const effective = effectiveDailyTask(state, task), completed = state.completedDailyTasks.some(row => row.taskId === task.id);
    return forActor ? { id: task.id, title: task.title, completed, staminaSufficient: state.stamina >= effective.stamina } :
      { ...effective, completed, staminaSufficient: state.stamina >= effective.stamina, meaning: '任务日素材与预计结算；不证明已安排或完成' };
  });
}
