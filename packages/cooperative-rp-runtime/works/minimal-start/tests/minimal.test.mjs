import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRuntime } from '../../../runtime.mjs';
import { validateWork } from '../../../work.mjs';

const playerInput = '我们先核对登记，另外两件暂缓，可以吗？';
const reply = '可以，先核对登记。桌面稍后整理，钥匙随后确认；现在只是改了顺序，还没做完。';
const nextGoals = ['先核对登记', '稍后整理桌面', '随后确认钥匙'];
const exactKeys = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const groups = [
  'formatVersion/id/version/title', 'play.premise/playerEntityId', 'entities[].id/name/kind',
  'characters[].id/profile/goals/initialState(locationId/condition)', 'facts', 'principles',
  'initial.time/locationId/present/summary', 'narrative.style/viewpoint'
];

function minimalMock() {
  const packets = [], decisions = [];
  const plan = (tasks = [], publish = []) => ({ kind: 'plan', tasks, publish, supersede: [] });
  return { id: 'minimal-start-mock', packets, decisions, async invoke(packet) {
    const message = JSON.parse(packet.messages.at(-1).content), { role, payload } = message;
    packets.push(message);
    let answer;
    if (role === 'host') {
      if (!payload.tasks.length) answer = plan([{ id: 't1', kind: 'actor', actorId: 'xu-ning',
        mode: 'react', dependencies: [], sourceIds: [] }]);
      else if (!payload.tasks.some(row => row.kind === 'narrate')) answer = plan([
        { id: 't2', kind: 'narrate', dependencies: ['t1'], sourceIds: [] }], [{ taskId: 't1' }]);
      else answer = { ...plan(), finish: { narrativeTaskId: 't2', accepted: true } };
    } else if (role === 'actor') {
      const { current, materials } = payload.actor;
      const heard = materials.findLast(row => row.kind === 'told' && row.speakerId === 'player');
      const accepts = heard?.text === playerInput && current.goals.includes('先整理桌面') &&
        current.goals.includes('再核对登记') && current.goals.includes('最后确认钥匙');
      const speech = accepts ? reply : '先按原来的顺序，我还没听到要怎么调整。';
      const goals = accepts ? nextGoals : current.goals;
      decisions.push({ heardSourceId: heard?.id ?? null, heardText: heard?.text ?? null,
        priorGoals: current.goals, accepts, speech, proposedGoals: goals });
      answer = { kind: 'proposal', stance: accepts ? 'accept' : 'undecided',
        intention: accepts ? '本人决定先核对登记，另外两件暂缓；没有声称完成待办。' : '保留原安排。',
        speech: [{ text: speech, recipients: ['player'] }], attempts: [], goals };
    } else if (role === 'narrate') {
      const published = payload.materials.findLast(row => row.kind === 'told' && row.speakerId === 'xu-ning');
      assert.ok(published, '正文必须使用已发表的本人答复');
      answer = { kind: 'narrative', text: `值班室还没开始交接。许宁回答你：『${published.text}』三件待办仍未完成，只是下一步先做什么有了变化。`,
        sourceIds: [published.id] };
    } else throw new Error(`unexpected role ${role}`);
    return { text: JSON.stringify(answer) };
  } };
}

