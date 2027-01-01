import { assertStJson, stError } from '../st-shell-semantics.mjs';

/** Original keys remain separate path segments; dots in a key are not separators. */
export function editStState(state, { path, value }) {
  assertStJson(value);
  if (!Array.isArray(path) || !path.length || path.some(key => typeof key !== 'string' || /^(?:__proto__|prototype|constructor)$/.test(key)))
    throw stError('ST_STATE_EDIT_PATH', '须使用原键组成的非空路径数组');
  const next = structuredClone(state); let parent = next;
  for (const key of path.slice(0, -1)) {
    if (parent === null || typeof parent !== 'object' || !Object.hasOwn(parent, key) || Array.isArray(parent) && !/^(?:0|[1-9]\d*)$/.test(key))
      throw stError('ST_STATE_EDIT_PATH', '原变量路径不存在');
    parent = parent[key];
  }
  const key = path.at(-1);
  if (parent === null || typeof parent !== 'object' || !Object.hasOwn(parent, key) || Array.isArray(parent) && !/^(?:0|[1-9]\d*)$/.test(key))
    throw stError('ST_STATE_EDIT_PATH', '原变量路径不存在');
  const previous = parent[key];
  if (previous !== null && typeof previous === 'object' || value !== null && typeof value === 'object')
    throw stError('ST_STATE_EDIT_CONTAINER', '变量面板只编辑现有叶值，不替换复合结构');
  if (previous === null ? value !== null : typeof previous !== typeof value) throw stError('ST_STATE_EDIT_TYPE', '变量值类型须与原值一致');
  parent[key] = value; return next;
}

export function stStateLeaves(value, path = [], result = []) {
  if (value !== null && typeof value === 'object') for (const [key, child] of Object.entries(value)) stStateLeaves(child, [...path, key], result);
  else result.push({ path, value });
  return result;
}
