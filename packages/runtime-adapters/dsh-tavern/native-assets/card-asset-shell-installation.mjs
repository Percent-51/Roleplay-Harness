const packages = 'product/packages/';
const assets = 'product/runtime/dsh-tavern/story-assets/';
export const ownCardAssetShellTargets = Object.freeze({
  host: packages + 'client/creator-panel/src/host/configured-product-host.mjs',
  shell: packages + 'desktop-product/native-asset-shell-host.mjs',
});
const cardTargets = [
  'official-gal-pack-ui.mjs', 'unified-asset-panel.mjs', 'gal-workbench-client.mjs',
  'card-asset-view-binding.mjs', 'unified-card-asset-panel.mjs',
  'unified-card-asset-panel.css', 'BUILD.json',
].map(name => assets + name).concat(
  packages + 'runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs',
);
const fail = (code, target) => Object.assign(new Error('本卡素材部署供件未与当前安装输入对应'), { code, target });
const text = value => Buffer.isBuffer(value) ? value.toString('utf8') : value;
function replaceOnce(body, before, after, target) {
  if (typeof body !== 'string') throw fail('DSHT_CARD_ASSET_DEPLOYMENT_SOURCE_MISSING', target);
  if (body.split(after).length === 2) return body;
  if (body.split(before).length !== 2) throw fail('DSHT_CARD_ASSET_DEPLOYMENT_SEAM', target);
  return body.replace(before, after);
}

/** Build-only projection over the actual cumulative map. Deployment is not card authority. */
export function supplyOwnCardAssetShell({ currentBodies, cardInstallation } = {}) {
  if (!(currentBodies instanceof Map)) throw new TypeError('Exact currentBodies required');
  if (cardInstallation?.contract !== 'unified-card-assets@1' || cardInstallation.complete !== true ||
      cardInstallation.sourceFrozen !== true || cardInstallation.activeWrites !== 0 ||
      !Array.isArray(cardInstallation.targets) || cardInstallation.targets.length !== cardTargets.length) {
    throw fail('DSHT_CARD_ASSET_DEPLOYMENT_NOT_ADOPTED', assets);
  }
  const declared = new Map(cardInstallation.targets.map(row => [row.target, row]));
  if (declared.size !== cardTargets.length) throw fail('DSHT_CARD_ASSET_DEPLOYMENT_NOT_ADOPTED', assets);
  for (const target of cardTargets) {
    const row = declared.get(target);
    if (!row || typeof row.after !== 'string' || text(currentBodies.get(target)) !== row.after) {
      throw fail('DSHT_CARD_ASSET_DEPLOYMENT_NOT_ADOPTED', target);
    }
  }
  const result = new Map(currentBodies), targets = [];
  const put = (target, project) => {
    const before = currentBodies.get(target), body = text(before), after = project(body);
    result.set(target, after === body ? before : after);
    targets.push({ target, before, after, source: after, kind: 'module' });
  };
  put(ownCardAssetShellTargets.shell, body => {
    body = replaceOnce(body,
      'export function installNativeAssetShellHost(ctx,onDiagnostic=()=>{}){',
      'export function installNativeAssetShellHost(ctx,onDiagnostic=()=>{},{ownCardAssetsEnabled=false}={}){',
      ownCardAssetShellTargets.shell);
    return replaceOnce(body,
      'value:{enabled:true,endpoint:NATIVE_ASSET_SHELL_ENDPOINT}',
      'value:{enabled:true,endpoint:NATIVE_ASSET_SHELL_ENDPOINT,...(ownCardAssetsEnabled===true?{ownCardAssetsEnabled:true}:{})}',
      ownCardAssetShellTargets.shell);
  });
  put(ownCardAssetShellTargets.host, body => replaceOnce(body,
    '  installNativeAssetShellHost(ctx, emitDiagnostic);',
    '  installNativeAssetShellHost(ctx, emitDiagnostic, {ownCardAssetsEnabled:config.nativeAssets?.ownCardAssetsEnabled===true});',
    ownCardAssetShellTargets.host));
  return {
    contract: 'own-card-asset-shell-installation@1', complete: true,
    currentBodies: result, targets, moduleSources: targets,
    entryFields: { nativeAssets: { ownCardAssetsEnabled: true } },
    publicBootstrap: '__RPH_NATIVE_ASSETS__', authorityUnchanged: true,
    activeWrites: 0,
  };
}
