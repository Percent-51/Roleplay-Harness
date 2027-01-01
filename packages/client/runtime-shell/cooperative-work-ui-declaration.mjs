const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const invalid = () => {
  const message = '作品程序UI声明与当前作品或会话不一致。';
  throw Object.assign(new Error(message), { code: 'INVALID_RUNTIME_REPLY', publicMessage: message,
    statusCode: 502, retryable: false });
};

/** 只复制可信准确实例的公开声明；省略字段由caller保留旧合同，不在这里推断none。 */
export function validateCooperativeWorkUiDeclaration(value, snapshot) {
  if (exact(value, ['state']) && value.state === 'none') return { state: 'none' };
  if (!exact(value, ['state', 'surfaces']) || value.state !== 'declared'
    || !Array.isArray(value.surfaces) || value.surfaces.length === 0) invalid();
  const surfaceIds = new Set();
  const surfaces = Array.from(value.surfaces, binding => {
    if (!exact(binding, bindingKeys) || !bindingKeys.every(key => text(binding[key]))
      || binding.workId !== snapshot?.workId || binding.instanceId !== snapshot?.sessionId
      || surfaceIds.has(binding.surfaceId)) invalid();
    surfaceIds.add(binding.surfaceId);
    return Object.fromEntries(bindingKeys.map(key => [key, binding[key]]));
  });
  return { state: 'declared', surfaces };
}
