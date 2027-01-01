import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { createStoryClock } from '../story-clock.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';

const FORMAT = 'yunyang-independent-truth@1';
export const TRUTH_RULE = '手机异常只说明生活被某种力量影响，不能因此认出玩家和App；正文实际线索才可指向来源。'
  + '当前authorGuidance只是讲法，不是已发生的物件、动作、记录或人物；按真实Materials合理试探，不必照演。'
  + '非坦白最多99，truth.confession只引玩家本轮实际说清且本人收到的话／实际展示App事件；'
  + '暗示、回避、自己猜到或重复手机操作不算坦白。真相揭开不代好感增长、亲近或同意。';
const invalid = message => fail('YUNYANG_TRUTH_INVALID', message);
const integer = (value, min, max) => { if (!Number.isSafeInteger(value) || value < min || value > max) invalid('真相数值或时间无效'); };
export function validateTruthMaterial(value) {
  keys(value, ['format', 'source', 'phoneCap', 'beforeRevealCap', 'revealedValue', 'dailyCap', 'proseStep', 'suspicion', 'bands'], 'truthMaterial');
  if (value.format !== FORMAT || value.revealedValue !== 100 || !Array.isArray(value.bands) || !value.bands.length) invalid('缺原真相规则');
  integer(value.phoneCap, 1, 99);integer(value.beforeRevealCap, value.phoneCap, 99);integer(value.dailyCap, 1, 100);integer(value.proseStep, 1, 99);
  keys(value.suspicion, ['wardrobe', 'mind', 'gift', 'touch', 'task', 'wish', 'schedule'], 'truth.suspicion');
  for (const amount of Object.values(value.suspicion)) integer(amount, 0, 100);
  for (const band of value.bands) { keys(band, ['at', 'name', 'note'], 'truth.band');integer(band.at, 0, 99);text(band.name, 'truth.band.name');text(band.note, 'truth.band.note'); }
  if (value.bands[0].at !== 0 || value.bands.some((row, index) => index && row.at <= value.bands[index - 1].at)) invalid('真相档位须按阈值排序');
  return copy(value);
}
export async function importTruthMaterial({ gameRoot, loadModule = url => import(url.href) }) {
  const root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const source = await loadModule(pathToFileURL(join(root, 'engine/truth.js'))), probe = { current_date: '2026-08-05', truth_progress: 0, truth_revealed: false };
  const proseStep = source.applyTruthProposal(probe, '+99|本地原规则步幅测量')?.delta;
  return validateTruthMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', module: 'engine/truth.js' },
    phoneCap: source.PHONE_CAP, beforeRevealCap: source.TRUTH_CAP_BEFORE_REVEAL, revealedValue: source.TRUTH_REVEALED,
    dailyCap: source.DAILY_SUSPICION_CAP, proseStep, suspicion: source.SUSPICION, bands: source.TRUTH_BANDS });
}
function checkState(state) {
  const rules = state.truthMaterial;
  if (!rules || rules.heroineId !== state.heroineId || typeof state.truthRevealed !== 'boolean') invalid('缺本人物同版真相账');
  integer(state.truthProgress, 0, 100);
  if (state.truthRevealed !== (state.truthProgress === 100)) invalid('已揭开状态须与100一致');
  return rules;
}
function dayCounter(counter, date) { return counter?.date === date ? copy(counter) : { date, added: 0 }; }
function bandFor(state) {
  if (state.truthRevealed) return { at: 100, name: '真相揭开', note: '她已收到玩家关于幕后与App的实际坦白；态度仍由本人决定。' };
  return copy([...state.truthMaterial.bands].reverse().find(band => state.truthProgress >= band.at));
}
export function applyPhoneTruth(state, kind, worldTime) {
  const rules = checkState(state);integer(worldTime, 0, Number.MAX_SAFE_INTEGER);
  const nominal = rules.suspicion[kind];if (nominal === undefined) invalid('未知干预种类');
  if (!nominal) return state;
  const next = copy(state), date = createStoryClock(state.truthStoryClock).at(worldTime).date;
  if (state.truthProgress >= rules.phoneCap) { next.phonePressure++;return next; }
  const counter = dayCounter(state.truthPhoneToday, date), amount = Math.max(0, Math.min(nominal, rules.dailyCap - counter.added, rules.phoneCap - state.truthProgress));
  next.truthProgress += amount;counter.added += amount;next.truthPhoneToday = counter;
  return next;
}
function assertEvidence(state, evidence) {
  checkState(state);text(evidence.requestId, 'truth.requestId');integer(evidence.worldTime, 0, Number.MAX_SAFE_INTEGER);
  if (evidence.actorId !== `heroine-${state.heroineId.toLowerCase()}` || !Array.isArray(evidence.sourceIds) || !evidence.sourceIds.length ||
    !Array.isArray(evidence.records) || evidence.sourceIds.some(id => !evidence.records.some(row => row.id === id &&
      row.knownBy?.includes(evidence.actorId) && Number.isSafeInteger(row.time) && row.time <= evidence.worldTime)))
    fail('WORK_UPDATE_SOURCE_INVALID', '真相变化只据本人本轮实际收到或观察的来源');
}
export function applyTruthEvidence(state, args, evidence) {
  keys(args, ['delta', 'reason'], 'truth.evidence');text(args.reason, 'truth.reason');assertEvidence(state, evidence);
  const rules = state.truthMaterial;integer(args.delta, -rules.proseStep, rules.proseStep);
  if (evidence.records.some(row => !['event', 'state'].includes(row.kind))) fail('WORK_UPDATE_SOURCE_INVALID', '实际线索不能用本人自称或台词代替');
  if (state.truthRevealed) return { status: 'rejected', code: 'TRUTH_ALREADY_REVEALED', result: { changed: false } };
  if (state.truthLastEvidence?.requestId === evidence.requestId) return { status: 'rejected', code: 'TRUTH_EVIDENCE_ALREADY_SETTLED', result: { changed: false } };
  const date = createStoryClock(state.truthStoryClock).at(evidence.worldTime).date, counter = dayCounter(state.truthProseToday, date);
  const delta = args.delta > 0 ? Math.max(0, Math.min(args.delta, rules.dailyCap - counter.added)) : args.delta;
  const to = Math.max(0, Math.min(rules.beforeRevealCap, state.truthProgress + delta)), next = copy(state);
  next.truthProgress = to;if (to > state.truthProgress) counter.added += to - state.truthProgress;
  next.truthProseToday = counter;next.truthLastEvidence = { requestId: evidence.requestId, sourceIds: copy(evidence.sourceIds), reason: args.reason, worldTime: evidence.worldTime };
  return { status: 'candidate', state: next, result: { from: state.truthProgress, to, delta: to - state.truthProgress } };
}
export function applyTruthConfession(state, args, evidence) {
  keys(args, ['how'], 'truth.confession');assertEvidence(state, evidence);
  if (!['spoken', 'shown'].includes(args.how)) invalid('坦白方式无效');
  const valid = evidence.records.every(row => row.knownBy.includes('player') && (args.how === 'spoken' ? row.kind === 'told' && row.speakerId === 'player' && row.text?.trim() :
    ['event', 'state'].includes(row.kind) && ['player', evidence.actorId, 'player-phone'].every(id => row.entityIds?.includes(id))));
  if (!valid) fail('WORK_UPDATE_SOURCE_INVALID', '坦白须本人实际收到的玩家话或实际展示App的共同事件');
  if (state.truthRevealed) return { status: 'rejected', code: 'TRUTH_ALREADY_REVEALED', result: { revealed: true, changed: false } };
  const next = { ...copy(state), truthProgress: state.truthMaterial.revealedValue, truthRevealed: true,
    truthConfession: { how: args.how, requestId: evidence.requestId, worldTime: evidence.worldTime, sourceIds: copy(evidence.sourceIds), words: evidence.records.map(row => row.text).join('\n') } };
  return { status: 'candidate', state: next, result: { from: state.truthProgress, to: next.truthProgress, revealed: true } };
}
export function prepareYunyangTruthProgress({ row, config }) {
  keys(config, ['material', 'date', 'truthProgress', 'truthRevealed'], 'truth');text(config.date, 'truth.date');
  const rules = validateTruthMaterial(config.material), heroineId = row.heroine.id, actorId = `heroine-${heroineId.toLowerCase()}`;
  const clock = createStoryClock({ date: config.date, time: row.openingGuidance.time, worldMinute: 0 });
  const material = { ...rules, heroineId, scenes: copy(row.truth) };
  const initial = { truthMaterial: material, truthStoryClock: clock.binding, truthProgress: config.truthProgress, truthRevealed: config.truthRevealed,
    phonePressure: 0, truthPhoneToday: { date: config.date, added: 0 }, truthProseToday: { date: config.date, added: 0 }, truthLastEvidence: null, truthConfession: null };
  checkState({ ...initial, heroineId });
  const updates = [{ id: 'truth.evidence', sourceKinds: ['event', 'state'], description: '只在本轮实际发现指向玩家的新线索，或核查后合理撤回怀疑时提出delta/reason。手机异常不再重复报；每次最多6、每天正向8，非坦白99。只引实际source，不引作者素材。',
    inputSchema: { type: 'object', properties: { delta: { type: 'integer', enum: Array.from({ length: rules.proseStep * 2 + 1 }, (_, i) => i - rules.proseStep) }, reason: { type: 'string' } }, required: ['delta', 'reason'], additionalProperties: false } },
  { id: 'truth.confession', sourceKinds: ['event', 'state', 'told'], description: TRUTH_RULE,
    inputSchema: { type: 'object', properties: { how: { type: 'string', enum: ['spoken', 'shown'] } }, required: ['how'], additionalProperties: false } }];
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `yunyang-truth-${heroineId.toLowerCase()}`, version: '1', updates,
    actors: { [actorId]: updates.map(row => row.id) }, implementations: { 'truth.evidence': applyTruthEvidence, 'truth.confession': applyTruthConfession } });
  return { initial, adoptedPrograms, phone: applyPhoneTruth, read(state, { forActor = false } = {}) {
    checkState(state);const result = { progress: state.truthProgress, revealed: state.truthRevealed, band: bandFor(state) };
    if (!forActor) return result;
    const key = state.truthProgress < 20 ? '异常初期' : state.truthProgress < 50 ? '留意与怀疑' : state.truthProgress < 70 ? '对照与试探' : '真相共知';
    return { ...result, rule: TRUTH_RULE, recentPhonePressure: state.phonePressure, ...(state.truthRevealed ? { knownBoundary: '玩家已实际坦白其与App的关系；本人仍可生气、拒绝、要求距离，不知后台数值。' } :
      { authorGuidance: { meaning: '原当前阶段的创作方向，不是已发生事实；目录名不代已揭开。', scene: state.truthMaterial.scenes[key]?.scene ?? '' } }) };
  } };
}
