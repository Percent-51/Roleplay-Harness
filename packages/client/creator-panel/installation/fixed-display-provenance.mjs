import { createHash } from 'node:crypto';

const locator = value => typeof value === 'string' && /^(?:[A-Za-z]:[\\/]|file:\/\/\/)/u.test(value);
const pointerPart = value => String(value).replaceAll('~', '~0').replaceAll('/', '~1');

/** Inventory for the owning prepare gate: original bytes, exact fields and executable mapping roles remain distinct. */
export function describeFixedDisplayProvenance({ condition, router }) {
  const resources = [], addressRow = router.resources.find(row => row.role === 'exact-fixed-source-locator-evidence');
  const address = JSON.parse(addressRow.source);
  const registered = new Set(address.resources.map(row => row.original.replaceAll('\\', '/').toLowerCase()));
  for (const [domain, built] of [['condition', condition], ['router', router]]) for (const row of built.resources) {
    const bytes = Buffer.isBuffer(row.source) ? row.source : Buffer.from(row.source);
    const spec = { target: row.path, originalSource: row.sourcePath ?? row.original ?? null, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), domain,
      role: row.role ?? (/\.(?:mjs|cjs|js)$/u.test(row.path) ? 'original-source-read-hash-evidence' : 'original-fixed-source-resource'),
      directlyImportedResource: false, fields: [] };
    if (row.path.endsWith('.json')) {
      let json; try { json = JSON.parse(bytes); } catch { json = null; }
      function walk(value, pointer = '') {
        if (locator(value)) {
          const mappingTable = row.role === 'exact-fixed-source-locator-evidence';
          const registeredFixedAddress = registered.has(value.replaceAll('\\', '/').toLowerCase());
          spec.fields.push({ pointer, value, semantics: mappingTable ? 'exact-fixed-address-mapping' : domain === 'condition'
            ? 'original-content-only-field' : registeredFixedAddress ? 'preserved-fixed-locator-read-through-white-list'
              : 'preserved-original-field-not-remapped', nonExecutableProvenance: domain === 'condition' });
        } else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, `${pointer}/${pointerPart(key)}`);
      }
      walk(json);
    }
    if (row.role === 'exact-fixed-source-locator-evidence') spec.consumer = 'fixed-display-evidence-reader.mjs: fixedInventory/sourceStrings/mapped; exact source whitelist only; unknown current user paths preserve original FS owner';
    else if (spec.role === 'original-source-read-hash-evidence') spec.consumer = 'fixed reader/readFileSync verifies exact original bytes; execution is only builder bundle/export relation, never importing this resource';
    resources.push(spec);
  }
  return { contract: 'c01-fixed-display-non-executable-provenance-inventory@1', resources,
    executableTargets: [{ path: condition.target, role: 'condition-rebuild-original-provider' }, { path: router.target, role: 'router-runtime-provider-fixed-policy' }],
    targetRecord: router.targetRecord, addressMappingIsEvidenceOnly: false, unknownUserPathsRemapped: false,
    originalSignedBytesModified: false, prepareGateAccepted: false };
}
