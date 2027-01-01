import * as cordis from './remote/cordis.mjs';
import { createNativeModule as createConnection } from './remote/dsh-client-connection.mjs';
import { createNativeModule as createRegistry } from './remote/dsh-typert-registry.mjs';
import { createNativeModule as createGateway } from './remote/dsh-api-gateway.mjs';
import { createNativeModule as createRemote } from './remote/dsh-tavern-remote.mjs';
import * as zod from './remote/zod.mjs';

export function createGalRemoteModules() {
  const connection = createConnection(), registry = createRegistry({ modules: { '@deepseek-ai/cordis': cordis, zod } }),
    gateway = createGateway({ modules: { '@deepseek-ai/cordis': cordis } }),
    remote = createRemote({ modules: { '@deepseek-ai/dsh-api-gateway/client': gateway } });
  return { cordis, connection, registry, gateway, remote };
}
