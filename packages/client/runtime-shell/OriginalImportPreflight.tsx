// 沿由 project-original-import-preflight.mjs 提取的原封包预检模板，只替换真实管理入口文案。
import { MASCOT_ASSETS } from './mascot-assets.mjs';

export function OriginalImportPreflight({ runtimeStatus, managedImport }: { runtimeStatus: string; managedImport?: boolean }) {
  const art = MASCOT_ASSETS.working;
  return <>
      <div className="mascot-preflight-row">
        <img className="mascot-preflight-art" src={art.src} width={art.width} height={art.height} alt="" />
        <div className="mascot-preflight-copy" id="import-availability" role="status">
          <strong>{managedImport ? '在原生界面选择文件' : '导入服务尚未连接'}</strong>
          <span>{managedImport ? '使用该底座自己的导入功能。这里不会检测或上传封包。' : '只有提供原生管理入口且已就绪的底座可以导入。'}</span>
        </div>
      </div>
      <div className="preflight-row"><span>识别运行系统</span><strong>未检测</strong></div>
      <div className="preflight-row"><span>封包版本号</span><span style={{ fontFamily: 'var(--font-mono)' }}>—</span></div>
      <div className="preflight-row"><span>所选底座状态</span><span>{runtimeStatus}</span></div>
  </>;
}
