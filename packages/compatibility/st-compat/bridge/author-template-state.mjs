// Standalone: the host verifies the original slot and supplies only fields
// readable by this mount. Never take the index from the displayed order.
export function projectAuthorTemplateState(entry) {
  if (!entry || !['id', 'scope', 'slot', 'values'].every(key => Object.hasOwn(entry, key)))
    throw new TypeError('作者底栏需要已绑定的模板及其当前变量');
  const { id, scope, slot, values } = entry;
  if (typeof id !== 'string' || !id.trim() || scope !== 'character' ||
      !Number.isSafeInteger(slot) || slot < 0 || slot >= 0xffffffff)
    throw new TypeError('作者底栏需要明确的角色模板和原声明位置');
  if (!values || typeof values !== 'object' || Array.isArray(values))
    throw new TypeError('模板变量需要当前可读字段对象');

  function snapshot(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (Array.isArray(value)) return Object.freeze(value.map(snapshot));
    if (typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      throw new TypeError('模板字段必须是 JSON 值');
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, child]) => [key, snapshot(child)])));
  }

  const uiTemplates = Array(slot).fill(Object.freeze({}));
  uiTemplates.push(Object.freeze({ id, scope, variableState: snapshot(values) }));
  return Object.freeze({ currentCharacter: Object.freeze({ uiTemplates: Object.freeze(uiTemplates) }) });
}
