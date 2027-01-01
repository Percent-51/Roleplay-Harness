import { assertLegacyWorkshopJson, legacyWorkshopError } from './variables.mjs';

// Shared line grammar from the legacy XML/triple-marker update consumer.
export function parseLegacyWorkshopUpdateLines(body, protocolId) {
  const lines = body.trim().split(/\r?\n/), rawValues = {};
  for (const line of lines) {
    const match = /^([A-Za-z][\w]*)=(.*)$/.exec(line);
    if (!match || Object.hasOwn(rawValues, match[1]))
      throw legacyWorkshopError('LEGACY_WORKSHOP_UPDATE', '状态块含坏行或重复字段', { protocolId });
    rawValues[match[1]] = match[2].trim();
  }
  assertLegacyWorkshopJson(rawValues);
  return rawValues;
}
