// Trusted ag-template UI companion. Emits operations only, never writes a project.
export const AG_FIELD_LABELS = Object.freeze({
  id: '内部标识', name: '姓名', motive: '当前动机', oldPromise: '旧约定', knowledge: '已知信息', persona: '完整人设',
  scene: '场景正文', location: '地点', rules: '叙事与行动规则', materials: '素材目录', weather: '天气', day: '开局天数',
  place: '开局地点', people: '人物开局状态', agreements: '开局约定', entries: '公开资料',
  present: '开局在场', trust: '开局信任值', text: '资料正文', public: '可公开', basisRef: '依据位置'
});
export const AG_ROLE_COPY = Object.freeze({
  front: { purpose: '理解玩家意图，并按权限查阅人物和设定。', output: '向后续裁决与叙述提供获准上下文。当前职责程序只读；可直接修改下面的作品资料。' },
  judge: { purpose: '按模板已有规则判断行动和结果。', output: '已有文字规则和开局数据可手改；新增程序机制或裁决条件需另行实现与验证。' },
  crew: { purpose: '使用人物动机、设定和规则组织表演与叙述。', output: '人物资料可直接编辑。作品级文风覆盖尚无可写绑定，不能在此修改固定模板程序。' },
  historian: { purpose: '按模板规则记录与整理已发生事实。', output: '这里只编辑作品设定与开局资料，不改玩家已发生的历史、记忆或存档。记录程序当前只读。' }
});
const fail = message => { throw Object.assign(new Error(message), { code: 'EDITOR_PERSON_FORM' }); };
const moduleValue = (snapshot, id) => snapshot.draftModules.find(row => row.moduleId === id)?.value;

export function addAgPersonOperations(snapshot, input) {
  for (const key of ['id', 'name', 'motive', 'oldPromise']) if (typeof input[key] !== 'string' || !input[key].trim()) fail('请填写姓名、动机、旧约定和内部标识');
  if (!/^[A-Za-z0-9_-]+$/.test(input.id)) fail('内部标识仅使用字母、数字、下划线或连字符');
  if (moduleValue(snapshot, 'people').some(person => person.id === input.id)) fail('内部标识与现有人物重复');
  if (typeof input.present !== 'boolean' || typeof input.trust !== 'number' || !Number.isFinite(input.trust)) fail('请明确选择开局是否在场，并填写有限的信任数值');
  if (!Array.isArray(input.knowledge) || !input.knowledge.every(value => typeof value === 'string')
    || !Array.isArray(input.initialKnowledge) || !input.initialKnowledge.every(value => typeof value === 'string')) fail('人物与开局知识需要文字列表');
  const initial = moduleValue(snapshot, 'initial');
  const item = Object.fromEntries(['id', 'name', 'motive', 'oldPromise', 'knowledge'].map(key => [key, input[key]]));
  if (input.persona !== undefined && input.persona !== '') item.persona = input.persona;
  return [
    { op: 'insert-item', moduleId: 'people', item, beforeId: null },
    { op: 'set-field', moduleId: 'initial', fieldId: 'people', value: { ...initial.people, [input.id]: { present: input.present, trust: input.trust } } },
    { op: 'set-field', moduleId: 'initial', fieldId: 'knowledge', value: { ...initial.knowledge, [input.id]: input.initialKnowledge } }
  ];
}

export function removeAgPersonOperations(snapshot, itemId) {
  const people = moduleValue(snapshot, 'people');
  if (people.length <= 1) fail('这套模板至少保留一位人物');
  const index = people.findIndex(person => person.id === itemId);
  if (index < 0) fail('要删除的人物已不在当前草稿中');
  // Conservative UI warning; the authoritative adapter always checks references again.
  const refs = moduleValue(snapshot, 'public').entries.filter(entry => {
    const match = /^content\.json#\/people\/(0|[1-9][0-9]*)(?:\/|$)/.exec(entry.basisRef);
    return match && Number(match[1]) === index;
  });
  if (refs.length) fail('请先移除或修改公开资料中的人物引用：' + refs.map(entry => entry.id).join('、'));
  const initial = moduleValue(snapshot, 'initial');
  const states = { ...initial.people }; const knowledge = { ...initial.knowledge };
  delete states[itemId]; delete knowledge[itemId];
  return [{ op: 'remove-item', moduleId: 'people', itemId },
    { op: 'set-field', moduleId: 'initial', fieldId: 'people', value: states },
    { op: 'set-field', moduleId: 'initial', fieldId: 'knowledge', value: knowledge }];
}

export function movePersonOperations(snapshot, module, itemId, direction) {
  const list = moduleValue(snapshot, module.moduleId); const index = list.findIndex(item => item[module.idField] === itemId);
  if (index < 0 || index + direction < 0 || index + direction >= list.length) return [];
  const beforeId = direction < 0 ? list[index - 1][module.idField] : list[index + 2]?.[module.idField] ?? null;
  return [{ op: 'move-item', moduleId: module.moduleId, itemId, beforeId }];
}
