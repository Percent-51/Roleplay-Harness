import { createHash } from 'node:crypto';

export const SOURCE_RULE_CONTRACT = 'native-source-rule-selection@1';
const HASH = /^[a-f0-9]{64}$/u;
const sha = value => createHash('sha256').update(value).digest('hex');
const reject = () => { throw Object.assign(new Error('invalid explicit native source rule selection'), { code: 'NATIVE_SOURCE_RULE_INVALID' }); };
const exact = (value, keys) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) reject();
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || keys.some(key => !own.includes(key))) reject();
  for (const key of own) {
    const row = Object.getOwnPropertyDescriptor(value, key);
    if (!row?.enumerable || !Object.hasOwn(row, 'value')) reject();
  }
};

export function validateSourceRuleSelection(descriptor, { candidateSha256, document } = {}) {
  exact(descriptor, ['contract', 'candidateSha256', 'rules']);
  if (descriptor.contract !== SOURCE_RULE_CONTRACT || typeof descriptor.candidateSha256 !== 'string' || !HASH.test(descriptor.candidateSha256)
    || descriptor.candidateSha256 !== candidateSha256 || !Array.isArray(descriptor.rules)
    || descriptor.rules.length !== 1) reject();
  const row = descriptor.rules[0];
  exact(row, ['sourcePointer', 'order', 'contentSha256']);
  if (row.sourcePointer !== '/data/system_prompt' || row.order !== 0 || typeof row.contentSha256 !== 'string' || !HASH.test(row.contentSha256)) reject();
  const normalized = {
    contract: SOURCE_RULE_CONTRACT, candidateSha256,
    rules: [{ sourcePointer: row.sourcePointer, order: 0, contentSha256: row.contentSha256 }]
  };
  const bytes = Buffer.from(JSON.stringify(normalized, null, 2) + '\n');
  if (document !== undefined) {
    if (sha(Buffer.from(JSON.stringify(document))) !== candidateSha256
      || document?.data === null || typeof document?.data !== 'object'
      || !Object.hasOwn(document.data, 'system_prompt')) reject();
    const value = document.data.system_prompt;
    if (typeof value !== 'string' || value.trim() === '' || sha(Buffer.from(value)) !== row.contentSha256) reject();
  }
  return { descriptor: normalized, identity: { bytes: bytes.length, sha256: sha(bytes) } };
}

export function resolveSourceRules(selection, { document, candidateSha256 } = {}) {
  const resolved = validateSourceRuleSelection(selection.descriptor, { document, candidateSha256 });
  exact(selection.identity, ['bytes', 'sha256']);
  if (selection.identity.bytes !== resolved.identity.bytes || selection.identity.sha256 !== resolved.identity.sha256) reject();
  return { ...resolved, rules: [document.data.system_prompt] };
}
