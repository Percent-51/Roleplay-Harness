import { readFile } from 'node:fs/promises';

const fail = message => Object.assign(new Error(message), { code: 'DSHT_CURRENT_AUTHOR_INSTALL_SUPPLY' });
const once = (body, before, after) => {
  if (body.split(before).length !== 2) throw fail('原安装literal接头不是唯一源码');
  return body.replace(before, after);
};

/** Build-time only. Keep the original literal SDK/source projections and return full bodies. */
export async function supplyCurrentAuthorInstallation({ previousManifest, productionSupply,
  readSource = file => readFile(file, 'utf8') } = {}) {
  if (previousManifest?.contract !== 'normal-user-author-install-delta@1' ||
      productionSupply?.format !== 'dsh-current-author-production-supply@1' || productionSupply.frozen !== true)
    throw fail('需要上一已准安装清单与当前12源冻结供件');
  const supplied = new Map(previousManifest.suppliedFiles.map(row => {
    const { normalCapabilityStatus, ...kept } = row;
    return [row.target, { ...kept, ...(normalCapabilityStatus && { historicalCapabilityStatus: normalCapabilityStatus }),
      sourceStage: 'previous admitted unchanged body; current capability verdict separately owned' }];
  }));
  const changed = [];
  for (const row of productionSupply.productionFiles) {
    const raw = await readSource(row.source);
    if (Buffer.byteLength(raw) !== row.bytes || row.target !== 'product/' + row.source)
      throw fail('本批源码不等冻结尺寸或准确target');
    let body = raw;
    const projections = previousManifest.projections.filter(p => p.sourceFile === row.source);
    for (const p of projections) body = once(body, p.original, p.after);
    let restored = body;
    for (const p of [...projections].reverse()) restored = once(restored, p.after, p.original);
    if (restored !== raw) throw fail('安装投影未逐字保留原caller余正文');
    const value = { target: row.target, sourceFile: row.source, rawSourceBytes: row.bytes,
      bytes: Buffer.byteLength(body), body, kind: row.change === 'add' ? 'append-product-module' : 'replace-product-module',
      bodyContract: projections.length ? '原literal投影；逆变后逐字等current冻结源' : 'current冻结源完整正文',
      projections: projections.length, sourceStage: 'current-author-production-frozen-awaiting-independent-verdict' };
    supplied.set(value.target, value); changed.push(value);
  }
  // Original remote loader dependency, outside the twelve production edits and native variant inventory.
  const dialogueSource = 'packages/client/runtime-shell/author-dialogue-actions.mjs';
  const dialogueBody = await readSource(dialogueSource);
  if (Buffer.byteLength(dialogueBody) !== 10304) throw fail('原remote多轮loader依赖不等同版冻结尺寸');
  const loaderDependencyFiles = [{ target: 'product/' + dialogueSource, sourceFile: dialogueSource,
    rawSourceBytes: 10304, bytes: 10304, body: dialogueBody, kind: 'append-product-module',
    bodyContract: '原remote同版冻结loader依赖完整正文；无后继import', projections: 0,
    sourceStage: 'current-author-loader-dependency-frozen', use: 'parent-merged-product-graph' }];
  for (const row of loaderDependencyFiles) supplied.set(row.target, row);
  const collectorTarget = 'product/packages/runtime-adapters/dsh-tavern/creator-current-author-control.mjs';
  const ipcTarget = 'product/packages/runtime-adapters/dsh-tavern/creator-owner-ipc.candidate.mjs';
  const ownedTargets = new Set([...previousManifest.suppliedFiles.map(row => row.target), collectorTarget, ipcTarget]);
  const nativeSupplierFiles = [...supplied.values()].filter(row => ownedTargets.has(row.target));
  const outerGraphSources = [...changed, ...loaderDependencyFiles].filter(row => !ownedTargets.has(row.target)).map(row => ({ ...row,
    use: row.sourceFile.endsWith('.tsx') ? 'next-bundle-source-only' : 'parent-merged-product-graph' }));
  const variants = previousManifest.variants.map(prior => {
    const table = new Map(prior.baselineTargetAudit.map(row => [row.target, row.afterBytes]));
    for (const target of prior.appendTargets) table.set(target, previousManifest.suppliedFiles.find(row => row.target === target).bytes);
    const beforeCount = table.size, beforeBytes = [...table.values()].reduce((sum, n) => sum + n, 0);
    if (beforeCount !== prior.afterFileCount || beforeBytes !== prior.afterTotalBytes)
      throw fail('上一安装variant原账不一致');
    for (const row of nativeSupplierFiles) table.set(row.target, row.bytes);
    return { optIn: prior.optIn, previousFileCount: beforeCount, previousTotalBytes: beforeBytes,
      afterFileCount: table.size, afterTotalBytes: [...table.values()].reduce((sum, n) => sum + n, 0),
      targets: [...table].map(([target, bytes]) => ({ target, bytes })),
      appendedTargets: [...table.keys()].filter(target => !prior.baselineTargetAudit.some(row => row.target === target) && !prior.appendTargets.includes(target)) };
  });
  return { contract: 'current-author-normal-installation-supply@1', productModulesTargetRoot: 'product',
    previousManifestContract: previousManifest.contract, sourceIdentity: previousManifest.sourceIdentity,
    nativeVersion: previousManifest.nativeVersion, suppliedFiles: [...supplied.values()], nativeSupplierFiles,
    outerGraphSources, loaderDependencyFiles, variants, projections: previousManifest.projections,
    unchangedPreviousTargets: previousManifest.suppliedFiles.filter(row => !changed.some(next => next.target === row.target)).map(row => row.target),
    changedProductionCount: changed.length, canonicalStoryTouched: false, productWrites: 0, modelRequests: 0,
    writeMode: 'return-only; parent adopts literal bodies and bundles TSX in next authorized build' };
}
