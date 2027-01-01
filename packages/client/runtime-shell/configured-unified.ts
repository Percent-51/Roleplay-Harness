import { installUnifiedRuntimeShellClient } from './register-unified';
import { createConfiguredUnifiedPlayOptions } from './configured-play-options.mjs';

/** 未声明新能力时完全让原bootstrap继续；明确新能力无效时不降级原完整页。 */
export function installConfiguredUnifiedRuntimeShell(ctx: any, options: any = {}) {
  const props = createConfiguredUnifiedPlayOptions(options);
  if (props === null) return false;
  installUnifiedRuntimeShellClient(ctx, props);
  return true;
}
