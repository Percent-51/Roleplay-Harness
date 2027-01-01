import * as nativeHttp from './official-gal-http.mjs';
import { createGalWorkRpc } from './gal-work-rpc.mjs';

export function createNativeGalWorkRpc(input) {
  return createGalWorkRpc({ ...input, nativeHttp });
}
