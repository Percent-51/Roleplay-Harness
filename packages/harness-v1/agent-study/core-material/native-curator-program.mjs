/**
 * Staged native curator program: current @1/@2 behavior plus explicit @3 core
 * selection. It still delegates all source validation/material selection to the
 * pure native-curator-materials module and adds no取材/validator logic.
 */
import { prepareNativeCuratorMaterials, prepareNativeCuratorMaterialsV3 } from '../native-curator-materials.mjs';

const REQUEST_CONTRACT = 'native-curator-request@1';
const REQUEST_CONTRACT_V2 = 'native-curator-request@2';
const REQUEST_CONTRACT_V3 = 'native-curator-request@3';
const REQUEST_KEYS = ['contract', 'expectedSourceSha256', 'selectedEntryPointers'];
const REQUEST_KEYS_V2 = [...REQUEST_KEYS, 'selectedFragments'];
const REQUEST_KEYS_V3 = [...REQUEST_KEYS_V2, 'coreFields', 'partitionOrder'];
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
  const v3 = request.contract === REQUEST_CONTRACT_V3;
  const v2 = request.contract === REQUEST_CONTRACT_V2;
  const expectedKeys = v3 ? REQUEST_KEYS_V3 : (v2 ? REQUEST_KEYS_V2 : REQUEST_KEYS);
  if (Object.keys(request).length !== expectedKeys.length
      || !expectedKeys.every(key => Object.hasOwn(request, key))
      || (v3 ? request.contract !== REQUEST_CONTRACT_V3
        : (v2 ? request.contract !== REQUEST_CONTRACT_V2 : request.contract !== REQUEST_CONTRACT))) {
    fail('NATIVE_CURATOR_REQUEST_INVALID', v3 ? 'exact native-curator-request@3 fields required'
      : (v2 ? 'exact native-curator-request@2 fields required' : 'exact native-curator-request@1 fields required'));
  }
  const extracted = services.resources.readPackage(RESOURCE);
  const materials = v3
    ? prepareNativeCuratorMaterialsV3({
      extracted,
      expectedSourceSha256: request.expectedSourceSha256,
      selectedEntryPointers: request.selectedEntryPointers,
      selectedFragments: request.selectedFragments,
      coreFields: request.coreFields,
      partitionOrder: request.partitionOrder
    })
    : prepareNativeCuratorMaterials({
      extracted,
      expectedSourceSha256: request.expectedSourceSha256,
      selectedEntryPointers: request.selectedEntryPointers,
      ...(v2 ? { selectedFragments: request.selectedFragments } : {})
    });
  return { text: JSON.stringify(materials) };
}
