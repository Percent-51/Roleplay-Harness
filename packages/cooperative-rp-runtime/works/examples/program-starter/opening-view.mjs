// 本例作者已在共享开场写清无遮挡制作台；只承接未改变的开场首行动。
// 后续现场或另一作品的视野须另给实际规则，不从粗地点ID自动推断。
export function observeSharedOpening(work, actorId) {
  const actor = work.characters.find(row => row.id === actorId), playerId = work.play.playerEntityId;
  if (!actor) throw new Error('共享开场观察者须为本作人物。');
  return (_receipt, { world }) => {
    const scene = world.records.find(row => row.id === 'scene:initial');
    return world.turns === 0 && world.time === work.initial.time && world.locationId === work.initial.locationId &&
      work.initial.present.includes(actorId) && actor.initialState.locationId === work.initial.locationId &&
      world.actors[playerId].locationId === work.initial.locationId && world.actors[actorId].locationId === actor.initialState.locationId &&
      world.actors[actorId].condition === actor.initialState.condition && scene?.text === work.initial.summary &&
      scene.knownBy.includes(actorId) && scene.knownBy.includes(playerId);
  };
}
