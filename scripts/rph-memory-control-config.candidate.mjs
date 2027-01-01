const keys = (value, shape) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === shape.length && shape.every(key => Object.hasOwn(value, key));
const id = value => typeof value === 'string' && value.trim() && !value.includes('*');

/** Trusted one-launch scope only. It does not open a store or enable player consent. */
export function validateRphMemoryControl(spec) {
  const reject = detail => { throw Object.assign(new Error(`rph.memoryControl: ${detail}`), { code: 'RPH_MEMORY_CONTROL_CONFIG' }); };
  if (keys(spec, ['enabled']) && spec.enabled === false) return { enabled: false };
  if (!keys(spec, ['enabled', 'audience', 'scopes']) || spec.enabled !== true || spec.audience !== 'public-narrative'
    || !Array.isArray(spec.scopes) || !spec.scopes.length) reject('enabled:true requires public-narrative and exact scopes');
  const seen = new Set();
  const scopes = spec.scopes.map(row => {
    if (!keys(row, ['workId', 'sessionId', 'branchId']) || !Object.values(row).every(id)) reject('scope must specify the exact native work/session/branch');
    const { workId, sessionId, branchId } = row;
    if (sessionId !== (branchId === 'main' ? workId : `${workId}__branch__${branchId}`)) reject('scope session does not match its native work and branch');
    const key = JSON.stringify([workId, sessionId, branchId]);
    if (seen.has(key)) reject('duplicate native scope');
    seen.add(key);
    return { workId, sessionId, branchId };
  });
  return { enabled: true, audience: 'public-narrative', scopes };
}
