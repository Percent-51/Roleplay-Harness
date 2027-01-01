import { createUnifiedDshTavernAdapter as createOriginal } from './index.mjs';
import { createQuiescentPlayAdapter } from './quiescent-play.mjs';

/** Uninstalled cold entry. Same options, synchronous factory and original
 * service/legacy/lifecycle closures. No new native plugin or profile overlay. */
export function createUnifiedDshTavernAdapter(options = {}) {
  return createQuiescentPlayAdapter(undefined, () => createOriginal(options));
}
