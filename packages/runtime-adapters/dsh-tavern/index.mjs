import { createDshTavernAdapterCore } from './adapter.mjs';
import { createManagedDshTavernService } from './managed-service.mjs';
import { createNativeApi } from './native-api.mjs';
import { createNativeDriver } from './native-driver.mjs';

export function createDshTavernAdapter(options = {}) {
  const service = options.service || createManagedDshTavernService(options);
  const api = options.api || createNativeApi({ service, request: options.request });
  const native = options.native || createNativeDriver({ service, api });
  return Object.assign(createDshTavernAdapterCore({ service, native }), {
    importCard: input => native.importCard(input),
  });
}
