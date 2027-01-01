import { runtimeLabel } from './runtime-registry.mjs';

export const nativeManagementStatusCss = `
[data-rph-app-root="opendesign-v1"] .od-native-management-status {
  flex: none; position: relative; z-index: 1; padding: 12px 20px;
  background: var(--bg-panel); color: var(--text-primary);
  border-bottom: 1px solid var(--border-strong);
}
.od-native-management-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.od-native-management-copy { min-width: 0; flex: 1 1 240px; }
.od-native-management-copy strong { display: block; font-size: 14px; }
.od-native-management-copy p { margin: 4px 0 0; font-size: 13px; line-height: 1.5; }
.od-native-management-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.od-native-management-actions button { white-space: normal; }
.od-native-management-error { margin-top: 10px; overflow-wrap: anywhere; }
.od-native-management-error p { margin: 4px 0; }
[data-rph-app-root="opendesign-v1"] .app-main:has(> .rph-native-management-slot [data-region="od-native-management-status"]) > .view-panel {
  height: auto; flex: 1 1 0; min-height: 0;
}
`;

type Manager = { runtimeId: string; url: string | null; recoveryOnly?: boolean };
type Issue = { code: string; message: string; operation?: string; managementReleased?: boolean };

/** 位于全部页面之外；导航不是保存关闭，也不会卸载原生管理 iframe。 */
export function NativeManagementStatus({ manager, busy, closing, recovering = false, inManagement, error, onReturn, onRecover, onFinish }: {
  manager: Manager | null; busy: boolean; closing: boolean; inManagement: boolean;
  recovering?: boolean; error?: Issue | null; onReturn: () => void; onRecover?: () => unknown; onFinish: () => void | Promise<void>;
}) {
  if (!manager) return error?.managementReleased === true ? <section className="od-native-management-status" data-region="od-native-management-exit-error" aria-label="原生管理退出结果">
    <div className="od-native-management-error" role="alert" data-error-operation={error.operation}>
      <strong>已退出原生管理，未执行保存</strong><p>{error.message}</p><code>{error.code}</code>
    </div>
  </section> : null;
  return <section className="od-native-management-status" data-region="od-native-management-status"
    data-runtime-id={manager.runtimeId} aria-label="原生管理状态" aria-busy={closing || recovering}>
    <div className="od-native-management-row">
      <div className="od-native-management-copy">
        <strong>{runtimeLabel(manager.runtimeId)} · {manager.recoveryOnly ? '原生管理待退出' : '原生管理中'}</strong>
        <p role="status">{closing ? '正在保存并退出原生管理…' : recovering ? '正在读取原生管理恢复地址…' : manager.recoveryOnly
          ? '原生管理尚未结束。页面刷新后请先恢复原生管理，再保存退出；未挂载的预留可直接退出。'
          : '退出前请先在原生界面保存修改。切换页面不会结束管理。'}</p>
      </div>
      <div className="od-native-management-actions">
        {!manager.recoveryOnly && <button type="button" className="btn-secondary" disabled={busy || inManagement} onClick={onReturn}>返回原生管理</button>}
        {manager.recoveryOnly && onRecover && <button type="button" className="btn-secondary" data-workshop-action="recover-native-manager" disabled={busy}
          onClick={() => void onRecover()}>{recovering ? '正在恢复原生管理…' : '恢复原生管理'}</button>}
        <button type="button" className="btn-primary" data-workshop-action="finish-native-manager" disabled={busy}
          onClick={() => void onFinish()}>{closing ? '正在保存并退出…' : '保存并退出原生管理'}</button>
      </div>
    </div>
    {error && <div className="od-native-management-error" role="alert" data-error-operation={error.operation}>
      <strong>{error.operation === 'recoverManager' ? '恢复原生管理失败' : '退出原生管理失败'}</strong><p>{error.message}</p><code>{error.code}</code>
    </div>}
  </section>;
}
