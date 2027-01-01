import { runtimeError } from './adapter.mjs';

/** Running card bindings are fixed at native startup. Files/enabled alone
 * cannot make a newly allocated copy use that already-running plugin. */
export async function assertDshMaterialPreviewReady({ workId, manifest, cardPlugins, gate, assertCurrent }) {
  const plugins = (manifest?.plugins ?? []).filter(plugin => plugin.enabled === true);
  if (!plugins.length) return;
  if (!gate?.held() || typeof cardPlugins?.scope !== 'function' || typeof assertCurrent !== 'function') {
    throw runtimeError('DSHT_CREATOR_MATERIAL_BINDING', '插件试玩须由同owner资源门和原运行scope核对');
  }
  await assertCurrent();
  const scopes = await cardPlugins.scope();
  await assertCurrent();
  if (!gate.held()) throw runtimeError('DSHT_CREATOR_MATERIAL_RESERVATION', '插件试玩核对期间原资源门已退出');
  const missing = plugins.filter(plugin => !scopes.get(plugin.name)?.cards.includes(workId));
  if (missing.length) {
    throw runtimeError('DSHT_CREATOR_PREVIEW_PLUGIN_NOT_ACTIVE',
      `副本插件尚未在本进程生效：${missing.map(plugin => plugin.name).join('、')}。保留已应用副本，保存并正常冷启动后从同一作品试玩，不要再次应用。`);
  }
}
