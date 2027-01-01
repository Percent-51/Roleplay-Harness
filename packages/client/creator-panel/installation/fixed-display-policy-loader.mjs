import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixedDisplayPolicyRegistry } from './fixed-display-evidence-reader.mjs';
import * as r6 from '../../../../analysis/harness-v3-delivery/renewal-20261114/main-renewal-1745/solo-successor-r1-1402/policy/validate-proposal.mjs';
import * as sourcePolicy from '../../../../analysis/harness-v3-delivery/renewal-20261114/compat/visibility-current-candidate/validate-proposal.mjs';
import * as legacy from '../../../../analysis/harness-v3-delivery/renewal-20261114/compat/visibility-protocol-correction/r3/validate-proposal.mjs';

export async function loadInstalledDisplayPolicyValidator({ originalPath, bytes, sha256 }, { fallback = url => import(url), observe } = {}) {
  const registry = fixedDisplayPolicyRegistry();
  const entry = registry.find(row => path.resolve(row.original) === path.resolve(originalPath));
  if (!entry) { observe?.('host-private'); return fallback(pathToFileURL(originalPath).href); }
  const source = Buffer.from(bytes);
  if (source.length !== entry.bytes || sha256 !== entry.sha256 || createHash('sha256').update(source).digest('hex') !== entry.sha256)
    throw Object.assign(new Error('固定policy执行来源身份错误。'), { code: 'C01_FIXED_POLICY_IDENTITY' });
  observe?.(entry.role);
  if (entry.role === 'r6-current-policy') return r6;
  if (entry.role === 'approved-source-policy') return sourcePolicy;
  if (entry.role === 'approved-nine-key-at3-policy') return legacy;
  throw Object.assign(new Error('未登记固定policy执行角色。'), { code: 'C01_FIXED_POLICY_ROLE' });
}
