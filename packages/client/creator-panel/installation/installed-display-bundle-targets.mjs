import { readFile, realpath, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const INSTALLED_DISPLAY_BUNDLE_TARGET_CONTRACT = 'c01-installed-display-bundle-targets@1';
const roles = Object.freeze({ runtime: 'installedAssignmentRuntime', provider: 'installedAssignmentProvider', bridge: 'createContextIframeHost' });
const fail = message => { throw Object.assign(new Error(message), { code: 'C01_INSTALLED_DISPLAY_BUNDLE_TARGET' }); };
const identity = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const same = (a, b) => a?.bytes === b?.bytes && a?.sha256 === b?.sha256;

/** Pin original source approval and the exact builder role-to-bundle relation separately. */
export async function verifyInstalledDisplayBundleTargets({ productRoot, record, expectedRecord } = {}, { read = readFile, canonical = realpath, stat = lstat } = {}) {
  if (typeof productRoot !== 'string' || !isAbsolute(productRoot) || record?.contract !== INSTALLED_DISPLAY_BUNDLE_TARGET_CONTRACT
    || JSON.stringify(record) !== JSON.stringify(expectedRecord)) fail('须准确builder角色关系与可信固定记录。');
  const root = await canonical(productRoot);
  async function bytesAt(path) {
    if (typeof path !== 'string' || isAbsolute(path) || path.split('/').some(value => value === '..')) fail('角色库存须产品相对路径。');
    const full = resolve(root, ...path.split('/')), rel = relative(root, await canonical(full));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) fail('角色库存越出产品根。');
    const info = await stat(full); if (!info.isFile() || info.isSymbolicLink()) fail('角色库存须普通文件。');
    return { full, bytes: await read(full) };
  }
  if (record.fixedImportCount !== 21 || record.fixedImportProjections?.reduce((n,row)=>n+row.edits.length,0) !== 21
    || Object.keys(record.roles ?? {}).sort().join(',') !== 'bridge,provider,runtime') fail('须完整21投影与三个执行角色。');
  const bundle = await bytesAt(record.bundle.path);
  if (!same(identity(bundle.bytes), record.bundle)) fail('固定显示bundle已漂移。');
  for (const [role, exportName] of Object.entries(roles)) {
    const target = record.roles[role];
    if (target.exportName !== exportName || target.bundlePath !== record.bundle.path) fail(`角色不是固定bundle原导出：${role}`);
    if (!record.inputs.some(row => row.path === target.originalSource && same(row, target.sourceEvidence.approved))) fail(`角色原source未在构建输入：${role}`);
    const evidence = await bytesAt(target.sourceEvidence.path);
    if (!same(identity(evidence.bytes), record.normalDeploymentIdentity === true
      ? target.sourceEvidence.deployment : target.sourceEvidence.approved)) fail(`角色部署或原内容批准已漂移：${role}`);
  }
  const module = await import(pathToFileURL(bundle.full));
  if (typeof module.createContextIframeHost !== 'function'
    || typeof module.installedAssignmentRuntime?.validateAssignmentStateResource !== 'function'
    || typeof module.installedAssignmentRuntime?.validateBaseState !== 'function'
    || typeof module.installedAssignmentProvider?.createAssignmentPlayerStateProvider !== 'function'
    || typeof module.installedAssignmentProvider?.loadConditionalVisibilityPolicy !== 'function') fail('固定bundle角色缺原执行导出。');
  return { contract: record.contract, module, originalContentApprovalVerified: true,
    bundleRoleRelationVerified: true, oldTargetApprovalTransferred: false, originalVerifyPostImagesPassed: false };
}

/** The original bridge has one approved import-specifier transformation, not a rewritten body. */
export function projectInstalledDisplayBridge(source, { typescript: ts, bridgePath, bundlePath } = {}) {
  const ast = ts.createSourceFile(bridgePath, source, ts.ScriptTarget.Latest, true);
  const exports = ast.statements.filter(node => ts.isExportDeclaration(node) && node.moduleSpecifier);
  if (ast.parseDiagnostics.length || exports.length !== 1 || !ts.isStringLiteralLike(exports[0].moduleSpecifier)
    || !exports[0].moduleSpecifier.text.startsWith('file:///')) fail('原bridge须唯一absolute re-export。');
  const spec = exports[0].moduleSpecifier, rel = relative(dirname(bridgePath), bundlePath).replaceAll('\\', '/');
  const afterSpecifier = JSON.stringify(rel.startsWith('.') ? rel : `./${rel}`);
  return { source: source.slice(0, spec.getStart(ast)) + afterSpecifier + source.slice(spec.end),
    transformation: { contract: 'c01-bridge-single-specifier-projection@1', start: spec.getStart(ast), end: spec.end,
      before: spec.getText(ast), after: afterSpecifier }, original: identity(Buffer.from(source)),
    originalTargetApprovalTransferred: false };
}
