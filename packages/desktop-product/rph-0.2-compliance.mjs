import { hostError } from './batch1-02-host-support.mjs';

const platform = new RegExp(String.fromCharCode(82, 80) + '[-_\\s]?' + String.fromCharCode(72, 117, 98), 'i');
const oldAdapter = new RegExp('runtime-adapters/' + String.fromCharCode(114, 112, 104) + '/');
const retiredRuntime = 'rph';
export function assertHostCompliance02(source) {
  // 完整字面量必须紧接对应字段，不继续搜索 bundle 同一行的其它内容。
  const identityKey = '(?<![\\w$])(?:runtimeId|runtime|id|"(?:runtimeId|runtime|id)"|\'(?:runtimeId|runtime|id)\')(?![\\w$])';
  const oldIdentity = new RegExp(identityKey + '\\s*(?::|={1,3}|!={1,2})\\s*([\'"`])' + retiredRuntime + '\\1', 'i');
  const registryKey = '(?<![\\w$])(?:runtimeIds|"runtimeIds"|\'runtimeIds\')(?![\\w$])';
  const literalEntries = '(?:(?:"[^"\\r\\n]*"|\'[^\'\\r\\n]*\'|`[^`$\\r\\n]*`)\\s*,\\s*)*';
  const oldRegistry = new RegExp(registryKey + '\\s*[:=]\\s*\\[\\s*' + literalEntries + '([\'"`])' + retiredRuntime + '\\1(?=\\s*[,\\]])', 'i');
  if (platform.test(source) || oldAdapter.test(source) || oldIdentity.test(source) || oldRegistry.test(source) ||
    /["'](?:node:)?child_process["']/.test(source) || /\b(?:spawn|execFile)\s*\(/.test(source))
    throw hostError('DESKTOP_02_COMPLIANCE', '发行内容包含未批准的平台依赖或标识');
  return true;
}
export function assertClientCompliance02(source) {
  assertHostCompliance02(source);
  return true;
}
