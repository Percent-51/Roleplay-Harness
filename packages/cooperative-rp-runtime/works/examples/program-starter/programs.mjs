import { createWorkPrograms } from '../../../work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../../cooperative-work-programs.mjs';
import { copy } from '../../../protocol.mjs';
import { types } from 'node:util';

function settleInvalidObservation(value, seen = new Set()) {
  if (!value || !['object', 'function'].includes(typeof value) || seen.has(value)) return;
  seen.add(value);
  if (types.isPromise(value)) { Promise.prototype.then.call(value, undefined, () => {});return; }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (Object.hasOwn(descriptors[key], 'value')) settleInvalidObservation(descriptors[key].value, seen);
  }
}

// 作者可换目录和初值；代码只管理确实影响取舍的零件与组件，不代现场安装。
export const recipeCatalog = [
  { id: 'fuse-kit', title: '保险组件', parts: 2 },
  { id: 'seal-kit', title: '密封组件', parts: 3 },
];

export function createAssemblyPrograms({ programId, actorId, playerId, catalog = recipeCatalog,
  initialParts = 5, version = '2', observeReceipt, productIdentity }) {
  if (observeReceipt !== undefined && typeof observeReceipt !== 'function') throw new Error('实见判断须为受信同步函数。');
  const recipes = structuredClone(catalog), byId = new Map(recipes.map(row => [row.id, row]));
  if (!recipes.length || byId.size !== recipes.length || recipes.some(row => !row.id || !row.title || !Number.isSafeInteger(row.parts) || row.parts <= 0) ||
    !Number.isSafeInteger(initialParts) || initialParts < 0) throw new Error('配方须有唯一id、名称和正整数零件成本；初始零件为非负整数。');
  const programs = createWorkPrograms({ id: programId, version,
    actions: [{ id: 'assemble', title: '组装维修组件',
      description: '仅按玩家选择的配方用受管零件组装一份组件，不安装、不推进世界时钟，不替人物批准。recipeId对应目录：' +
        recipes.map(row => `${row.id}＝${row.title}`).join('；') + '。',
      inputSchema: { type: 'object', properties: { recipeId: { type: 'string', enum: recipes.map(row => row.id) } },
        required: ['recipeId'], additionalProperties: false } }],
    responses: [{ id: 'component-opinion', actionIds: ['assemble'], description: '本人判断眼前组件合用usable、不合用unsuitable；尚未判断可省略。',
      inputSchema: { type: 'object', properties: { judgement: { type: 'string', enum: ['usable', 'unsuitable'] } },
        required: ['judgement'], additionalProperties: false } }],
    views: [{ id: 'inventory' }, { id: 'visible-components' }], implementations: {
      actions: { assemble(state, args) {
        const recipe = byId.get(args.recipeId);
        if (state.parts < recipe.parts) return { status: 'rejected', code: 'PARTS_SHORT', result: { assembled: false, recipeId: recipe.id } };
        return { status: 'candidate', state: { ...state, parts: state.parts - recipe.parts,
          components: [...state.components, { recipeId: recipe.id, title: recipe.title, judgement: null }] },
          result: { assembled: true, recipeId: recipe.id, title: recipe.title, index: state.components.length, partsUsed: recipe.parts } };
      } },
      responses: { 'component-opinion'(state, args, context) {
        const components = copy(state.components), row = components[context.receipt.result.index];
        row.judgement = args.judgement;
        return { status: 'candidate', state: { ...state, components }, result: { index: context.receipt.result.index, judgement: row.judgement } };
      } },
      views: {
        inventory: state => ({ parts: state.parts, components: state.components, recipes }),
        'visible-components': state => ({ components: state.components.map(row => ({ title: row.title })) }),
      },
    } });
  return createCooperativeWorkPrograms({ programs, initialState: { parts: initialParts, components: [] },
    surfaces: [{ id: 'assembly-panel', actions: ['assemble'], views: ['inventory'] }],
    roleViews: { host: ['visible-components'] }, actorResponses: { [actorId]: ['component-opinion'] },
    ...(productIdentity === undefined ? {} : { productOutputs: { ...copy(productIdentity), actionIds: ['assemble'], viewIds: ['inventory'],
      project: receipt => [{ outputId: String(receipt.result.index), name: receipt.result.title, effectIndex: 0 }] } }),
    projectReceipt(receipt, context) {
      // 指定回应人物不是见证人。只有宿主按本作实际视野规则明确确认实见才授知。
      const observed = receipt.status === 'candidate' && observeReceipt !== undefined ? observeReceipt(receipt, context) : false;
      if (typeof observed !== 'boolean') {
        settleInvalidObservation(observed);
        throw new Error('实见判断须明确返回boolean，不能用Promise或对象授知。');
      }
      return [{ text: receipt.status === 'rejected' ? '受管零件不足，这份组件没有组装。' :
        `你用${receipt.result.partsUsed}份零件组装了${receipt.result.title}，尚未安装。${observed ? '同伴看到了这份组件。' : ''}`,
        entityIds: [playerId, ...(observed ? [actorId] : [])], knownBy: [playerId, ...(observed ? [actorId] : [])], readerVisible: true }];
    },
  });
}
