import { validateProductEntity, bindProductEntity, refKey } from './program-product-identity.mjs';
import { copy, fail, keys, list, text } from './protocol.mjs';
import { actorNonliving } from './world-nodes.mjs';
import { activeJourney } from './actor-journeys.mjs';
import { prepareSceneSupplies, adoptSceneSupplies, recordSceneSupplies } from './scene-supplies.mjs';
import { validateDossier } from './encounters.mjs';

export const SCENE_GENERATION_RULE = '普通场景可合理生成。需后续引用的新地点／物件，用 ruling.scene.entities:[{id,name,kind:"place"或"object",locationId,condition,effectIndex}]；id 为新的 scene- 开头稳定ID，不为装饰逐项建表。物件及内部地点的 locationId 必填，沿实际空间归属无环落到既有地点；独立新 place 改用 originLocationId，不同时填 locationId，它只指发现来源，不表示位于其中。独立地点须配同批 from:originLocationId,to:id 的正分钟通路，来源链回到实际观察者本轮起点。每项登记观察的 entityIds 同时含 id 与对应地点字段；独立place登记effectIndex所指observed须含新id与originLocationId，route.effectIndex所指observed须含from与to，不能只填player或起点。若本人已实际抵达新终点，stateChanges.locationId指该新place，不能仍写起点而只在condition宣称已在门外或校道；只观察新地点而未抵达时保持实际当前位置。通路观察同时含 from/to，不补造观察或偷填空间归属。新普通通路用 scene.routes:[{from,to,minutes,effectIndex}]，有向、正整数分钟，不改作者已有边和限制。具体位置尚未建立的作者人物，可用 scene.appearances:[{actorId,locationId,condition,effectIndex}] 确立当前现场位置，按活动背景合理出场，不搬已定位／在途／死亡者。互动实际需要的普通新人物用 scene.people:[{id,name,locationId,profile,goals,condition,effectIndex}]，无需作者预列地点或素材；profile 简述身份、动机和处事特点，goals 为本人生活目标，不批量建背景人群。只登记真实可见人物，不替代原固定身份、已有人物或 contacts 岗位，不附送知识、资源、能力、台词或承诺。每项 effectIndex 引本次 observed 所见，entityIds 包含所涉对象；真实观察者才获知。候选采用后才可给其他任务用；不需要后轮定位或接触的普通装饰描写仍只写effects，不必给scene。实际已离开原空间并抵达独立终点、后轮需要沿它定位或接触时须登记该place及通路，不以起点locationId或内部condition代替；已有目标沿已成立地点和路线，不重造；尚未到达不登记为已在场。';
export const SCENE_HOST_RULE = '未预写的普通场景交原观察／行动裁决合理生成，不要求作者补清单。想前往是动作，条件成立可同次发现新路并抵达；只观察不移动。采用前核正文实际终点与locationId/scene一致：已离开原空间而抵达需后轮定位或接触的独立新地点，须沿originLocationId、真实观察effectIndex及同批正分钟routes采用；内部子空间可保实际归属，途中未抵达不伪称终点在场。已有目标沿原路线，不重造身份；原近旁人物不随玩家移动自动到终点，离场后不能借原接触派当面回应。ruling.scene 是待采用的现场登记：核世界观、原话与已知事实，同批发表各项 effectIndex 依据，再按实际结果派后续。沿已成立的ID，不重抽、不附送人物意愿；未采用不当历史。普通新人物采用后先核原话送达，再派本人独立回应，不要求玩家重说；contacts 沿原查阅和相遇。';
export const SCENE_RETURNING_RULE = 'sceneReturning 是同一作品已生成而本世尚未出现的身份，不是当前有人或已经认出的证据。当前场景确实合理遇到同一人，scene.people只给{id,locationId,condition,effectIndex}，保原名字和底子，不重抽profile/goals；实际出现须在原地域范围且不早于availableAt。该时点不是预约或必到，不提前派本人。采用后只建立本世出场，旧对话、承诺、伤势、物资和知情不继承；原话仍实际送达后再由本人回应。locations 若存在，只给下一段地点同一id/name及原originLocationId或内部归属locationId，不是当前地图、有人或已可到达的证据。实际再次发现时才沿同一地点身份重新登记通路与现场；不自动恢复旧场景或把其人物带到来源起点。';
export const SCENE_WORK_RULE = '玩家原地等待时，本次实际工作人物可按本人attempts合理发现新场景；登记只引用实际工作人物本次亲见的observed后果。玩家没跟过去就不取得其远处所见，不把等待本身当新场景依据；后续实际回报再按渠道投递。';

