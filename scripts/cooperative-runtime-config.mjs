import { isAbsolute } from 'node:path';

const fail = () => { throw Object.assign(new Error('Explicit cooperative config requires sta1n-official, absolute dataRoot/workFile and unique fixed instances/modes'), { code: 'COOPERATIVE_LAUNCH_CONFIG' }); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function validateCooperativeLaunchConfig(value) {
  const keys = ['enabled', 'backend', 'dataRoot', 'instances'];
  for (const key of ['requestState', 'groundPlayerActions', 'requireGroundedSpeech', 'authorWorkshop']) {
    if (!value || !Object.hasOwn(value, key)) continue;
    if (typeof value[key] !== 'boolean') fail();
    keys.push(key);
  }
  if (value && Object.hasOwn(value, 'narration')) {
    const narration = value.narration;
    const ids = narration?.runtimeIds;
    const selected = narration && Object.hasOwn(narration, 'runtimeIds');
    if (!exact(narration, selected ? ['provider', 'voice', 'runtimeIds'] : ['provider', 'voice'])
      || (selected && (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length
        || ids.some(id => !['cooperative-rp-runtime', 'rph'].includes(id))))
      || narration.provider !== 'windows-local'
      || typeof narration.voice !== 'string' || !narration.voice.trim() || narration.voice !== narration.voice.trim()) {
      throw Object.assign(new Error('Narration requires windows-local and an exact installed voice name'), { code: 'COOPERATIVE_LAUNCH_CONFIG' });
    }
    keys.push('narration');
  }
  if (!exact(value, keys) || value.enabled !== true
    || value.backend !== 'sta1n-official' || typeof value.dataRoot !== 'string' || !isAbsolute(value.dataRoot)
    || !Array.isArray(value.instances) || !value.instances.length) fail();
  const ids = new Set();
  for (const row of value.instances) {
    const rowKeys = ['workFile', 'instanceId', 'supportedModes'];
    for (const key of ['programBundleId', 'sessionTitle']) if (row && Object.hasOwn(row, key)) {
      if (typeof row[key] !== 'string' || !row[key].trim()) fail(); rowKeys.push(key);
    }
    if (!exact(row, rowKeys) || typeof row.workFile !== 'string' || !isAbsolute(row.workFile)
      || typeof row.instanceId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.instanceId) || ids.has(row.instanceId)
      || !Array.isArray(row.supportedModes) || !row.supportedModes.length || new Set(row.supportedModes).size !== row.supportedModes.length
      || row.supportedModes.some(mode => !['auto', 'low', 'medium', 'high'].includes(mode))) fail();
    ids.add(row.instanceId);
  }
  return structuredClone(value);
}
