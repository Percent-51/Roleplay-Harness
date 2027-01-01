import { withFinalNativeShutdown as withReadyShutdown } from './final-shutdown-service.candidate.mjs';

/** Before this generation ever receives an authenticated native URL, retain
 * the original startup-failure shutdown route. A received URL remains on the
 * original service through health failures, so those still require the gate. */
export function withFinalNativeShutdown(service, options) {
  const ready = withReadyShutdown(service, options);
  return new Proxy(ready, { get(target, property, receiver) {
    if (property === 'stop') return () => service.webUrl ? ready.stop() : service.stop();
    return Reflect.get(target, property, receiver);
  } });
}
