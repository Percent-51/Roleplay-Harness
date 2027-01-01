import { isDeepStrictEqual } from 'node:util';
import { memoryError } from './index.mjs';
import { createChapterModelLocator } from './chapter-model-locator.candidate.mjs';

const scopeFields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const refFields = [...scopeFields, 'sourceId', 'revision'].sort();
const compactFields = ['revision', 'sourceId'];
const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && isDeepStrictEqual(Object.keys(value).sort(), keys);
const keyOf = ref => JSON.stringify([ref.sourceId, ref.revision]);
const protocol = ' 本次ref传输使用共同scope编码：scope在页首给出，每条ref只含sourceId和revision。'
  + '复制本页已有的完整简写ref对象，不添加范围字段、不更改修订。宿主恢复准确原ref后仍按原页权限核对。';

function assertPageScope(page) {
  if (!page.scope || scopeFields.some(key => typeof page.scope[key] !== 'string' || !page.scope[key])) {
    throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '简写出处需要本页准确的共同存档范围');
  }
}

function compactRef(ref, scope) {
  if (!exactKeys(ref, refFields) || typeof ref.sourceId !== 'string' || !ref.sourceId
    || !Number.isSafeInteger(ref.revision) || ref.revision < 1
    || scopeFields.some(key => ref[key] !== scope[key])) {
    throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '简写出处必须来自本页同档的完整准确修订');
  }
  return { sourceId: ref.sourceId, revision: ref.revision };
}

function encodeCompactChapterPage(page, { compactRecallHints = false } = {}) {
  assertPageScope(page);
  const encoded = structuredClone(page), refs = new Map();
  for (const group of ['items', 'boundaryItems', 'rootSupportItems']) {
    if (page[group] === undefined) continue;
    if (!Array.isArray(page[group])) throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '章节原文列表格式无效');
    for (const row of encoded[group]) {
      const ref = row.ref;
      row.ref = compactRef(ref, page.scope);
      refs.set(keyOf(ref), structuredClone(ref));
    }
  }
  if (compactRecallHints && page.recallHints !== undefined) {
    if (!Array.isArray(page.recallHints)) throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '检索提示须为完整数组');
    for (const hint of encoded.recallHints) {
      hint.ref = compactRef(hint.ref, page.scope);
      if (!Array.isArray(hint.neighborOf)) throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '邻居关系须为完整ref数组');
      hint.neighborOf = hint.neighborOf.map(ref => compactRef(ref, page.scope));
    }
  }
  return { encoded, restore(ref) {
    if (!exactKeys(ref, compactFields) || !refs.has(keyOf(ref))) {
      throw memoryError('MEMORY_MODEL_LOCATOR_RESULT', '定位模型返回的简写出处不属于本页准确修订');
    }
    return structuredClone(refs.get(keyOf(ref)));
  } };
}

/** Explicit evaluation entry; no default locator, archive, budget, grant or
 * provider changes. Full refs remain private to this one page invocation. */
export function createCompactChapterModelLocator({ callModel, maxOutputTokens }) {
  return createCompactChapterLocator({ callModel, maxOutputTokens });
}

function createCompactChapterLocator({ callModel, maxOutputTokens, compactRecallHints = false }) {
  // Reuse the existing dependency check and the unchanged directory path.
  const ordinary = createChapterModelLocator({ callModel, maxOutputTokens });
  return async page => {
    if (page.kind !== 'chapter') return ordinary(page);
    const { encoded, restore } = encodeCompactChapterPage(page, { compactRecallHints });
    const locator = createChapterModelLocator({ maxOutputTokens, callModel: async request => {
      const messages = structuredClone(request.messages);
      messages[0].content += protocol;
      messages[1].content = JSON.stringify(encoded);
      const text = await callModel({ ...request, messages });
      let choice;
      try { choice = JSON.parse(text); }
      catch { throw memoryError('MEMORY_MODEL_LOCATOR_RESULT', '章节定位模型没有返回可解析的 JSON'); }
      // Preserve all other result fields for the existing choice validator.
      // Decoding an identifier is not permission to use a boundary/far source.
      if (choice?.anchor && Object.hasOwn(choice.anchor, 'ref')) choice.anchor.ref = restore(choice.anchor.ref);
      if (Array.isArray(choice?.contextRefs)) choice.contextRefs = choice.contextRefs.map(restore);
      return JSON.stringify(choice);
    } });
    return locator(page);
  };
}

