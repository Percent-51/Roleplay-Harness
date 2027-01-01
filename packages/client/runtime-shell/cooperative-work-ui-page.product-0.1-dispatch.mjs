import { createYunyangComposedClose } from './yunyang-composed-close.product-0.1-r2.mjs';
import { createCooperativeWorkUiPageBinding } from './cooperative-work-ui-page.mjs';
import { createYunyangComposedPageBinding } from './yunyang-composed-page.product-0.1.mjs';
import { validateYunyangComposedResource } from './yunyang-composed-grants.product-0.1.mjs';
import { hasWorkUiTarget } from './work-ui-diagnostics.mjs';

/** Stable dispatcher; neither a new play controller nor a hot global resource lookup. */
export function createOriginalWorkUiPageDispatcher({ legacy, composed }) {
  const prior = createCooperativeWorkUiPageBinding(legacy);
  const next = createYunyangComposedPageBinding({ ...composed, makeClose: composed.makeClose ?? createYunyangComposedClose });
  const listeners = new Set();
  let resource = composed.resource, target = null, operation = 0, state = { error: null, notice: null };
  const matches = input => resource?.target && input?.runtimeId === resource.target.runtimeId && input.workId === resource.target.workId && input.sessionId === resource.target.sessionId;
  const snapshotFor = input => (matches(input) ? next : prior).getSnapshotFor(input);
  const publish = () => {
    state = target ? snapshotFor(target) : prior.getSnapshot();
    for (const listener of listeners) listener();
  };
  prior.subscribe(publish); next.subscribe(publish);
  return {
    getSnapshot: () => state,
    getSnapshotFor: snapshotFor,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    setResource(value) { const fixed = validateYunyangComposedResource(value); next.setResource(fixed); resource = fixed; },
    matchesSurface: surface => next.matchesSurface(surface) || prior.matchesSurface(surface),
    attachFrame(frame) { if (next.matchesSurface({ url: frame?.src })) next.attachFrame(frame); else prior.attachFrame(frame); },
    wrap(playService) {
      const a = prior.wrap(playService), b = next.wrap(playService);
      return { ...playService, ...Object.fromEntries(['playOpen','playRead','playSubmit','playCancel','playAction','playClose']
        .filter(method => typeof playService[method] === 'function').map(method => [method, async (input, context) => {
          const owner = ++operation;
          if (hasWorkUiTarget(input)) { target = { runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId }; publish(); }
          const result = await (matches(input) ? b : a)[method](input, context);
          if (owner === operation && hasWorkUiTarget(result)) { target = { runtimeId: result.runtimeId, workId: result.workId, sessionId: result.sessionId }; publish(); }
          return result;
        }])) };
    },
  };
}
