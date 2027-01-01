// 最小 staged loader 候选（单文件，引用原相邻模块；不 monkeypatch、不拷 runtime、不写 canonical）。
// 相对 harness-v1/loader.mjs 的唯一差额：新增可选 `expectedDigest`，在**本次 loadPackage 自己捕获的
// 同一份 snapshot** 上、任何 code import / validate 之前核对；省略时行为与旧调用合同一致。
// 身份不符错误码：`package_identity_mismatch`（阶段 `pre-import-snapshot`，含 expected/actual）。
import path from 'node:path';
import {
  loadTrustRegistry, snapshotPackage, verifyCodeTrust, hashBytes,
} from '../../harness-v1/loader.mjs';
import { ContractError, assertManifest } from '../../harness-v1/contracts.mjs';
import { copyPackageSnapshot, createCodeSnapshotFactory } from '../../harness-v1/code-snapshot.mjs';

function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * 与 harness-v1/loader.mjs#loadPackage 同流程的最小候选，附加可选 expectedDigest 同 snapshot 前置身份门。
 * @param {string} packageDir
 * @param {{trust?: Record<string,string>, trustFile?: string, expectedDigest?: string}} [options]
 */
export async function loadPackageStaged(packageDir, options = {}) {
  const root = path.resolve(packageDir);
  let snapshot;
  try {
    snapshot = await snapshotPackage(root);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    const wrapped = new ContractError('package_not_found', `cannot read package.json in ${root}`, { cause: error.code });
    wrapped.cause = error;
    throw wrapped;
  }
  const manifestAsset = snapshot.files.get('package.json');
  if (manifestAsset === undefined) {
    throw new ContractError('package_not_found', `cannot read package.json in ${root}`);
  }
  let manifestJson;
  try {
    manifestJson = JSON.parse(manifestAsset.bytes.toString('utf8'));
  } catch (error) {
    const wrapped = new ContractError('manifest_invalid', `package.json is not valid JSON: ${path.join(root, 'package.json')}`);
    wrapped.cause = error;
    throw wrapped;
  }
  const manifest = freezeJson(assertManifest(manifestJson));
  // ★ 差额：同一 snapshot 上的可选身份门（在任何 trust 校验/import/validate 之前）。
  if (options.expectedDigest !== undefined) {
    if (typeof options.expectedDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(options.expectedDigest)) {
      throw new ContractError('package_identity_invalid', 'expectedDigest must be "sha256:<64 hex>"');
    }
    if (snapshot.digest !== options.expectedDigest) {
      throw new ContractError('package_identity_mismatch', 'captured package snapshot does not match expected identity', {
        expected: options.expectedDigest,
        actual: snapshot.digest,
        stage: 'pre-import-snapshot',
      });
    }
  }
  const trust = options.trust ?? (await loadTrustRegistry(options.trustFile));
  const verifiedCode = await verifyCodeTrust(manifest, root, trust, snapshot);
  for (const agent of manifest.agents) {
    for (const file of [agent.definition, ...(agent.skills ?? []), ...(agent.resources ?? [])]) {
      if (!snapshot.files.has(path.posix.normalize(file.replace(/\\/g, '/')).replace(/^\.\//, ''))) {
        throw new ContractError('package_file_missing', `declared agent resource is missing: ${file}`);
      }
    }
  }
  for (const file of Object.values(manifest.card ?? {})) {
    if (!snapshot.files.has(path.posix.normalize(file.replace(/\\/g, '/')).replace(/^\.\//, ''))) {
      throw new ContractError('package_file_missing', `declared card resource is missing: ${file}`);
    }
  }
  const factory = createCodeSnapshotFactory({ manifest, snapshot, verifiedCode, executionDomain: options.executionDomain });
  const validationContext = factory.create();
  try {
    await validationContext.validate();
  } finally {
    validationContext.close();
  }
  const executionProfileDigest = hashBytes(JSON.stringify({
    code: verifiedCode.map(({ file, hash }) => ({ file, hash })),
    nodeBuiltins: manifest.code?.nodeBuiltins ?? [],
  }));
  return Object.freeze({
    root,
    manifest,
    digest: snapshot.digest,
    snapshotIdentity: Object.freeze({
      capturedDigest: snapshot.digest,
      expectedDigest: options.expectedDigest ?? null,
      gated: options.expectedDigest !== undefined,
      stage: 'pre-import-snapshot',
    }),
    get snapshot() { return copyPackageSnapshot(snapshot); },
    verifiedCode: freezeJson(verifiedCode),
    executionProfileDigest,
    entry: factory.entry,
    mockBehavior: factory.mockBehavior,
    toolImplementations: factory.toolImplementations,
    createExecutionContext: factory.create,
    close: factory.close,
  });
}
