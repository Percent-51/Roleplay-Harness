import { copy, fail, text } from '../protocol.mjs';

export const WISH_GUIDANCE_RULE = 'authorGuidance是当前阶段的作者讲法与方向，不是已发生事实或必须复述的脚本；'
  + '具体人物、动作、预约、物件和知情仍只据本轮Materials。stage认原程序账，lastProposal是最近提议而非已成功推进。'
  + '按本人当前条件合理尝试、改道或拒绝；变化只据本轮实际采用来源走原wish.progress，素材不能当source。';

// A read-only projection of the same book. Future stages and player tools stay outside the actor view.
export function createWishCurrentGuidance({ row }) {
  const definitions = row?.wishes?.wishes;
  if (!Array.isArray(definitions) || !definitions.length || row.wishes.heroineId !== row.heroine?.id)
    fail('YUNYANG_WISH_GUIDANCE_INVALID', '须有当前人物的原心愿素材');
  text(row.wishes.rule, 'wishGuidance.rule');
  for (const wish of definitions) {
    for (const key of ['id', 'title', 'direction']) text(wish[key], `wishGuidance.${key}`);
    if (!Array.isArray(wish.blockers) || !Array.isArray(wish.stages) || wish.stages.length !== 4)
      fail('YUNYANG_WISH_GUIDANCE_INVALID', '须有四阶段和本人阻力');
    wish.blockers.forEach(value => text(value, 'wishGuidance.blocker'));
    wish.stages.forEach(stage => text(stage.hint, 'wishGuidance.hint'));
  }
  const heroineId = row.heroine.id, selected = copy(definitions.map(wish => ({ id: wish.id, title: wish.title, direction: wish.direction,
    blockers: wish.blockers, hints: wish.stages.map(stage => stage.hint) }))), rule = row.wishes.rule;
  const material = { heroineId, rule, wishes: selected };
  return { initial: { wishGuidanceMaterial: copy(material) }, read(state) {
    if (state.heroineId !== heroineId) fail('YUNYANG_WISH_GUIDANCE_INVALID', '不能读其他人物的心愿');
    const saved = state.wishGuidanceMaterial;
    if (saved?.heroineId !== heroineId || !Array.isArray(saved.wishes))
      fail('YUNYANG_WISH_GUIDANCE_INVALID', '缺原绑定的指导目录');
    return { rule: `${WISH_GUIDANCE_RULE}\n${saved.rule}`, wishes: saved.wishes.map(wish => {
      const record = state.wishes?.[wish.id];
      if (!record || !Number.isSafeInteger(record.stage) || record.stage < 0 || record.stage > 3)
        fail('YUNYANG_WISH_GUIDANCE_INVALID', '缺当前合法心愿账');
      return { id: wish.id, stage: record.stage, concluded: record.stage === 3,
        stageUpdatedDate: record.updated ?? null,
        authorGuidance: { title: wish.title, direction: wish.direction, blockers: copy(wish.blockers), hint: wish.hints[record.stage] },
        lastProposal: record.lastProgressRequestId ? { reason: record.note ?? '', sourceIds: copy(record.progressSourceIds ?? []) } : null };
    }) };
  } };
}
