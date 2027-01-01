import { startNativeTextTransport } from './native-text-transport.mjs';

export const CURRENT_PRODUCT_MODEL = 'roleplay-harness-current';

/** Native text consumers select a stable local name; each new call uses current product settings. */
export async function startDesktopNativeTextTransport({ modelService, sdk, port, allowedOrigins = [],
  defaultMaxTokens = 4096, onCall } = {}) {
  if ([4680, 59410, 64720].includes(port)) throw new Error('ISOLATED_PORT_REQUIRED');
  return startNativeTextTransport({
    port, allowedOrigins, defaultMaxTokens, sdk, models: [CURRENT_PRODUCT_MODEL],
    recordUpstreamStatus: true, nativeStopSequences: true,
    ...(onCall === undefined ? {} : { onCall }),
    async prepareCall(_alias, { controls, signal }) {
      const prepared = typeof modelService.prepareCall === 'function'
        ? await modelService.prepareCall(undefined, controls, signal)
        : await modelService.prepare();
      return { ...prepared.metadata, stream: options => prepared.stream(options) };
    },
  });
}
