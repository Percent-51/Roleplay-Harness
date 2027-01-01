import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { compileLwWork } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { lintLwWork } from '../cooperative-rp-runtime/work-package/linter.mjs';

const labels = { observed: '亲见或亲历', heard: '听过这番话，所说的事未必属实', belief: '个人推断', private: '私知，未公开' };

// 工坊已核验出处与替代关系。这里只把当下仍成立的认知投给本人，原句和稿件标识不进作品。
function actorMemories(approved) {
  const segments = approved.segments ?? [approved];
  const names = [...new Set(segments.flatMap(segment => segment.names))];
  if (segments.length > 1 && names.length > 6)
    throw hostError('NOVEL_TRIAL_BUDGET', '试问合计最多 6 人，请选更早时点或另起较小范围');
  const memories = new Map(names.map(name => [name, []]));
  for (const { facts } of segments) {
    // Each extraction numbers its own facts. A later f1 must not retire an earlier segment's f1.
    const retired = new Set(facts.map(fact => fact.supersedes));
    for (const fact of [...facts].sort((a, b) => a.line - b.line)) {
      if (retired.has(fact.id)) continue;
      const label = fact.heardFrom ? `听闻，直接来源：${fact.heardFrom}；这句话本身不是目击证据` : labels[fact.kind];
      for (const name of fact.viewers) memories.get(name).push(`【${label}】${fact.text}`);
    }
  }

  const bodies = names.map(name => memories.get(name).join('\n'));
  if (segments.length > 1 && (bodies.some(body => body.length > 6000) || bodies.reduce((sum, body) => sum + body.length, 0) > 12000))
    throw hostError('NOVEL_TRIAL_BUDGET', '试问记忆超过每人 6,000 或合计 12,000 个 UTF-16 单元，请选更早时点或另起较小范围');
  return { names, bodies };
}

export function buildNovelTrialWork({ approved, trialId }) {
  const { names, bodies } = actorMemories(approved);
  const locationId = 'interview';
  const fixed = names.map((name, i) => ({
    id: `speaker_${i + 1}`,
    name,
    core: {
      identity: name,
      initialLocationId: locationId,
      // 设定库可被场记搜索、底档可被判官读取；anchorA 只进入本人的稳定前缀。
      anchorA: `试问开始前，你只知道以下事情：\n${bodies[i] || '没有已知往事。'}`,
    },
  }));
  const title = '人物试问';
  return {
    format: 'lw-work/v1',
    manifest: { id: trialId, title, version: '1.0.0' },
    world: {
      id: trialId, title,
      premise: '这次试问独立于原故事。玩家刚到场，先前的事由本人回答。只把问题原话交给受话人，不借姓名补写前情、身份或后续，不把提问当作事实，不推进原故事。',
      opening: {
        time: 0, phase: '试问', locationId, present: fixed.map(actor => actor.id),
        summary: `你刚来到试问现场。${names.join('、')}就在面前。你想先问什么？`,
      },
    },
    lore: { locations: [{ id: locationId, name: '试问现场' }] },
    characters: { fixed },
    ui: { defaultPanel: false },
  };
}

// 公开舞台由作者另写。知情名单只决定本人底本，不能投影为公共剧情或当前在场名单。
export function composeNovelWork(segments, id, { title, premise, playerIdentity, opening, locations, cast }) {
  const { names, bodies } = actorMemories({ segments });
  const invalid = message => { throw hostError('NOVEL_SCENE', message); };
  if (!Array.isArray(locations) || !locations.length || !Array.isArray(cast) || cast.length !== names.length)
    invalid('请指定开场地点，并为每个已选人物填写一份公开身份与初始地点');
  const places = locations.map(row => {
    fields(row, ['id', 'name']);
    return { id: required(row.id, 'id'), name: required(row.name, 'name') };
  });
  const visitor = playerIdentity === undefined ? '' : `来人的公开身份：${required(playerIdentity, 'playerIdentity')}。`;
  const fixed = names.map((name, i) => {
    const person = cast.find(row => row?.name === name);
    if (!person || !places.some(place => place.id === person.locationId)) invalid(`请核对 ${name} 的身份与初始地点`);
    fields(person, ['name', 'identity', 'voice', 'locationId']);
    const core = { identity: required(person.identity, 'identity'), initialLocationId: person.locationId,
      anchorA: `${visitor}来人提起第三人不等于自称是那个人。\n开场前的个人经历，仅供本人。分清亲历、他人说法和推断；来人的暗示不是证据。回忆只说记得的部分，已知结果不等于见过过程。没有记载的细节、数字、感官和原话留白，不借熟悉的姓名续写原作。此刻可主动行动、质疑、隐瞒或拒答。\n${bodies[i] || '没有已审往事。'}`,
      ...(person.voice !== undefined && { voiceV: required(person.voice, 'voice') }) };
    return { id: `speaker_${i + 1}`, name, core };
  });
  const locationId = places[0].id;
  const present = fixed.filter(actor => actor.core.initialLocationId === locationId).map(actor => actor.id);
  const workPackage = { format: 'lw-work/v1', manifest: { id, title: required(title, 'title'), version: '1.0.0' },
    rules: [{ id:'personal-testimony', title:'人物自述与当前行动', family:'rules', mode:'constant', targetRoles:['arbiter'],
      text:'你与演员可能同时工作，未收到本人答复不代表本人沉默。询问往事时，ruling 只裁当下客观行动和时间，答复留给本人。不要另写口供、回忆、旧物证或认定说法真假。角色的谎言与猜测也不是世界事实。' }],
    world: { id, title, premise: required(premise, 'premise'),
      styleGuide:'当下的动作、气氛和人际张力可以即兴写。回述往事只依本人这次公开的言行，保留其原意和不确定性；若判词另拟了答话，以演员本人的说法为准，不拼成两段经历。没有本人答复时，停在提问或等候，不代作证或替玩家答应条件。不要用眼前的景物补造过去的证据。',
      opening: { time: 0, phase: '开场', locationId, present,
      summary: required(opening, 'opening') } }, characters: { fixed }, ui: { defaultPanel: false },
    lore: { locations: places.map(p => ({ ...p, routes: places.filter(other => other !== p).map(other => ({ to: other.id, minutes: 1 })) })) } };
  if (!lintLwWork(compileLwWork(workPackage)).ok) invalid('请核对作品、开场地点和人物配置');
  return { workPackage, revisions: segments.map(s => s.revision) };
}