const entityById = (work, id) => work.entities.find(entity => entity.id === id);
const routeKey = route => JSON.stringify([route.from, route.to]);
const reject = (code, message) => fail(code, message);
const normalName = name => name.normalize('NFKC').toLowerCase();
export function sceneGenerationTask(work, task) {
  return task?.kind === 'adjudicate' && [undefined, 'observe_now'].includes(task.phase) && task.playerScope?.kind !== 'speech' &&
    (task.playerScope?.kind !== 'wait' || task.proposalTaskIds?.length > 0 &&
      task.actingEntityIds.some(id => work.characters.some(row => row.id === id)));
}
export const isScenePerson = (state, id) => state.encounterBook?.some(row => row.id === id && row.sceneProfile) === true ||
  state.scene?.people?.some(row => row.id === id) === true;
export function scenePersonCharacter(row, current = row) {
  const profile = row.sceneProfile ?? row;
  return { id: row.id, profile: profile.profile, goals: copy(profile.goals), knownFactIds: [],
    initialState: { locationId: current.locationId, condition: current.condition } };
}

function sceneAnchor(work, state, locationId, entries = []) {
  const authored = new Set((state.work ?? work).entities.filter(row => row.kind === 'place').map(row => row.id));
  const visited = new Set();
  while (!authored.has(locationId)) {
    if (visited.has(locationId)) return;
    visited.add(locationId);
    const row = [...entries, ...(state.scene?.entities ?? [])].find(row => row.id === locationId);
    if (row?.kind === 'place' && row.originLocationId !== undefined && row.locationId === undefined) return row.id;
    locationId = row?.locationId;
    if (locationId === undefined) return;
  }
  return locationId;
}

function sceneOrigin(work, state, locationId, entries = []) {
  const anchorId = sceneAnchor(work, state, locationId, entries);
  const places = [...entries, ...(state.scene?.entities ?? [])];
  const row = places.find(entry => entry.id === anchorId);
  if (row?.originLocationId === undefined) return;
  const origin = { id: row.id, name: row.name, originLocationId: row.originLocationId };
  const ancestors = [], visited = new Set([row.id]);
  let parentId = row.originLocationId;
  while (!visited.has(parentId)) {
    const parent = places.find(entry => entry.id === parentId && entry.kind === 'place');
    if (!parent) break;
    visited.add(parentId);
    const field = parent.originLocationId !== undefined ? 'originLocationId' : 'locationId';
    ancestors.push({ id: parent.id, name: parent.name, [field]: parent[field] });
    parentId = parent[field];
  }
  if (ancestors.length) origin.ancestors = ancestors;
  return origin;
}

const rememberedPlaces = state => (state.encounterBook ?? []).flatMap(row => row.sceneOrigin ?
  [{ id: row.sceneOrigin.id, name: row.sceneOrigin.name, originLocationId: row.sceneOrigin.originLocationId },
    ...(row.sceneOrigin.ancestors ?? []).map(copy)] : []);

// Only the explicit rebirth write adopts old development-save identities into the common book.
export function sceneIdentityBook(work, state) {
  const rows = copy(state.encounterBook ?? []);
  for (const row of state.scene?.people ?? []) if (row.profile && !rows.some(item => item.id === row.id))
    rows.push({ id: row.id, name: row.name, locationId: row.locationId, availableAt: row.at,
      anchorId: sceneAnchor(work, state, row.locationId), sceneProfile: { profile: row.profile, goals: copy(row.goals) },
      ...(row.dossier?{dossier:copy(row.dossier)}:{}),
      ...(sceneOrigin(work, state, row.locationId) ? { sceneOrigin: sceneOrigin(work, state, row.locationId) } : {}),
      sourceId: row.sourceId, at: row.at });
  return rows;
}

export function sceneReturningView(work, state) {
  const anchorId = sceneAnchor(work, state, state.locationId);
  const rows = (state.encounterBook ?? []).filter(row => row.sceneProfile && row.anchorId === anchorId && !state.actors[row.id]);
  if (rows.length) return rows.map(({ id, name, locationId, availableAt }) => ({ id, name, originLocationId: locationId, availableAt }));
}

export function sceneReturningLocationsView(work, state) {
  const places = new Map();
  const locationId = state.locationId ?? state.actors[work.play.playerEntityId]?.locationId;
  for (const place of rememberedPlaces(state)) {
    if ((place.originLocationId ?? place.locationId) === locationId && !entityById(work, place.id)) places.set(place.id, copy(place));
  }
  if (places.size) return [...places.values()];
}

