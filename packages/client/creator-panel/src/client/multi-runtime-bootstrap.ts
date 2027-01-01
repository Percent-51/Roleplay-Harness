import { installConfiguredUnifiedRuntimeShell } from '../../../runtime-shell/configured-unified';
import { installRuntimeShellClient } from '../../../runtime-shell/register';
import { createRuntimeHttpService } from '../../../runtime-shell/transport.mjs';
import { resolveRuntimeIds } from '../../../runtime-shell/runtime-registry.mjs';

/** Only the configured host publishes this non-secret capability in its boot document. */
export function installConfiguredRuntimeShell(ctx: any, boot: any = (globalThis as any).__RPH_MULTI_RUNTIME__) {
  if (installConfiguredUnifiedRuntimeShell(ctx, { libraryBoot: boot })) return true;
  if (boot === undefined) return false;
  if (boot?.enabled !== true || boot.endpoint !== '/api/multi-runtime') {
    throw new TypeError('Invalid multi-runtime host boot capability');
  }
  installRuntimeShellClient(ctx, {
    runtimeIds: resolveRuntimeIds(boot.runtimeIds),
    service: createRuntimeHttpService({ endpoint: boot.endpoint }),
    onDiagnostic: (error: unknown) => console.error('multi-runtime:', error),
  });
  return true;
}
