// Host-private actual store context capability. Never added to entry api.
const owners=new WeakMap();
export function registerStoreContext(store,capture){if(owners.has(store)||typeof capture!=='function')throw new TypeError('actual store context owner required');owners.set(store,capture);return store;}
export function captureStoreContext(store,instanceId){const capture=owners.get(store);if(!capture)throw Object.assign(new Error('prepared Runtime requires actual owned store context'),{code:'NATIVE_STORE_CONTEXT_REQUIRED'});return capture(instanceId);}