// The original authored work stays bound to the save; this projection is only its current runtime catalogue.
export function sceneWork(work, state) {
  if (!state.scene) return work;
  const { entities, routes } = state.scene;
  const people = (state.scene.people ?? []).filter(row => row.profile && !state.encounterBook?.some(item => item.id === row.id));
  return { ...work, entities: [...work.entities, ...entities.map(({ id, name, kind }) => ({ id, name, kind })),
      ...people.map(({ id, name }) => ({ id, name, kind: 'person' }))],
    characters: [...work.characters, ...people.map(row => scenePersonCharacter(row))],
    ...(routes.length ? { movement: { ...work.movement, routes: [...(work.movement?.routes ?? []),
      ...routes.map(({ from, to, minutes }) => ({ from, to, minutes, access: 'public' }))] } } : {}) };
}

export function prepareScene(work, state, task, result, code = 'SCENE_INVALID', proposalTasks) {
  if (result.scene === undefined) return;
  keys(result.scene, ['entities', 'routes', 'appearances', 'people', 'supplies'], 'ruling.scene');
  if (!sceneGenerationTask(work, task) ||
      ['encounter', 'purchase', 'consume', 'transfer', 'lookup', 'journey', 'worldSight']
        .some(key => result[key] !== undefined))
    reject(code, '场景登记只随普通现场观察或行动，不夹带专项结算');
  const entries = list(result.scene.entities ?? [], 'scene.entities');
  const routes = list(result.scene.routes ?? [], 'scene.routes');
  const appearances = list(result.scene.appearances ?? [], 'scene.appearances');
  const people = list(result.scene.people ?? [], 'scene.people');
  if (!entries.length && !routes.length && !appearances.length && !people.length && !result.scene.supplies?.length) reject(code, '空场景登记应省略 scene');
  const ids = new Set([...work.entities, ...(state.encounterBook ?? [])].map(entity => entity.id));
  const knownPlaces = rememberedPlaces(state);
  for (const entry of entries) {
    keys(entry, ['id', 'name', 'kind', 'locationId', 'originLocationId', 'condition', 'effectIndex', 'productRef'], 'scene.entity');
    if (typeof entry.id !== 'string' || !/^scene-[a-z0-9][a-z0-9._-]*$/.test(entry.id) || ids.has(entry.id))
      reject(code, '新场景实体须用未占用的 scene- 稳定ID');
    if (!['place', 'object'].includes(entry.kind)) reject(code, '场景登记只建立普通地点或物件');
    text(entry.name, 'scene.entity.name'); text(entry.condition, 'scene.entity.condition');
    if (entry.originLocationId !== undefined && (entry.kind !== 'place' || entry.locationId !== undefined))
      reject(code, '独立地点的发现来源不兼作物件位置或空间归属');
    const knownPlace = knownPlaces.find(row => row.id === entry.id);
    if (knownPlace && (entry.kind !== 'place' || entry.name !== knownPlace.name ||
        entry.originLocationId !== knownPlace.originLocationId || entry.locationId !== knownPlace.locationId) ||
        knownPlaces.some(row => row.id !== entry.id && normalName(row.name) === normalName(entry.name)))
      reject(code, '已生成独立地点沿同一身份和发现范围，不重抽或搬移地域');
    ids.add(entry.id);
  }
  const names = new Set([...work.entities, ...(state.encounterBook ?? [])].map(row => normalName(row.name)));
  const preparedPeople = [], personIds = new Set();
  for (const person of people) {
    const known = (state.encounterBook ?? []).find(row => row.id === person.id);
    if (typeof person.id !== 'string' || !/^scene-[a-z0-9][a-z0-9._-]*$/.test(person.id) || personIds.has(person.id) ||
        (!known && ids.has(person.id)) || state.actors[person.id])
      reject(code, '普通新人物须用未占用的 scene- 稳定ID，既有人物沿原身份');
    keys(person, known ? ['id', 'locationId', 'condition', 'effectIndex'] :
      ['id', 'name', 'locationId', 'profile', 'goals', 'condition', 'effectIndex', 'dossier'], 'scene.person');
    text(person.condition, 'scene.person.condition');
    if (known) {
      if (!known.sceneProfile || !known.sourceId || task.baseTime + result.advanceMinutes < known.availableAt ||
          sceneAnchor(work, state, person.locationId, entries) !== known.anchorId)
        reject(code, '同一人物的再次出场须保原底档与初遇范围／时点，不替代岗位或召回已在场者');
      preparedPeople.push({ ...copy(person), name: known.name, ...copy(known.sceneProfile),
        ...(known.dossier?{dossier:copy(known.dossier)}:{}),
        anchorId: known.anchorId, availableAt: known.availableAt, returning: true });
    } else {
      text(person.name, 'scene.person.name'); text(person.profile, 'scene.person.profile');
      if(Object.hasOwn(person,'dossier'))validateDossier(person.dossier,{path:'scene.person.dossier',authored:false,
        invalid:(path,message)=>reject(code,`${path}: ${message}`),
        entity:(id,kind,path)=>{if(entityById(work,id)?.kind!==kind)reject(code,`${path}: 须引用既有人物`);}});
      if (person.name !== person.name.trim() || names.has(normalName(person.name))) reject(code, '普通新人物不能重建已知同名身份');
      if (!list(person.goals, 'scene.person.goals').length) reject(code, '普通新人物须有本人目标');
      for (const goal of person.goals) text(goal, 'scene.person.goal');
      const anchorId = sceneAnchor(work, state, person.locationId, entries);
      if (!anchorId) reject(code, '普通人物的首次现场须落在实际作品地点范围');
      const origin = sceneOrigin(work, state, person.locationId, entries);
      preparedPeople.push({ ...copy(person), anchorId, availableAt: task.baseTime + result.advanceMinutes, returning: false,
        ...(origin ? { sceneOrigin: origin } : {}) });
      names.add(normalName(person.name));
    }
    ids.add(person.id); personIds.add(person.id);
    if (result.stateChanges?.some(row => (row.entityId ?? row.actorId) === person.id) ||
        result.effects?.some(effect => effect.speakerId === person.id || effect.observers?.includes(person.id)))
      reject(code, '新人物登记不代其行动、发言或接收台词，采用后沿原人物通道');
  }
  const candidateWork = entries.length || people.length ? { ...work, entities: [...work.entities,
    ...entries.map(({ id, name, kind }) => ({ id, name, kind })),
    ...preparedPeople.map(({ id, name }) => ({ id, name, kind: 'person' }))],
    characters: [...work.characters, ...preparedPeople.map(row => scenePersonCharacter(row))] } : work;
  const sceneObservers = task.playerScope?.kind === 'wait' ?
    task.actingEntityIds.filter(id => work.characters.some(row => row.id === id)) : task.actingEntityIds;
  function place(id) {
    if (entityById(candidateWork, id)?.kind !== 'place') reject(code, '场景位置或通路须引用实际地点');
  }
  function observation(index, entityIds) {
    const effect = result.effects?.[index];
    if (!Number.isSafeInteger(index) || !effect || effect.channel !== 'observed' ||
        effect.speakerId !== undefined || !effect.observers?.length ||
        !entityIds.every(id => effect.entityIds?.includes(id)) ||
        !effect.observers.some(id => sceneObservers.includes(id)))
      reject(code, '场景登记须关联本次实际行动者亲见的 observed 后果');
    return effect;
  }
  function connectedOrigin(entry, visited = new Set()) {
    if (visited.has(entry.id)) reject(code, '独立地点的发现来源不能成环');
    visited.add(entry.id);
    place(entry.originLocationId);
    const route = routes.find(row => row.from === entry.originLocationId && row.to === entry.id);
    if (!route) reject(code, '独立地点须有同批实际发现的来源通路');
    const discovery = observation(entry.effectIndex, [entry.id, entry.originLocationId]);
    const passage = observation(route.effectIndex, [route.from, route.to]);
    const parent = entries.find(row => row.id === entry.originLocationId);
    const origins = parent?.originLocationId !== undefined ? connectedOrigin(parent, visited) :
      new Set(sceneObservers.filter(id => state.actors[id]?.locationId === entry.originLocationId));
    return new Set([...origins].filter(id => discovery.observers.includes(id) && passage.observers.includes(id)));
  }
  const productRefs = new Set();
  for (const entry of entries) {
    let effect;
    if (entry.originLocationId !== undefined) {
      effect = observation(entry.effectIndex, [entry.id, entry.originLocationId]);
      if (!connectedOrigin(entry).size)
        reject(code, '独立地点的来源连接须由同一实际观察者从本轮起点建立');
    } else {
      place(entry.locationId);
      if (entry.locationId === entry.id) reject(code, '新地点不能以自身证明所处现场');
      if (!sceneAnchor(work, state, entry.id, entries)) reject(code, `新场景 ${entry.id} 须沿 locationId 归属无环地落到作品已有地点`);
      effect = observation(entry.effectIndex, [entry.id, entry.locationId]);
    }
    if (entry.productRef !== undefined) {
      validateProductEntity(state, task, entry, effect.observers.filter(id => sceneObservers.includes(id)), code);
      const key = refKey(entry.productRef);
      if (productRefs.has(key)) reject(code, '同件产物不能在一个裁决中重复绑定');
      productRefs.add(key);
    }
  }
  for (const person of people) {
    place(person.locationId);
    const effect = observation(person.effectIndex, [person.id, person.locationId]);
    if (!effect.observers.some(id => task.actingEntityIds.includes(id) &&
        (result.stateChanges?.find(row => (row.entityId ?? row.actorId) === id && row.locationId !== undefined)?.locationId ??
          state.actors[id]?.locationId) === person.locationId))
      reject(code, '普通新人物须在实际行动者当场可见的位置，不以远程人物目录证明遇见');
  }
  const edges = new Set((work.movement?.routes ?? []).map(routeKey));
  for (const route of routes) {
    keys(route, ['from', 'to', 'minutes', 'effectIndex'], 'scene.route');
    place(route.from); place(route.to);
    if (route.from === route.to || edges.has(routeKey(route)) ||
        !Number.isSafeInteger(route.minutes) || route.minutes <= 0)
      reject(code, '新通路须为未登记的有向路段和正整数分钟，不覆盖既有路线');
    edges.add(routeKey(route)); observation(route.effectIndex, [route.from, route.to]);
    if (route.to === work.movement?.playerResidence)
      reject(code, '普通生成通路不能另开作者已有的私人住所入口');
  }
  const actors = new Set();
  for (const appearance of appearances) {
    keys(appearance, ['actorId', 'locationId', 'condition', 'effectIndex'], 'scene.appearance');
    const actor = state.actors[appearance.actorId];
    if (!work.characters.some(row => row.id === appearance.actorId) || actors.has(appearance.actorId) ||
        !actor || actor.locationId !== null || actorNonliving(state, appearance.actorId) ||
        activeJourney(state, appearance.actorId) ||
        (state.scene?.appearances ?? []).some(row => row.actorId === appearance.actorId))
      reject(code, '首次现场位置只用于未定位、未在途且仍活着的作者人物');
    actors.add(appearance.actorId); place(appearance.locationId);
    text(appearance.condition, 'scene.appearance.condition');
    const effect = observation(appearance.effectIndex, [appearance.actorId, appearance.locationId]);
    if (!effect.observers.some(id => state.actors[id]?.locationId === appearance.locationId ||
        result.stateChanges?.some(row => (row.entityId ?? row.actorId) === id && row.locationId === appearance.locationId)))
      reject(code, '人物出场须有实际在该现场的观察者');
    if (result.stateChanges?.some(row => (row.entityId ?? row.actorId) === appearance.actorId))
      reject(code, '首次定位不同时替人物作主动动作或修改意愿');
  }
  const supplies = prepareSceneSupplies(work, state, task, result, candidateWork, code, proposalTasks);
  return { entities: copy(entries), routes: copy(routes), appearances: copy(appearances), people: preparedPeople, supplies, work: routes.length ? {
    ...candidateWork, movement: { ...work.movement, routes: [...(work.movement?.routes ?? []),
      ...routes.map(({ from, to, minutes }) => ({ from, to, minutes, access: 'public' }))] }
  } : candidateWork };
}

