import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { validateYunyangContent } from './import-content.mjs';
import { createStoryClock } from '../story-clock.mjs';

const FORMAT = 'yunyang-independent-touch@1';
const stages = ['初识', '熟识', '信任', '亲近'];
// Align the original public body names with the original boundary calculator, not individual people.
const originalPart = name => ({ 左大腿: '左腿', 右大腿: '右腿', 左膝盖: '左膝', 右膝盖: '右膝', 左小腿: '左腿', 右小腿: '右腿' }[name] ?? name);
const invalid = message => fail('YUNYANG_TOUCH_INVALID', message);
const integer = (value, min, max) => { if (!Number.isSafeInteger(value) || value < min || value > max) invalid('触感数值或时间无效'); };
export const TOUCH_RULE = '触感是原App第一层短暂作用，不等于本人同意或认出幕后。原个人边界只是本次指导，'
  + '按实际安全、职业场合与本人意愿回应，可以拒绝、退避或未定。touch.react只报本人态度，程序算数值；'
  + '当前舒适/关系不代长期许可，次数不代习惯，不重复演上次触感。';

export function validateTouchMaterial(value) {
  keys(value, ['format', 'source', 'heroineId', 'rule', 'parts', 'grades', 'dailyPositiveCap'], 'touchMaterial');
  if (value.format !== FORMAT || !Array.isArray(value.parts) || value.parts.length !== 24) invalid('缺原24触感热区');
  text(value.heroineId, 'touch.heroineId');text(value.rule, 'touch.rule');integer(value.dailyPositiveCap, 1, 20);
  const names = new Set();
  for (const part of value.parts) {
    text(part.name, 'touch.part');if (names.has(part.name)) invalid('热区身份重复');names.add(part.name);
    for (const key of ['left', 'top', 'width', 'height']) if (typeof part[key] !== 'number' || !Number.isFinite(part[key]) || part[key] < 0 || part[key] > 100) invalid('热区坐标无效');
    text(part.tip, 'touch.tip');text(part.boundary, 'touch.boundary');
    if (!Array.isArray(part.quick)) invalid('缺原热区提示');part.quick.forEach(item => text(item, 'touch.quick'));
  }
  keys(value.grades, stages, 'touch.grades');
  for (const stage of stages) {
    keys(value.grades[stage], [...names], 'touch.gradeParts');
    for (const name of names) {
      const grade = value.grades[stage]?.[name];
      if (!grade || !['welcome', 'neutral', 'careful', 'refused'].includes(grade.level)) invalid('缺本人原边界等级');
      integer(grade.affinity, -5, 5);integer(grade.trust, -5, 5);text(grade.hint, 'touch.hint');
    }
  }
  return copy(value);
}
export async function importTouchMaterial({ gameRoot, content, heroineId, loadModule = url => import(url.href) }) {
  const bundle = validateYunyangContent(content), row = bundle.characters.find(row => row.heroine.id === heroineId);
  if (!row) fail('YUNYANG_HEROINE_UNKNOWN', '无此本人触感素材');
  const root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const [ui, boundary, ops] = await Promise.all(['ui/data/gameplay.js', 'engine/touch.js', 'engine/ops.js'].map(path => loadModule(pathToFileURL(join(root, path)))));
  if (!Array.isArray(ui.TOUCH_PARTS) || typeof boundary.touchVerdict !== 'function' || typeof ops.settleOps !== 'function') invalid('缺原触感目录、边界或额度实现');
  const probe = { current_date: '2026-08-05', action_points: 10, wealth_points: 10, stamina: 100, affinity: 20, trust: 20, dims: {} };
  let dailyPositiveCap;
  for (let count = 1; count <= 21; count++) {
    const before = probe.affinity;ops.settleOps(probe, [{ type: 'touch', effect: { affinity: 1, trust: 1 } }]);
    if (probe.affinity === before) { dailyPositiveCap = count - 1;break; }
    if (probe.affinity !== before + 1) invalid('原触感正向额度测量不一致');
  }
  const grades = Object.fromEntries(stages.map(stage => [stage, Object.fromEntries(ui.TOUCH_PARTS.map(part => {
    const result = boundary.touchVerdict(row.heroine, originalPart(part.name), stage);
    return [part.name, { level: result.level, affinity: result.affinity, trust: result.trust, hint: result.hint }];
  }))]));
  return validateTouchMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', modules: ['ui/data/gameplay.js', 'engine/touch.js', 'engine/ops.js'],
    bodyNames: 'ui-to-original-boundary@1' }, heroineId, rule: row.heroine.touch?.rule, parts: ui.TOUCH_PARTS, grades, dailyPositiveCap });
}
function check(state) {
  const value = state.touch;
  if (!value || value.material.heroineId !== state.heroineId || !Array.isArray(value.applied)) invalid('须为本人同版触感账');
  return value;
}
export function applyTouch(state, args, context) {
  const value = check(state);keys(args, ['partName'], 'touch.apply');integer(context?.worldTime, 0, Number.MAX_SAFE_INTEGER);
  if (!value.material.parts.some(part => part.name === args.partName) || !stages.includes(state.relationshipStage)) invalid('触感部位或当前关系阶段无效');
  const clock = createStoryClock(value.storyClock), date = clock.at(context.worldTime).date;
  const today = value.today.date === date ? copy(value.today) : { date, counts: {}, positiveResponses: value.positiveResponsesByDate[date] ?? 0 };
  today.counts[args.partName] = (today.counts[args.partName] ?? 0) + 1;
  const record = { sequence: value.applied.length + 1, partName: args.partName, date, worldTime: context.worldTime,
    countToday: today.counts[args.partName], grade: copy(value.material.grades[state.relationshipStage][args.partName]), reaction: null };
  const next = copy(state);next.touch.today = today;next.touch.applied.push(record);
  return { status: 'candidate', state: next, result: { touchApplied: true, partName: args.partName, sequence: record.sequence, sourceIdentity: 'unknown_to_heroine' } };
}
export function reactTouch(state, args, context) {
  keys(args, ['reaction'], 'touch.react');if (!['welcome', 'cautious', 'unwelcome'].includes(args.reaction)) invalid('未知本人触感态度');
  const value = check(state), origin = context.receipt.result, record = value.applied[origin.sequence - 1];
  if (!record || record.partName !== origin.partName || record.reaction || context.actorId !== `heroine-${state.heroineId.toLowerCase()}`)
    return { status: 'rejected', code: 'TOUCH_RESPONSE_NOT_PENDING', result: { settled: false } };
  const grade = record.grade;
  let affinity = grade.affinity, trust = grade.trust;
  if (args.reaction === 'welcome') { affinity = Math.max(0, affinity);trust = Math.max(0, trust); }
  else if (args.reaction === 'cautious') { affinity = Math.min(-1, affinity);trust = Math.min(0, trust); }
  else { affinity = Math.min(-2, affinity);trust = Math.min(-2, trust); }
  const next = copy(state);
  if (affinity > 0 || trust > 0) {
    const used = next.touch.positiveResponsesByDate[record.date] ?? 0;
    if (used >= value.material.dailyPositiveCap) affinity = trust = 0;
    else next.touch.positiveResponsesByDate[record.date] = used + 1;
    if (next.touch.today.date === record.date) next.touch.today.positiveResponses = next.touch.positiveResponsesByDate[record.date];
  }
  next.affinity = Math.max(0, Math.min(100, state.affinity + affinity));next.trust = Math.max(0, Math.min(100, state.trust + trust));
  next.touch.applied[record.sequence - 1].reaction = args.reaction;
  next.touch.applied[record.sequence - 1].deltas = { affinity: next.affinity - state.affinity, trust: next.trust - state.trust };
  return { status: 'candidate', state: next, result: { settled: true } };
}
export function prepareTouchPrograms({ row, config }) {
  keys(config, ['material', 'date'], 'touch');const material = validateTouchMaterial(config.material), actorId = `heroine-${row.heroine.id.toLowerCase()}`;
  if (material.heroineId !== row.heroine.id) invalid('触感素材不属于所选本人');
  const clock = createStoryClock({ date: config.date, time: row.openingGuidance.time, worldMinute: 0 });
  const initial = { touch: { material, storyClock: clock.binding, today: { date: config.date, counts: {}, positiveResponses: 0 }, positiveResponsesByDate: {}, applied: [] } };
  return { initial,
    action: { id: 'touch.apply', title: '施加一次短暂轻触', description: TOUCH_RULE,
      inputSchema: { type: 'object', properties: { partName: { type: 'string', enum: material.parts.map(part => part.name) } }, required: ['partName'], additionalProperties: false } },
    response: { id: 'touch.react', actionIds: ['touch.apply'], description: '只判断本人对此次已发生短暂触感的态度：welcome/cautious/unwelcome；未定可不交。原舒适素材不代本人意愿，不报数值，不猜幕后。',
      inputSchema: { type: 'object', properties: { reaction: { type: 'string', enum: ['welcome', 'cautious', 'unwelcome'] } }, required: ['reaction'], additionalProperties: false } },
    apply: applyTouch, react: reactTouch,
    read(state, { forActor = false } = {}) {
      const value = check(state);
      if (forActor) return { recent: value.applied.slice(-1).map(record => ({ partName: record.partName, worldTime: record.worldTime,
        actualCountToday: record.countToday, boundaryGuidance: { level: record.grade.level, hint: record.grade.hint }, reaction: record.reaction })), rule: TOUCH_RULE, personalBoundary: material.rule };
      return { parts: copy(material.parts), date: value.today.date, appliedCounts: copy(value.today.counts), meaning: '已应用的触感次数，不代表她接受或习惯。' };
    },
    project(receipt, { world }) {
      if (world.actors[actorId]?.locationId !== world.locationId) fail('YUNYANG_TOUCH_LOCATION_UNSUPPORTED', '此入口只在本人近旁应用，不泄远处现场');
      return [{ text: `手机已施加一次${receipt.result.partName}附近的短暂轻触。`, entityIds: ['player', 'player-phone'], knownBy: ['player'], readerVisible: true },
        { text: `${row.heroine.name}的${receipt.result.partName}附近突然有短暂触感，她看不到触碰的手，也不知道来源。`, entityIds: [actorId], knownBy: [actorId], readerVisible: false }];
    } };
}
