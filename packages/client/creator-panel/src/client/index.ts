/**
 * 薄注册层：注册双语词典、把浏览器 Remote 适配接到 controller、
 * 在 sidebar.panellist 与 main 上注册同一个 panel id。
 *
 * 观察入口（D020）：绑定解析/安装/清理均在已允许的 wiring.mjs 与本文件内完成；
 * 正常无绑定保持原 Panel 默认行为；查找异常保留原值，坏配置具体拒绝且不静默成功。
 */
import type { Context } from '@deepseek-ai/cordis';
import { NS, zh, en } from './zh.ts';
import { CreatorPanel, CreatorPanelIcon } from './Panel.tsx';
import { createCreatorPanelController } from './controller.mjs';
import { createRemoteQuery } from './remote-query.mjs';
import { QUERY_ERROR_CODE } from '../shared/query-contract.mjs';
import { finalizeObservationScope, installCreatorPanelClient, releasePanelObservationBinding, resolvePanelObservationBinding } from './wiring.mjs';
import { installConfiguredRuntimeShell } from './multi-runtime-bootstrap';

export const PANEL_ID = 'creator-works';
export const name = 'creator-panel';
export const inject = ['slots', 'locale'];

function reportDiagnostic(error) {
  if (typeof console !== 'undefined' && typeof console.error === 'function') console.error('creator-panel observation:', error);
}

export function apply(ctx: Context): void {
  const resolved = resolvePanelObservationBinding(ctx);
  if (resolved.status === 'error') {
    // 查找异常/坏配置：明确失败，不折成“未配置”；产品仍按原默认无观察运行。
    reportDiagnostic(resolved);
  }
  const binding = resolved.status === 'ok' ? resolved : null;
  const cleanup = { release: binding === null ? null : binding.release, installed: null, released: false };

  let installed;
  try {
    installed = installCreatorPanelClient(ctx, {
      panelId: PANEL_ID,
      ns: NS,
      zh,
      en,
      Panel: CreatorPanel,
      PanelIcon: CreatorPanelIcon,
      createController: createCreatorPanelController,
      createRemoteQuery,
      queryErrorCode: QUERY_ERROR_CODE,
      ...(binding === null ? {} : {
        onPanelObservation: binding.sink,
        observationScope: binding.scope,
        ...(binding.onState === null ? {} : { onObservationState: binding.onState })
      })
    });
  } catch (error) {
    // 安装失败：先结算同一绑定；清理次错独立可见，主错原值保持。
    cleanup.installed = null;
    const releaseTag = releasePanelObservationBinding(cleanup);
    if (releaseTag.state === 'error') reportDiagnostic({ phase: 'install-cleanup', error: releaseTag.error, primary: error });
    else if (releaseTag.state === 'pending') releaseTag.promise.then((done) => { if (done.state === 'error') reportDiagnostic({ phase: 'install-cleanup', error: done.error, primary: error }); });
    throw error;
  }

  cleanup.installed = installed;
  ctx.effect(() => () => {
    const scope = installed === null || installed === undefined ? null : installed.observationScope;
    // 先由唯一收尾 owner 撤销/排空/等待终态，再外部 release 一次。
    return finalizeObservationScope(scope).then(() => {
      const tag = releasePanelObservationBinding(cleanup);
      if (tag.state === 'error') reportDiagnostic({ phase: 'release', error: tag.error });
      else if (tag.state === 'pending') return tag.promise.then((done) => { if (done.state === 'error') reportDiagnostic({ phase: 'release', error: done.error }); });
      return undefined;
    });
  });
  installConfiguredRuntimeShell(ctx);
}

export { releasePanelObservationBinding, resolvePanelObservationBinding };




