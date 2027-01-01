// Node host-only index; never part of Runtime public DTO or entry api.
const descriptors=new WeakMap();
export function registerNativeMemoryRuntime(runtime,descriptor){if(descriptors.has(runtime))throw new TypeError('native Runtime registration once');descriptors.set(runtime,descriptor);return runtime;}
export function readNativeMemoryDescriptor(runtime){return descriptors.get(runtime);}
