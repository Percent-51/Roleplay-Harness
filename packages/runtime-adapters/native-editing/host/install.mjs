import { createNativeEditingHttpHandler, NATIVE_EDITING_ENDPOINT } from './http.mjs';

export const NATIVE_EDITING_BOOT_GLOBAL = '__RPH_NATIVE_EDITING__';

/** Entry supplies the actual native owners; this registers no server or new gateway methods. */
export function installNativeEditingHost(ctx, config = {}, onDiagnostic = () => {}) {
  if (config?.enabled !== true) return null;
  const service = config.service;
  if (service?.contract !== 'native-editing-host@1') throw new TypeError('actual host-only native editing service required');
  return ctx.inject(['webServer','connection'],scope => {
    const webServer = scope.get('webServer'), connection = scope.get('connection');
    const handler = createNativeEditingHttpHandler({ service,connection,onDiagnostic,
      ...(config.maxBodyBytes === undefined ? {} : {maxBodyBytes:config.maxBodyBytes}) });
    scope.effect(() => webServer.register({kind:'exact',path:NATIVE_EDITING_ENDPOINT,handler}));
    scope.on('webserver/index-inject',table => table.push({kind:'global',name:NATIVE_EDITING_BOOT_GLOBAL,
      value:{endpoint:NATIVE_EDITING_ENDPOINT,instanceId:service.instanceId,capabilities:service.capabilities}}));
  });
}