export function checkSceneAdoption(work, state, task, publications, proposalTasks) {
  const candidate = prepareScene(work, state, task, task.result, 'PLAN_INVALID', proposalTasks);
  if (!candidate) return;
  const indices = new Set([...candidate.entities, ...candidate.routes, ...candidate.appearances, ...candidate.people, ...candidate.supplies].map(row => row.effectIndex));
  if ([...indices].some(index => !publications.some(row => row.taskId === task.id && row.effectIndex === index)))
    reject('PLAN_INVALID', '首次采用场景登记须同批发表全部实际发现依据');
  return candidate;
}

export function adoptScene(work, state, candidate) {
  for (const entry of candidate.entities) bindProductEntity(state, entry);
  state.scene ??= { entities: [], routes: [], appearances: [] };
  for (const entry of candidate.entities) {
    const { effectIndex, ...definition } = entry;
    state.scene.entities.push(copy(definition));
    state.entities[entry.id] = { ...(entry.locationId !== undefined ? { locationId: entry.locationId } : {}), condition: entry.condition };
    work.entities.push({ id: entry.id, name: entry.name, kind: entry.kind });
  }
  for (const route of candidate.routes) {
    const { effectIndex, ...definition } = route;
    state.scene.routes.push(copy(definition));
    work.movement ??= { routes: [] };
    work.movement.routes.push({ ...definition, access: 'public' });
  }
  for (const appearance of candidate.appearances) {
    const { effectIndex, ...definition } = appearance;
    state.scene.appearances.push(copy(definition));
    Object.assign(state.actors[appearance.actorId], { locationId: appearance.locationId, condition: appearance.condition });
  }
  if (candidate.people.length) state.scene.people ??= [];
  for (const person of candidate.people) {
    state.encounterBook ??= [];
    if (!person.returning) state.encounterBook.push({ id: person.id, name: person.name, locationId: person.locationId,
      anchorId: person.anchorId, availableAt: person.availableAt, sceneProfile: { profile: person.profile, goals: copy(person.goals) },
      ...(person.dossier?{dossier:copy(person.dossier)}:{}),
      ...(person.sceneOrigin ? { sceneOrigin: copy(person.sceneOrigin) } : {}) });
    state.scene.people.push({ id: person.id, locationId: person.locationId, condition: person.condition });
    work.entities.push({ id: person.id, name: person.name, kind: 'person' });
    work.characters.push(scenePersonCharacter(person));
    state.actors[person.id] = { locationId: person.locationId, condition: person.condition, goals: copy(person.goals) };
  }
  adoptSceneSupplies(state, candidate.supplies);
}

