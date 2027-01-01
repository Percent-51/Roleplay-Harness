const fail = message => Object.assign(new Error(message), { code: 'MANAGED_INSTANCE_CONFIG' });
export function validateStMemory(memory) {
  const keys = memory && typeof memory === 'object' && !Array.isArray(memory) ? Object.keys(memory).sort().join(',') : '';
  if (memory?.enabled === false && keys === 'enabled') return;
  if (memory?.enabled === true && memory.audience === 'public-narrative' && keys === 'audience,enabled') return;
  throw fail('sillytavern.memory requires {enabled:false} or {enabled:true,audience:"public-narrative"}');
}
