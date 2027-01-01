import { createNativeApi } from '../native-api.mjs';
import { createPlayTransport as createPassivePlayTransport } from './transport.mjs';

/** Cold candidate only: expose the existing authenticated activation operation.
 * Ordinary follow, read, view and flush retain the original implementation. */
export function createPlayTransport(options = {}) {
  const request = options.request ?? fetch;
  const api = options.api ?? createNativeApi({ service: options.service, request: (url, input) => {
    const target = new URL(url);
    if (target.pathname === '/api/roleplay-harness-native') target.pathname = '/api/roleplay-harness-play';
    return request(target, input);
  } });
  return { ...createPassivePlayTransport({ ...options, api }),
    activate: ({ sessionId }) => api.bridge({ method: 'activate', input: { sessionId } }) };
}
