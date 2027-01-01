import { createNativeGalRuntime as createTransport } from './official-gal-pack-transport.mjs';
import { createNativeGalRuntime as createBindings } from './official-gal-pack-ui.mjs';

/** No start/activation or fake readiness: the original v2 port owns these. */
export function createNativeGalPackTransport(options) {
  return createTransport({ modules: {}, bindings: {} }).createPackTransport(options);
}

/** Caller supplies the original attached Session's services and actual port.
 * Exact native packUi stageScope/settings, not an empty stage-page registry. */
export function createNativeGalPackBindings({ bindings, packTransport, modules = {} }) {
  if (!packTransport?.service || typeof packTransport.available !== 'function' ||
      typeof packTransport.service.subscribe !== 'function') throw new TypeError('DSHT_GAL_PACK_PORT');
  return createBindings({ modules, bindings: { ...bindings, packTransport } });
}

/** Add original pack/settings inside the work owner's runtime-construction
 * seam, after its one Session input and RPC channel exist. No second Session
 * service cache or save state machine, and no change to the r3 owner module. */
export function createNativeGalPackWorkModules({ modules, packTransport }) {
  if (typeof modules?.createRuntime !== 'function') throw new TypeError('DSHT_GAL_PACK_WORK_MODULES');
  let bound;
  return { modules: { ...modules, createRuntime(input) {
    if (bound) throw new Error('DSHT_GAL_PACK_ALREADY_BOUND');
    bound = createNativeGalPackBindings({ bindings: input.bindings, packTransport });
    return modules.createRuntime({ ...input, bindings: { ...input.bindings, packTransport, ...bound } });
  } }, getBindings: () => bound };
}
