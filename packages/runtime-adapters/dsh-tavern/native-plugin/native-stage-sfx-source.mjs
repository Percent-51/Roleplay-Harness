import { registerHooks } from 'node:module';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const NATIVE_STAGE_SFX_SOURCE_FILES = Object.freeze([
  'tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js',
  'tavern-plugin/packages/dsh-tavern-stage/lib/domain/asset-pack-presentation.js',
]);
const sourceFailure = (file, reason) => Object.assign(new Error(`原舞台 SFX 接头不匹配：${file}（${reason}）`),
  { code: 'DSHT_NATIVE_STAGE_SFX_SOURCE', file });

function insertMethod(source, file, marker, anchor, method) {
  if (source.includes(marker)) throw sourceFailure(file, '不能二次叠装');
  if (source.split(anchor).length !== 2) throw sourceFailure(file, '准确前像必须唯一');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  return source.replace(anchor, () => method.replaceAll('\n', eol) + anchor);
}

/** 新读取仍经原 configOnly Session/consumer；输入不授任意素材或卡路径。 */
export function transformNativeStageSfxRpc(source) {
  return insertMethod(source, NATIVE_STAGE_SFX_SOURCE_FILES[0], 'async getStageSfxTestTrack(',
    'async getStageMusicTracks(args, method, serverTemplate, authority) {', `async getStageSfxTestTrack(args, method, serverTemplate, authority) {
      if (typeof args?.sessionId !== 'string' || !args.sessionId || Object.keys(args).some(key => key !== 'sessionId'))
        throw Object.assign(new Error('SFX_TEST_SCOPE'), {code:'SFX_TEST_SCOPE'});
      const { assetRuntime, readStageChat, requestPerformance } = deps;
      const chat = await requestPerformance.stage('sfx-test.chat', () => readStageChat.view(args.sessionId,{configOnly:true}));
      const consumer = chat?.cardPath && await requestPerformance.stage('sfx-test.consumer', () => assetRuntime.consumer(chat,authority?.origin));
      return {track:consumer ? await requestPerformance.stage('sfx-test.track', () => consumer.presentation.sfxTestTrack()) : null};
    },
    `);
}

/** 原本卡 bound∩allowed 顺序，描述符读取不租 lease，原读取错误保持。 */
export function transformNativeStageSfxPresentation(source) {
  return insertMethod(source, NATIVE_STAGE_SFX_SOURCE_FILES[1], 'async sfxTestTrack()',
    'async musicTracks() {', `async sfxTestTrack() {
      const s = current(), generation = epoch;
      const allowed = getAllowedPackIds?.() || extension.assetBindings.boundPackIds;
      for (const packId of extension.assetBindings.boundPackIds) {
        if (!allowed.includes(packId)) continue;
        const pack = await snapshot(packId);
        for (const asset of pack?.manifest.assets || []) {
          const content = {...asset,...assetContent(asset)};
          if (asset.kind !== 'sfx' || !content.enabled || content.pendingMedia || !content.media) continue;
          const track = await describeAudioTrack({packId,kind:'sfx',assetId:asset.id},content,pack.revision,true);
          if (disposed || getService() !== s || epoch !== generation) throw error('ASSET_STALE');
          if (track) return track;
        }
      }
      if (disposed || getService() !== s || epoch !== generation) throw error('ASSET_STALE');
      return null;
    },
    `);
}

/** 仅由可信 canonical owner 在首次原模块 import 前显式安装。
 * 两个原 URL 与相对 imports 不变；解除 hook 不卸载 Node 已载模块。 */
export function installNativeStageSfxSource({ sourceRoot, onTransform } = {}) {
  if (typeof sourceRoot !== 'string' || !isAbsolute(sourceRoot)) throw new TypeError('需要准确绝对 Tavern 源根');
  const transforms = [transformNativeStageSfxRpc, transformNativeStageSfxPresentation];
  const targets = new Map(NATIVE_STAGE_SFX_SOURCE_FILES.map((file, index) =>
    [pathToFileURL(resolve(sourceRoot, file)).href, { file, transform: transforms[index] }]));
  const transformed = [];
  let active = true;
  const hook = registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context), target = targets.get(url);
    if (!active || !target) return result;
    if (result.format !== 'module' || result.source == null) throw sourceFailure(target.file, '需要冷 ESM 源码');
    const original = typeof result.source === 'string' ? result.source : new TextDecoder('utf-8', { fatal: true }).decode(result.source);
    const source = target.transform(original);
    const receipt = Object.freeze({ file: target.file, url });
    transformed.push(receipt);
    onTransform?.(receipt);
    return { ...result, source };
  } });
  return Object.freeze({
    deregister() { if (!active) return; hook.deregister(); active = false; },
    snapshot() { return { active, targets: [...targets].map(([url, { file }]) => ({ file, url })), transformed: [...transformed] }; },
  });
}
