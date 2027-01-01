/**
 * Native curator program entry.
 *
 * Same public shape as the existing programs: one user JSON message in,
 * { text } out. It reads the fixed host-provided resource, delegates the actual
 * material selection to the frozen pure core, and adds no取材/validator logic.
 */
import { prepareNativeCuratorMaterials } from '../native-curator-materials.mjs';

const REQUEST_CONTRACT = 'native-curator-request@1';
const REQUEST_CONTRACT_V2 = 'native-curator-request@2';
const REQUEST_KEYS = ['contract', 'expectedSourceSha256', 'selectedEntryPointers'];
const REQUEST_KEYS_V2 = [...REQUEST_KEYS, 'selectedFragments'];
const RESOURCE = 'native-source.json';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

export function execute(packet, services) {
  if (!Array.isArray(packet?.messages) || packet.messages.length !== 1 ||
      packet.messages[0]?.role !== 'user' || typeof packet.messages[0].content !== 'string') {
    fail('NATIVE_CURATOR_REQUEST_INVALID', 'expected exactly one user JSON message');
  }
  const request = JSON.parse(packet.messages[0].content);
  if (!isPlainObject(request)) fail('NATIVE_CURATOR_REQUEST_INVALID', 'request must be an object');
  const v2 = request.contract === REQUEST_CONTRACT_V2;
  const expectedKeys = v2 ? REQUEST_KEYS_V2 : REQUEST_KEYS;
  if (Object.keys(request).length !== expectedKeys.length
      || !expectedKeys.every(key => Object.hasOwn(request, key))
      || (v2 ? request.contract !== REQUEST_CONTRACT_V2 : request.contract !== REQUEST_CONTRACT)) {
    fail('NATIVE_CURATOR_REQUEST_INVALID', v2 ? 'exact native-curator-request@2 fields required' : 'exact native-curator-request@1 fields required');
  }
  const extracted = services.resources.readPackage(RESOURCE);
  const materials = prepareNativeCuratorMaterials({
    extracted,
    expectedSourceSha256: request.expectedSourceSha256,
    selectedEntryPointers: request.selectedEntryPointers,
    ...(v2 ? { selectedFragments: request.selectedFragments } : {})
  });
  return { text: JSON.stringify(materials) };
}
