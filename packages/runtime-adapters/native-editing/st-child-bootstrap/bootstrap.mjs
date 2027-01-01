import path from 'node:path';

export const ST_NATIVE_EDITING_BINDING_ENV = 'RPH_ST_NATIVE_EDITING_BINDING_V1';
export const ST_CHILD_BOOTSTRAP_CONTRACT = 'st-native-editing-child-bootstrap@1';
const fail = message => Object.assign(new Error(message), { code: 'ST_EDIT_CHILD_BINDING' });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value);
const cardName = value => identifier(value) && path.basename(value) === value && !/[\\/<>:"|?*]/.test(value) && value !== '.' && value !== '..';

/** Only a trusted parent Node caller supplies this public binding. */
export function validateStNativeEditingBinding(binding) {
  const keys = ['instanceId', 'generation', 'userHandle', 'cardWorkIds', 'settings'];
  if (!object(binding) || Object.keys(binding).length !== keys.length || keys.some(key => !Object.hasOwn(binding, key)) ||
      !identifier(binding.instanceId) || !identifier(binding.generation) || !identifier(binding.userHandle) ||
      typeof binding.settings !== 'boolean' || !Array.isArray(binding.cardWorkIds) ||
      binding.cardWorkIds.some(value => !cardName(value)) || new Set(binding.cardWorkIds).size !== binding.cardWorkIds.length) {
    throw fail('明确的 instance/generation/认证用户/卡白名单/settings 授权必需');
  }
  return Object.freeze({ instanceId: binding.instanceId, generation: binding.generation, userHandle: binding.userHandle,
    cardWorkIds: Object.freeze([...binding.cardWorkIds]), settings: binding.settings });
}

export function readStNativeEditingBinding(env) {
  if (!Object.hasOwn(env, ST_NATIVE_EDITING_BINDING_ENV)) return null;
  const serialized = env[ST_NATIVE_EDITING_BINDING_ENV];
  if (typeof serialized !== 'string') throw fail('原 child binding 必须是 JSON 字符串');
  return validateStNativeEditingBinding(JSON.parse(serialized));
}

/** Invoked in the actual native child, after original CLI globals are set. */
export function initializeStChildNativeEditing({ env = process.env, globals = globalThis, configure }) {
  const binding = readStNativeEditingBinding(env);
  if (binding === null) return null;
  if (typeof configure !== 'function' || typeof globals.DATA_ROOT !== 'string' || !globals.DATA_ROOT ||
      !object(globals.COMMAND_LINE_ARGS) || globals.COMMAND_LINE_ARGS.dataRoot !== globals.DATA_ROOT) {
    throw Object.assign(new Error('原 CLI/DATA_ROOT 必须先在同 native child 初始化'), { code: 'ST_EDIT_CHILD_INITIALIZATION' });
  }
  const approvedCards = new Set(binding.cardWorkIds);
  return configure({ instanceId: binding.instanceId, generation: binding.generation, stockCas: false,
    assertAuthorized(request, scope) {
      const user = request?.user;
      if (user?.profile?.handle !== binding.userHandle || user.profile.enabled !== true ||
          !object(user.directories) || !path.isAbsolute(user.directories.root ?? '') ||
          !path.isAbsolute(user.directories.characters ?? '') || scope?.instanceId !== binding.instanceId ||
          scope.runtimeId !== 'sillytavern') return false;
      return scope.kind === 'settings' ? binding.settings === true : scope.kind === 'card' && approvedCards.has(scope.workId);
    },
  });
}