export function recordScene(state, candidate, effectIndex, record) {
  for (const [field, key] of [['entities', 'id'], ['routes', null], ['appearances', 'actorId'], ['people', 'id']])
    for (const entry of candidate[field]) if (entry.effectIndex === effectIndex) {
      const row = state.scene[field].find(row => key ? row[key] === entry[key] : routeKey(row) === routeKey(entry));
      row.sourceId = record.id; row.at = record.time;
    }
  for (const person of candidate.people) if (!person.returning && person.effectIndex === effectIndex)
    Object.assign(state.encounterBook.find(row => row.id === person.id), { sourceId: record.id, at: record.time });
  recordSceneSupplies(state, candidate.supplies, effectIndex, record);
}

// v2普通现场沿原prepare/adopt合同；Materials与原唯一snapshot仍是状态所有者。
export function adoptTurnScene({work,materials,candidate,requestId,input}) {
  if(candidate.scene===undefined)return work;
  const player=work.play.playerEntityId;
  const task={id:`${requestId}:scene`,kind:'adjudicate',phase:'observe_now',actingEntityIds:[player],baseTime:materials.state.time};
  const move=candidate.move,route=candidate.scene.routes?.find(row=>row.from===materials.state.locationId&&row.to===move?.destination);
  // prepare只预核当场观察；实际移动仍由settleSoftHard逐字原话与通路结算。
  const arrival=route&&Number.isSafeInteger(route.minutes)&&route.minutes>0&&move.minutes!==0&&typeof move.quote==='string'&&
    input?.text.includes(move.quote)&&/走|去|到|前往|进入|迈/u.test(move.quote)&&!/不去|不走|先不|如果|要是/u.test(move.quote);
  const result={scene:candidate.scene,effects:candidate.effects,advanceMinutes:0,
    stateChanges:arrival?[{entityId:player,locationId:move.destination}]:[]};
  const prepared=prepareScene(work,materials.state,task,result);
  const active=copy(work);
  adoptScene(active,materials.state,prepared);
  const indices=new Set([...prepared.entities,...prepared.routes,...prepared.appearances,...prepared.people,...prepared.supplies].map(row=>row.effectIndex));
  for(const index of indices){
    const effect=result.effects[index];
    const record=materials.add({kind:'event',text:effect.text,entityIds:effect.entityIds,sourceIds:[],
      knownBy:[player],public:false,readerVisible:true});
    recordScene(materials.state,prepared,index,record);
  }
  materials.state.present=Object.keys(materials.state.actors).filter(id=>id!==player&&
    materials.state.actors[id].locationId===materials.state.locationId&&!actorNonliving(materials.state,id));
  return active;
}
