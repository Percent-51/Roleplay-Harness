import { createWorkUiClient } from '../../cooperative-rp-runtime/work-ui-client.mjs';
import { nativeViewUrl } from './view-policy.mjs';
export const YUNYANG_COMPOSED_WORK = 'yunyang-independent-c11';
export const YUNYANG_COMPOSED_VERSION = '0.1.0-alpha.23-composed-city';
export const YUNYANG_SELECTION_BINDING = Object.freeze({ selectionId: 'yunyang-independent-opening', selectionVersion: 'source-v69@1' });
export const YUNYANG_SURFACES = Object.freeze({ phone: 'yunyang-phone', map: 'city-scenes', messages: 'yunyang-messages' });
export const YUNYANG_CHANNEL_IDS = Object.freeze({ program: 'yunyang-c11-program-0.1', city: 'yunyang-c11-city-0.1', messages: 'yunyang-c11-messages-0.1' });
export const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
export const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const sameBinding = (a, b) => exact(a, Object.keys(b)) && Object.keys(b).every(key => a[key] === b[key]);
export function validateYunyangComposedGrants(grants) {
  if (!exact(grants, ['phone', 'map', 'messages'])) fail('WORK_UI_RESOURCE_INVALID', '须为同一组合文档的三个明确表面。');
  const channels = new Set(); let instance;
  for (const [key, surfaceId] of Object.entries(YUNYANG_SURFACES)) {
    const grant = grants[key];
    if (!exact(grant, ['binding', 'channelId'])) fail('WORK_UI_RESOURCE_INVALID', '表面只接受准确binding/channel。');
    createWorkUiClient({ binding: grant.binding, actions: [], views: [], transport: {} });
    if (grant.binding.workId !== YUNYANG_COMPOSED_WORK || grant.binding.workVersion !== YUNYANG_COMPOSED_VERSION
      || grant.binding.surfaceId !== surfaceId || instance && instance !== grant.binding.instanceId
      || typeof grant.channelId !== 'string' || !grant.channelId.trim() || channels.has(grant.channelId))
      fail('WORK_UI_BINDING_MISMATCH', '三面须为同一C11实例、不同原表面与通道。');
    instance = grant.binding.instanceId; channels.add(grant.channelId);
  }
  return structuredClone(grants);
}
export function validateYunyangComposedResource(resource) {
  if (!exact(resource, ['format', 'runtimeId', 'target', 'shellOrigin', 'document', 'channels'])
    || resource.format !== 'yunyang-composed-work-ui-resource@1' || resource.runtimeId !== 'cooperative-rp-runtime'
    || new URL(resource.shellOrigin).origin !== resource.shellOrigin || !exact(resource.document, ['url', 'moduleUrl'])
    || !exact(resource.channels, ['program', 'city', 'messages'])) fail('WORK_UI_RESOURCE_INVALID', '须供①实际完整云养resource。');
  validateYunyangTarget(resource.target);
  const documentUrl = nativeViewUrl(resource.document.url, resource.shellOrigin), moduleUrl = nativeViewUrl(resource.document.moduleUrl, resource.shellOrigin);
  if (new URL(documentUrl).origin !== new URL(moduleUrl).origin) fail('WORK_UI_RESOURCE_INVALID', '组合文档与模块须同获准来源。');
  for (const row of Object.values(resource.channels)) if (!exact(row, ['channelId', 'binding', 'actions', 'views'])) fail('WORK_UI_RESOURCE_INVALID', '通道须供准确原descriptor。');
  validateYunyangDescriptors(Object.fromEntries(Object.entries(resource.channels).map(([key, row]) => [key, { binding: row.binding, actions: row.actions, views: row.views }])), resource.target);
  validateYunyangComposedGrants(resourceGrants(resource));
  return structuredClone(resource);
}
export function resourceGrants(resource) { return Object.fromEntries(Object.entries({ phone: 'program', map: 'city', messages: 'messages' }).map(([key, name]) => [key, { binding: structuredClone(resource.channels[name].binding), channelId: resource.channels[name].channelId }])); }
export function validateYunyangTarget(target) {
  if (!exact(target, ['runtimeId', 'workId', 'sessionId', 'intent']) || target.runtimeId !== 'cooperative-rp-runtime'
    || target.workId !== YUNYANG_COMPOSED_WORK || target.intent !== 'resume' || typeof target.sessionId !== 'string' || !target.sessionId.trim()) fail('YUNYANG_SELECTION_RESULT', '创建确认未返回准确C11 resume目标。');
}
export function validateYunyangDescriptors(descriptors, target) {
  if (!exact(descriptors, ['program', 'city', 'messages'])) fail('YUNYANG_SELECTION_RESULT', '确认须供原三个descriptor。');
  const ids = { program: 'yunyang-phone', city: 'city-scenes', messages: 'yunyang-messages' };
  for (const [name, id] of Object.entries(ids)) {
    const row = descriptors[name];
    if (!exact(row, ['binding', 'actions', 'views']) || !sameBinding(row.binding, { workId: target.workId, workVersion: YUNYANG_COMPOSED_VERSION, instanceId: target.sessionId, surfaceId: id })
      || !['actions', 'views'].every(key => Array.isArray(row[key]) && row[key].every(item => typeof item === 'string' && item.trim()) && new Set(row[key]).size === row[key].length)) fail('YUNYANG_SELECTION_RESULT', '三个descriptor未绑定确认的新档。');
  }
}
export function validateSelectionBinding(binding) {
  if (!sameBinding(binding, YUNYANG_SELECTION_BINDING)) fail('YUNYANG_SELECTION_BINDING', '问卷须使用原选择binding。');
  return structuredClone(binding);
}
export function validateConfirmedSelection(value, requestId) {
  if (!exact(value, ['binding', 'requestId', 'status', 'target', 'descriptors', 'openingInput']) || !sameBinding(value.binding, YUNYANG_SELECTION_BINDING)
    || value.requestId !== requestId || value.status !== 'confirmed' || typeof value.openingInput !== 'string') fail('YUNYANG_SELECTION_RESULT', '须为原创建确认回执。');
  validateYunyangTarget(value.target); validateYunyangDescriptors(value.descriptors, value.target); return structuredClone(value);
}

export const viewSets = Object.freeze({
  phone: Object.freeze(['gift-inventory', 'gift-shop', 'wish-rewards', 'daily-tasks', 'daily-control', 'itinerary', 'touch']),
  map: Object.freeze(['city-options']),
  messages: Object.freeze(['messages']),
});
const actionSets = { phone: ['gift.appear', 'wish.claim', 'daily.order', 'itinerary.queue', 'touch.apply'], map: ['city.go'], messages: ['message.send'] };
export function validateYunyangComposedSurface(key, surface, grant) {
  if (!sameBinding(surface?.binding, grant.binding) || !Array.isArray(surface.views) || !Array.isArray(surface.actions)
    || !viewSets[key].every(id => surface.views.includes(id)) || !actionSets[key].every(id => surface.actions.includes(id)))
    fail('WORK_UI_DESCRIPTOR_INVALID', '完整三面须供原动作、touch与公开读面。');
}
