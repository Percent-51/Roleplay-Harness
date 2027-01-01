import { spawn } from 'node:child_process';
import { ManagedService as OriginalManagedService } from '../../sillytavern/managed-service.mjs';
import { ST_NATIVE_EDITING_BINDING_ENV, validateStNativeEditingBinding } from './bootstrap.mjs';

/** Trusted Node serviceFactory seam; no HTTP/function transport or runtime source writes. */
export function createStNativeEditingServiceFactory({ binding, ManagedService = OriginalManagedService, spawnImpl } = {}) {
  if (typeof ManagedService !== 'function' || (spawnImpl !== undefined && typeof spawnImpl !== 'function')) {
    throw new TypeError('原 ManagedService/spawnImpl 必须可调用');
  }
  if (binding === undefined) return options => new ManagedService({ ...options, ...(spawnImpl !== undefined && { spawnImpl }) });
  const serialized = JSON.stringify(validateStNativeEditingBinding(binding));
  return options => {
    const originalSpawn = spawnImpl ?? options.spawnImpl ?? spawn;
    if (typeof originalSpawn !== 'function') throw new TypeError('原 spawnImpl 必须可调用');
    return new ManagedService({ ...options, spawnImpl(command, args, spawnOptions) {
      const env = spawnOptions.env;
      if (Object.hasOwn(env, ST_NATIVE_EDITING_BINDING_ENV) && env[ST_NATIVE_EDITING_BINDING_ENV] !== serialized) {
        throw Object.assign(new Error('当前 native child 已有不同编辑 binding'), { code: 'ST_EDIT_CHILD_BINDING_CONFLICT' });
      }
      return originalSpawn.call(this, command, args, { ...spawnOptions, env: { ...env, [ST_NATIVE_EDITING_BINDING_ENV]: serialized } });
    } });
  };
}