test('只写八组最小集：原 runtime 开局、一回合正文与本人目标变化', async () => {
  const rawText = await readFile(new URL('../work.json', import.meta.url), 'utf8');
  const raw = JSON.parse(rawText), original = structuredClone(raw);
  // 检查作者文件，而不是已经被校验器补入默认值的 runtime.work。
  exactKeys(raw, ['formatVersion', 'id', 'version', 'title', 'play', 'entities',
    'characters', 'facts', 'principles', 'initial', 'narrative']);
  exactKeys(raw.play, ['premise', 'playerEntityId']);
  for (const entity of raw.entities) exactKeys(entity, ['id', 'name', 'kind']);
  for (const actor of raw.characters) {
    exactKeys(actor, ['id', 'profile', 'goals', 'initialState']);
    exactKeys(actor.initialState, ['locationId', 'condition']);
    assert.equal(actor.goals.length, 3);
  }
  assert.deepEqual(raw.facts, []);
  assert.ok(raw.principles.length > 0 && raw.principles.every(row => typeof row === 'string'));
  exactKeys(raw.initial, ['time', 'locationId', 'present', 'summary']);
  exactKeys(raw.narrative, ['style', 'viewpoint']);
  assert.equal(raw.entities.filter(row => row.kind === 'person').length, 2);
  assert.equal(raw.entities.filter(row => row.kind === 'place').length, 1);
  assert.equal(raw.characters.length, 1);
  const normalized = validateWork(raw);
  assert.deepEqual(raw, original, '校验不应改变作者骨架');
  assert.deepEqual(normalized.schedule, []);
  assert.deepEqual(normalized.initial.visibleEntityIds, []);
  assert.deepEqual(normalized.characters[0].knownFactIds, []);
  const backend = minimalMock(), runtime = createRuntime({ work: raw, backend,
    instanceId: 'minimal-start-one-turn', limits: { maxRepairs: 0 } });
  try {
    const before = runtime.inspect(), opening = runtime.read();
    const openingText = opening.materials.find(row => row.id === 'scene:initial')?.text;
    assert.equal(openingText, raw.initial.summary);
    assert.equal(opening.turns, 0);
    assert.equal(runtime.readConversation().length, 0);
    assert.equal(backend.packets.length, 0, '开场由内容直接供给，不调模型或 Mock');
    await runtime.submit({ text: playerInput,
      communications: [{ text: playerInput, recipients: ['xu-ning'] }] }, { requestId: 'r1' });
    const after = runtime.inspect(), conversation = runtime.readConversation();
    assert.equal(conversation.length, 1);
    const body = conversation[0].text;
    assert.ok(body.length > 50);
    assert.ok(body.includes(reply));
    assert.match(body, /值班室|交接/);
    assert.match(body, /仍未完成|还没做完/);
    assert.deepEqual(before.state.actors['xu-ning'].goals, raw.characters[0].goals);
    assert.deepEqual(after.state.actors['xu-ning'].goals, nextGoals);
    assert.notDeepEqual(after.state.actors['xu-ning'].goals, before.state.actors['xu-ning'].goals);
    assert.equal(after.state.actors['xu-ning'].lastStance, 'accept');
    assert.equal(after.state.actors['xu-ning'].condition, before.state.actors['xu-ning'].condition);
    assert.equal(after.state.turns, 1);
    assert.equal(after.core.store.version, before.core.store.version + 1);
    assert.equal(after.state.time, before.state.time);
    assert.equal(after.state.locationId, before.state.locationId);
    assert.deepEqual(after.state.completedSchedules, []);
    const published = after.state.records.find(row => row.kind === 'told' &&
      row.speakerId === 'xu-ning' && row.text === reply);
    assert.ok(published?.id.startsWith('r1:material:'));
    assert.ok(published.knownBy.includes('player'));
    assert.equal(backend.decisions.length, 1);
    const decision = backend.decisions[0];
    assert.equal(decision.accepts, true);
    assert.equal(decision.heardText, playerInput);
    assert.ok(decision.heardSourceId.startsWith('r1:material:'));
    const playerTold = after.state.records.find(row => row.id === decision.heardSourceId);
    assert.equal(playerTold.text, playerInput);
    const narrativePacket = backend.packets.find(row => row.role === 'narrate');
    assert.ok(narrativePacket.payload.materials.some(row => row.id === published.id && row.text === reply));
    assert.deepEqual(raw, original);
    const evidence = {
      conclusion: '只写最小集八组即可起步（原 runtime 一回合 Mock）',
      workId: raw.id, workVersion: raw.version, authorSkeleton: raw,
      checklist: groups.map(group => ({ group, passed: true })),
      extraAuthorFields: [], modelCalls: 0, mockCalls: backend.packets.length,
      runtimeDefaultsNotAuthorDeclarations: { schedule: normalized.schedule,
        'initial.visibleEntityIds': normalized.initial.visibleEntityIds,
        'characters[0].knownFactIds': normalized.characters[0].knownFactIds },
      opening: { text: openingText, turns: opening.turns, version: before.core.store.version, mockCalls: 0 },
      round: { requestId: 'r1', input: playerInput, text: body, decision,
        published: { id: published.id, speakerId: published.speakerId, text: published.text, knownBy: published.knownBy },
        narrativeSourceIds: [published.id] },
      stateChange: { path: 'actors.xu-ning.goals', before: before.state.actors['xu-ning'].goals,
        after: after.state.actors['xu-ning'].goals, stanceAfter: after.state.actors['xu-ning'].lastStance,
        versionBefore: before.core.store.version, versionAfter: after.core.store.version },
      final: { turns: after.state.turns, time: after.state.time, locationId: after.state.locationId,
        condition: after.state.actors['xu-ning'].condition, completedSchedules: after.state.completedSchedules }
    };
    if (process.env.MINIMAL_START_REPORT_ROOT) {
      await writeFile(join(process.env.MINIMAL_START_REPORT_ROOT, 'REPLAY.json'),
        JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
      await writeFile(join(process.env.MINIMAL_START_REPORT_ROOT, 'work.json'), rawText, { flag: 'wx' });
    }
    console.log(JSON.stringify({ conclusion: evidence.conclusion, checkedGroups: groups.length,
      extraAuthorFields: [], modelCalls: 0, mockCalls: backend.packets.length,
      stateChange: evidence.stateChange, playerSourceId: decision.heardSourceId, speechSourceId: published.id }));
  } finally { await runtime.close(); }
});