/** Opt-in transport encoding for the complete navigation. Directory choices
 * remain nodeIds; all excerpts and candidate metadata stay in the request.
 * Existing chapter-only callers retain their original directory contract. */
export function createCompactNavigationModelLocator({ callModel, maxOutputTokens }) {
  return createCompactNavigationLocator({ callModel, maxOutputTokens });
}

/** Full hint refs use the same scope codec; hints still grant no choice permission. */
export function createBudgetedCompactNavigationModelLocator({ callModel, maxOutputTokens }) {
  const locate = createCompactNavigationLocator({ callModel, maxOutputTokens, compactRecallHints: true });
  Object.defineProperty(locate, 'measureResurfacePage', {
    value: createBudgetedCompactNavigationModelLocator.measureResurfacePage,
  });
  return locate;
}
// Pure codec metadata lets origin-bound callers measure without constructing a locator.
Object.defineProperty(createBudgetedCompactNavigationModelLocator, 'measureResurfacePage', {
  value: page => JSON.stringify(encodeCompactChapterPage(page, { compactRecallHints: true }).encoded).length,
});

/** Explicit successor keeps already-retrieved full directory hints, not new search authority. */
export function createDirectoryHintCompactNavigationModelLocator({ callModel, maxOutputTokens }) {
  const locate = createCompactNavigationLocator({ callModel, maxOutputTokens, compactRecallHints: true, compactDirectoryHints: true });
  for (const name of ['measureResurfacePage', 'measureDirectoryPage', 'retainDirectoryRecallHints'])
    Object.defineProperty(locate, name, { value: createDirectoryHintCompactNavigationModelLocator[name] });
  return locate;
}
Object.defineProperties(createDirectoryHintCompactNavigationModelLocator, {
  measureResurfacePage: { value: createBudgetedCompactNavigationModelLocator.measureResurfacePage },
  measureDirectoryPage: { value: page => JSON.stringify(encodeCompactDirectoryPage(page, true)).length },
  retainDirectoryRecallHints: { value: true },
});

function encodeCompactDirectoryPage(page, compactDirectoryHints) {
  assertPageScope(page);
  if (!Array.isArray(page.entries))
    throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '目录候选须为完整数组');
  const encoded = structuredClone(page);
  for (const entry of encoded.entries) {
    if (!Array.isArray(entry?.excerpts))
      throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '目录摘录须为完整数组');
    for (const excerpt of entry.excerpts) excerpt.ref = compactRef(excerpt?.ref, page.scope);
    if (compactDirectoryHints && entry.recallHints !== undefined) {
      if (!Array.isArray(entry.recallHints))
        throw memoryError('MEMORY_COMPACT_LOCATOR_PAGE', '目录检索提示须为完整数组');
      for (const hint of entry.recallHints) hint.ref = compactRef(hint.ref, page.scope);
    }
  }
  return encoded;
}

function createCompactNavigationLocator({ callModel, maxOutputTokens, compactRecallHints = false, compactDirectoryHints = false }) {
  const chapter = createCompactChapterLocator({ callModel, maxOutputTokens, compactRecallHints });
  const directory = createChapterModelLocator({ maxOutputTokens, callModel: request => {
    const messages = structuredClone(request.messages);
    messages[0].content += protocol + ' 目录选择仍只输出本页已有nodeId或空数组，不用简写ref代替nodeId。';
    if (compactDirectoryHints) messages[0].content += ' recallHints是已检索到的本entry范围内原句，排名只作相关线索、不证明同一物。保身份与后续事件原话；order是档案位置而非事件时间。提示ref不能作anchor/context；仍只选一个现有nodeId或未知。';
    return callModel({ ...request, messages });
  } });
  return async page => {
    if (page.kind !== 'directory') return chapter(page);
    return directory(encodeCompactDirectoryPage(page, compactDirectoryHints));
  };
}
