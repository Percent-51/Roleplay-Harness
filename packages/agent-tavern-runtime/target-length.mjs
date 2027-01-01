import { failure, object } from './protocol.mjs';

export function validateTargetLength(value) {
  if (!object(value) || !Object.keys(value).length ||
    Object.keys(value).some(key => !['min', 'max'].includes(key)) ||
    Object.values(value).some(bound => !Number.isSafeInteger(bound) || bound < 1) ||
    value.min !== undefined && value.max !== undefined && value.max < value.min)
    throw failure('TARGET_LENGTH_INVALID', '目标字数需要明确正整数min或max，双侧声明时min不大于max');
  return { ...(value.min === undefined ? {} : { min: value.min }), ...(value.max === undefined ? {} : { max: value.max }) };
}

export function targetLengthLabel(target) {
  validateTargetLength(target);
  return target.min === undefined ? `不超过${target.max}` : target.max === undefined ? `不少于${target.min}` : `${target.min}–${target.max}`;
}

export function resolveTargetLength(pack, hostValue) {
  const value = hostValue === undefined ? pack.targetLength : hostValue;
  return value === undefined || value === null ? null : validateTargetLength(value);
}

export function measureTargetLength(text, targetLength = null) {
  const target = targetLength === null ? null : validateTargetLength(targetLength);
  const actualLength = Array.from(text.replace(/\s/gu, '')).length;
  return { unit: 'unicode-non-whitespace', actualLength, targetLength: target,
    withinTarget: target === null ? null : (target.min === undefined || actualLength >= target.min) &&
      (target.max === undefined || actualLength <= target.max) };
}
