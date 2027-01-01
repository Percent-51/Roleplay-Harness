import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { releasePath, validateReleaseManifest } from './layout.mjs';
import { installProductStopControl } from './product-stop-control.mjs';

/** 常规 profile 插件接头；最终业务入口由①冻件供给，不读取开发测试连接。 */
export async function apply(ctx) {
  const productRoot = process.env.RPH_DESKTOP_PRODUCT_ROOT;
  const instanceRoot = process.env.RPH_DESKTOP_INSTANCE_ROOT;
  const primaryRuntime = process.env.RPH_DESKTOP_PRIMARY_RUNTIME;
  const mainRuntimeAnchor = process.env.RPH_DESKTOP_MAIN_RUNTIME_ANCHOR;
  const bootstrapDshHome = process.env.RPH_DESKTOP_DSH_HOME;
  if (![productRoot, instanceRoot, primaryRuntime].every(value => typeof value === 'string' && value.length)) {
    throw Object.assign(new Error('产品入口只能由本产品 Desktop bootstrap 提供固定资源与数据根。'), { code: 'DESKTOP_PRODUCT_ENTRY' });
  }
  const manifest = validateReleaseManifest(JSON.parse(await readFile(join(productRoot, 'desktop-release.json'), 'utf8')));
  const entry = await import(pathToFileURL(releasePath(productRoot, manifest.entry)).href);
  if (typeof entry.applyDesktopProduct !== 'function') throw Object.assign(
    new Error('冻结产品入口缺少 applyDesktopProduct。'), { code: 'DESKTOP_PRODUCT_ENTRY' });
  // 原入口负责 native 保存/disposer、正常模型设置和 ready 注入；不在这里伪造服务。
  // controller由原entry通过ctx.provide/effect持有；不是Cordis apply的disposer，也不等待ready。
  const controller = entry.applyDesktopProduct(ctx, { productRoot, instanceRoot, primaryRuntime,
    ...(mainRuntimeAnchor === undefined ? {} : { mainRuntimeAnchor }),
    ...(bootstrapDshHome === undefined ? {} : { bootstrapDshHome }),
    ...(Object.hasOwn(manifest, 'fixedTextExecution') ? { fixedTextExecution: manifest.fixedTextExecution } : {}),
    ...(Object.hasOwn(manifest, 'boundAudioImport') ? { boundAudioImport: manifest.boundAudioImport } : {}) });
  installProductStopControl(ctx, controller);
}

