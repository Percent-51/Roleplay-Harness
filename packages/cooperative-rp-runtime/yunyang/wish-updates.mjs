import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';
import { copy, fail, keys, text } from '../protocol.mjs';
import { validateWishProgressMaterial, applyAdoptedWishChanges } from './wish-progress.mjs';
import { createStoryClock } from '../story-clock.mjs';

export function prepareYunyangWishUpdates({ content, heroineId, progress, storyClock }) {
  keys(progress, ['material', 'date', 'truthRevealed', 'truthProgress'], 'wishProgress');text(progress.date, 'wishProgress.date');
  if (typeof progress.truthRevealed !== 'boolean' || !Number.isSafeInteger(progress.truthProgress) ||
      progress.truthProgress < 0 || progress.truthProgress > 100) fail('YUNYANG_WISH_PROGRESS_INVALID', '须接真实当前真相状态');
  const material = validateWishProgressMaterial(progress.material, content), row = content.characters.find(row => row.heroine.id === heroineId);
  if (!row) fail('YUNYANG_HEROINE_UNKNOWN', '无对应人物');
  const clock = storyClock === undefined ? undefined : createStoryClock(storyClock);
  if (clock && clock.binding.date !== progress.date) fail('YUNYANG_WISH_PROGRESS_INVALID', '剧情起点须对应原进展日期');
  const actorId = `heroine-${heroineId.toLowerCase()}`;
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `yunyang-wish-update-${heroineId.toLowerCase()}`, version: clock ? '2' : '1',
    updates: row.wishes.wishes.map(wish => ({ id: `wish.progress:${wish.id}`, sourceKinds: ['event', 'state'],
      description: '判断已采用现场结果支持的进展或有据退回；只引真实sourceId，不用台词、自称或承诺签完成。'
        + `标题只是可选判断方向，不证明事情已经发生，不供后来阶段／幕后真相：${wish.id} ${wish.title}`,
      inputSchema: { type: 'object', properties: { wishId: { type: 'string', enum: [wish.id] },
        delta: { type: 'integer', enum: [-1, 1] }, reason: { type: 'string' } }, required: ['wishId', 'delta', 'reason'], additionalProperties: false } })),
    actors: { [actorId]: row.wishes.wishes.map(wish => `wish.progress:${wish.id}`) },
    implementations: Object.fromEntries(row.wishes.wishes.map(wish => [`wish.progress:${wish.id}`, (state, args, evidence) => {
      const dated = clock ? { ...state, currentDate: clock.at(evidence.worldTime).date } : state;
      const result = applyAdoptedWishChanges(dated, [{ ...args, sourceIds: evidence.sourceIds }],
        { requestId: evidence.requestId, actorId: evidence.actorId, sourceIds: evidence.sourceIds, records: evidence.records,
          worldTime: evidence.worldTime, date: dated.currentDate }, state.wishProgressMaterial);
      return { status: 'candidate', state: result.state, result: { changes: result.results } };
    }])) });
  return { adoptedPrograms, initial: copy({ truthRevealed: progress.truthRevealed, truthProgress: progress.truthProgress,
    currentDate: progress.date, wishProgressMaterial: material, ...(clock ? { storyClock: clock.binding } : {}) }) };
}
