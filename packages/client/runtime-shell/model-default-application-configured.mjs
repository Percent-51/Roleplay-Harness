import { createNormalModelApplicationBrowser } from '../../desktop-product/normal-model-application-browser.mjs';
/** Same official browser adapter; construction is request-free and adds no lifecycle owner. */
export function createConfiguredNormalModelApplicationOptions({
  boot = globalThis.__RPH_MODEL_DEFAULT_APPLICATION__,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (boot === undefined || boot === null) return {};
  const adapter = createNormalModelApplicationBrowser(boot, { fetch: fetchImpl });
  return { modelDefaultApplication: adapter };
}
