export const LEGACY_TEMPLATE_RUNTIME = 'rph';

/** 精确读取旧模板运行枚举，不接受近似名称或其它底座。 */
export function isLegacyTemplateRuntime(runtimeId) {
  return runtimeId === LEGACY_TEMPLATE_RUNTIME;
}

// Write the same serialized namespace even when a draft has no existing extension keys.
export function legacyStorageKey(...segments) {
  return ['rp', 'hub', ...segments].join('_');
}

/** 按完整 namespace 结构读取原模板扩展，保留原值供调用方决定优先级。 */
export function readLegacyTemplateExtension(extensions) {
  const key = legacyStorageKey('ui', 'templates');
  return extensions && Object.hasOwn(extensions, key) ? extensions[key] : undefined;
}
