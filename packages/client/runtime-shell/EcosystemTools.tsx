import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SENSITIVE_UI_CAPABILITIES } from './custom-ui/capability-gate.mjs';
import css from './ecosystem-tools.css';
import { validateRestoredPlayReceipt, restoredSessionFeedback } from './restored-play-sessions.mjs';
import { runtimeLabel } from './runtime-registry.mjs';
import { fileInput } from './ecosystem-transport.mjs';
import { ImportFieldDiagnostics } from './ImportFieldDiagnostics.tsx';

// 导入预检：同一张传统卡可原味进 SillyTavern，或 agent 化进 Agent-Tavern（选项由宿主公告，不自造）。
const importIntent: Record<string, string> = { sillytavern: '原味：保持传统卡原样', 'agent-tavern': 'agent 化：由主笔按剧本推进', 'dsh-tavern': 'agent 化：由主笔按剧本推进' };
const titles: Record<string, string> = { auto_send_message: '卡内按钮直接执行', invoke_model: '调用模型', network_fetch: '访问外部网络' };
const sameCard = (a: any, b: any) => a && b && ['workspaceId', 'runtimeId', 'workId', 'cardRevision'].every(key => typeof a[key] === 'string' && a[key] && a[key] === b[key]);
const errorText = (error: any) => `${error?.message ?? '操作未完成，请核对宿主状态'}${error?.code ? `（${error.code}）` : ''}`;

export function CardScriptCapabilities({ binding, work, container, inline = false }: any) {
  const card = binding?.card, service = binding?.service;
  const matched = work && card && work.runtimeId === card.runtimeId && work.workId === card.workId
    && ['workspaceId', 'runtimeId', 'workId', 'cardRevision'].every(key => typeof card[key] === 'string' && card[key]);
  const current = useRef<any>(null); current.current = { binding, matched };
  const [view, setView] = useState<any>({ grants: {}, error: null, loaded: false });
  const [busy, setBusy] = useState(false), job = useRef(false);
  const requested = SENSITIVE_UI_CAPABILITIES.filter(id => binding?.requestedCapabilities?.includes(id));
  useEffect(() => {
    setView({ grants: {}, error: null, loaded: false });
    if (!matched || typeof service?.read !== 'function') return;
    let active = true;
    void service.read({ card }).then((reply: any) => {
      if (!active) return;
      if (!sameCard(reply?.card, card)) throw new Error('作品卡已换代，请重新核对授权');
      setView({ grants: reply.grants ?? {}, loaded: true, error: null, binding });
    }).catch((error: any) => { if (active) setView({ grants: {}, loaded: false, error }); });
    return () => { active = false; };
  }, [binding, matched]);
  const decide = async (ids: readonly string[], allow: boolean) => {
    if (job.current || !matched || typeof service?.decide !== 'function') return;
    job.current = true; setBusy(true); const owner = binding;
    try {
      const results = await Promise.allSettled(ids.map(async capability => {
        const reply = await service.decide({ card, capability, allow });
        if (!sameCard(reply?.card, card) || reply.capability !== capability || reply.allowed !== allow) throw new Error('授权回执不属于当前作品卡');
        return capability;
      }));
      if (current.current.binding !== owner || !current.current.matched) return;
      setView((before: any) => {
        const grants = { ...before.grants };
        results.forEach((result, index) => { if (result.status === 'fulfilled') grants[ids[index]] = allow; });
        const failure = results.find(result => result.status === 'rejected') as PromiseRejectedResult | undefined;
        return { grants, loaded: before.loaded, error: failure?.reason ?? null, binding: owner };
      });
    } finally { job.current = false; setBusy(false); }
  };
  const loaded = view.loaded && view.binding === binding;
  const body = <>
    {!matched ? <p role="status">请打开作品；当前宿主尚未供应此卡的授权身份。</p> : <>
      <p>《{work.title ?? work.workId}》 · 授权仅对当前卡片版本有效，默认全部拒绝。</p>
      {!service?.decide && <p role="status">授权宿主尚未连接，不能在页面上放行脚本。</p>}
      {view.error && <p role="alert">{errorText(view.error)}{view.error.unknown ? ' · 授权结果待核对，请先撤销或在宿主核对。' : ''}</p>}
      {requested.length ? requested.map(id => <div className="eco-capability" key={id}>
        <div><strong>{titles[id]}</strong><span>{loaded ? view.grants[id] === true ? '已允许' : '未允许' : '尚未核对 · 不放行'}</span></div>
        <button type="button" className="btn-secondary" disabled={busy || !loaded || view.error?.unknown || !service?.decide || view.grants[id] === true}
          onClick={() => void decide([id], true)}>允许{titles[id]}</button>
        <button type="button" className="btn-secondary" disabled={busy || !service?.decide} onClick={() => void decide([id], false)}>撤销{titles[id]}</button>
      </div>) : <p>此卡没有申请敏感脚本能力。</p>}
      <button type="button" className="btn-secondary" disabled={busy || !service?.decide} onClick={() => void decide(SENSITIVE_UI_CAPABILITIES, false)}>撤销此卡全部授权</button>
      {busy && <p role="status">正在等待逐卡授权回执…</p>}
      <p className="eco-muted">授权不会放开沙箱原生联网或本地文件访问；撤销由宿主中止受控请求。</p>
    </>}
  </>;
  const panel = inline ? <section className="eco-section eco-tools" data-region="card-script-capabilities" aria-label="卡片脚本"><style>{css}</style><strong>卡片脚本 · 逐卡能力</strong>{body}</section>
    : <details className="eco-section" data-region="card-script-capabilities"><summary>本卡脚本能力授权</summary>{body}</details>;
  return container === undefined ? panel : container ? createPortal(<div className="eco-tools"><style>{css}</style>{panel}</div>, container) : null;
}

/** One shell owner retains file/receipt state across navigation; services are optional browser remotes. */
export function EcosystemTools({ ecosystem, nav, settingsPage, host, mounted, work, onAdapt, onImported, onOpenImported, onRestored, onResumeRestored }: any) {
  const [file, setFile] = useState<any>(null), [backup, setBackup] = useState<any>(null);
  const [sourceMetadataFile, setSourceMetadataFile] = useState<any>(null), [worldbookFiles, setWorldbookFiles] = useState<any[]>([]);
  const [importView, setImportView] = useState<any>({ receipt: null, error: null });
  const [backupView, setBackupView] = useState<any>({ inspection: null, result: null, error: null });
  const [pending, setPending] = useState<string | null>(null), job = useRef(false), current = useRef(ecosystem); current.current = ecosystem;
  const importer = ecosystem?.cardImport, portable = ecosystem?.portableBackup;
  const [importChoice, setImportChoice] = useState<any>({ owner: null, runtimeId: '' });
  // 旧公告没有选择字段时保留原 ST 合同；显式多系统公告不代替玩家选择。
  const runtimeChoices = importer ? importer.runtimeChoices ?? [{ runtimeId: 'sillytavern', label: 'SillyTavern', formats: importer.formats }] : [];
  const selectedRuntime = runtimeChoices.find((row: any) => importChoice.owner === importer && row.runtimeId === importChoice.runtimeId)
    ?? (runtimeChoices.length === 1 ? runtimeChoices[0] : null);
  const fileFormat = file?.name.split('.').at(-1).toLowerCase();
  const run = async (kind: string, fn: () => Promise<any>, publish: (value: any, error?: any) => void) => {
    if (job.current) return;
    job.current = true; setPending(kind); const owner = ecosystem;
    try { const value = await fn(); if (current.current === owner) publish(value); }
    catch (error) { if (current.current === owner) publish(null, error); }
    finally { job.current = false; setPending(null); }
  };
  const supported = file && selectedRuntime?.formats.includes(fileFormat) && importer?.formats?.includes(fileFormat);
  const importFile = async () => {
    if (!selectedRuntime || !supported) throw new Error('请选择支持此文件格式的运行系统');
    const attachments: any = {};
    if (selectedRuntime.runtimeId === 'agent-tavern') {
      if (sourceMetadataFile) {
        const declaration = (await fileInput(sourceMetadataFile)).payload;
        attachments.sourceMetadata = declaration.source_metadata ?? declaration;
      }
      if (worldbookFiles.length) attachments.files = worldbookFiles.filter(row =>
        !Array.isArray(attachments.sourceMetadata?.worldbook_files) || attachments.sourceMetadata.worldbook_files.includes(row.webkitRelativePath));
    }
    const receipt = await importer.importFile(file, { runtimeId: selectedRuntime.runtimeId, ...attachments });
    if (receipt?.runtimeId !== selectedRuntime.runtimeId || typeof receipt.workId !== 'string' || !receipt.workId)
      throw Object.assign(new Error('导入已返回，但作品身份无法核对；请在宿主查看原结果'), { unknown: true });
    return receipt;
  };
  const exportBackup = async (input: any) => {
    const receipt = await portable.export(input);
    if (receipt?.delivered !== true) throw Object.assign(new Error('备份下载尚未确认，请核对原导出结果'), { unknown: true });
    return receipt;
  };
  const inspectBackup = async () => {
    const receipt = await portable.inspectRestore(backup);
    if (typeof receipt?.inspectionId !== 'string' || !receipt.inspectionId || !Array.isArray(receipt.works) || !Array.isArray(receipt.conflicts))
      throw new Error('备份预检回执不完整，请保留 ZIP 并重新检查');
    return receipt;
  };
  const restoreBackup = async (onConflict: string) => {
    const receipt = await portable.restore({ inspectionId: backupView.inspection.inspectionId, onConflict });
    return validateRestoredPlayReceipt(receipt);
  };
  const refreshRestored = (result: any) => void run('restore-read', () => onRestored(result), (targets, error) =>
    setBackupView((old: any) => old.result === result ? { ...old, targets, readError: error ?? null, resumeFailed: false } : old));
  useEffect(() => {
    if (backupView.owner === ecosystem && backupView.result?.sessions?.some((row: any) => row.canResume) && onRestored) refreshRestored(backupView.result);
  }, [backupView.result, backupView.owner, ecosystem, onRestored]);
  const importPanel = (scope: string) => <details className="eco-section" data-region="generic-card-import"><summary>导入通用角色卡（JSON / PNG / CHARX）</summary>
    <p>选择开放角色卡文件；包内脚本不会在导入时执行，原件由宿主保留。</p>
    {!importer && <p role="status">文件导入宿主尚未连接，可继续使用已有导入入口。</p>}
    {importer && <fieldset className="eco-import-runtimes" disabled={!!pending || importView.error?.unknown || !!importView.receipt}>
      <legend>导入到哪个运行系统</legend>
      {runtimeChoices.map((row: any) => <label className="eco-import-runtime" key={row.runtimeId}>
        <input type="radio" name={`card-import-runtime-${scope}`} value={row.runtimeId} checked={selectedRuntime?.runtimeId === row.runtimeId}
          disabled={!!file && !row.formats.includes(fileFormat)} onChange={() => setImportChoice({ owner: importer, runtimeId: row.runtimeId })} />
        <span><strong>{row.label}</strong><span className="eco-muted">{importIntent[row.runtimeId] ? `${importIntent[row.runtimeId]} · ` : ''}支持 {row.formats.join(' / ')}</span></span>
      </label>)}
      {!runtimeChoices.length && <p role="status">当前宿主没有可用的导入运行系统。</p>}
      {runtimeChoices.length > 1 && !selectedRuntime && <p role="status">先选一个运行系统，再导入角色卡。</p>}
    </fieldset>}
    <label className="eco-file">角色卡文件<input type="file" accept=".json,.png,.charx" disabled={!!pending || importView.error?.unknown}
      onChange={event => { setFile(event.currentTarget.files?.[0] ?? null); setSourceMetadataFile(null); setWorldbookFiles([]);
        setImportView({ receipt: null, error: null }); }} /></label>
    {file && <p>{file.name}{selectedRuntime && !supported ? ' · 所选运行系统不支持此格式，请选择其它运行系统或文件' : ''}</p>}
    {selectedRuntime?.runtimeId === 'agent-tavern' && fileFormat !== 'charx' && <details data-region="external-worldbook-files">
      <summary>附带外置世界书</summary>
      <label className="eco-file">来源声明 JSON（可选）<input type="file" accept=".json" aria-label="来源声明 JSON"
        disabled={!!pending || importView.error?.unknown || !!importView.receipt}
        onChange={event => setSourceMetadataFile(event.currentTarget.files?.[0] ?? null)} /></label>
      <label className="eco-file">世界书所在的卡包目录<input type="file" multiple {...{ webkitdirectory: '' }} aria-label="世界书卡包目录"
        disabled={!!pending || importView.error?.unknown || !!importView.receipt}
        onChange={event => setWorldbookFiles(Array.from(event.currentTarget.files ?? []).filter(row => row.name.endsWith('.json')).map(row => ({
          name: row.name, webkitRelativePath: row.webkitRelativePath.split('/').slice(1).join('/'), arrayBuffer: () => row.arrayBuffer(),
        })))} /></label>
      <p className="eco-muted">选择声明路径的根目录；只载入来源声明或原卡明确引用的书。CHARX 会直接读取包内文件。</p>
      {sourceMetadataFile && <p>来源声明：{sourceMetadataFile.name}</p>}
      {!!worldbookFiles.length && <p role="status">已选择 {worldbookFiles.length} 个 JSON 文件供声明匹配。</p>}
    </details>}
    <button type="button" className="btn-primary" disabled={!supported || !importer?.importFile || !!pending || importView.error?.unknown || !!importView.receipt}
      onClick={() => void run('import', importFile, (receipt, error) => {
        setImportView({ receipt, error: error ?? null, owner: ecosystem, label: selectedRuntime?.label }); if (receipt) onImported?.(receipt);
      })}>{pending === 'import' ? '正在导入…' : '导入所选角色卡'}</button>
    {importView.error && <p role="alert">{errorText(importView.error)}{importView.error.unknown ? ' · 结果未决，请核对原导入，不再发送。' : ''}</p>}
    {importView.receipt && <div role="status"><p>已收到导入回执：{importView.receipt.title ?? '新角色卡'} · {importView.label}</p>
      <ImportFieldDiagnostics value={importView.receipt.fieldDiagnostics} />
      {(importView.receipt.importWarnings ?? []).map((warning: any) => <p role="alert" key={warning.file}>{warning.message}</p>)}
      {onOpenImported && <button type="button" className="btn-primary" disabled={!!pending || importView.owner !== ecosystem}
        onClick={() => void run('import-open', async () => {
          const result = await onOpenImported(importView.receipt);
          if (result === false) throw new Error('作品尚未打开；请重新核对导入后的作品目录');
          return result;
        }, (_, error) => setImportView((old: any) => ({ ...old, openError: error ?? null })))}>打开导入作品</button>}
      {importView.openError && <p role="alert">{errorText(importView.openError)} · 导入回执仍保留，再点打开只核对作品目录。</p>}
      {(importView.receipt.agentAdaptationItems ?? importView.receipt.adaptationItems ?? []).map((item: any, index: number) =>
        <p key={item.id ?? index}>{item.reason ?? item.kind ?? '需要助手适配'}</p>)}
      {onAdapt && importView.receipt.runtimeId === 'sillytavern' && importView.receipt.workId && <button type="button" className="btn-secondary" disabled={!!pending || importView.owner !== ecosystem}
        onClick={() => onAdapt(importView.receipt)}>交酒馆助手适配</button>}
    </div>}
  </details>;
  const backupPanel = <details className="eco-section" data-region="portable-backup" open><summary>跨设备便携备份与恢复</summary>
    <p>ZIP 保留作品、会话、分支与记忆；自动排除 API Key、认证配置及本地路径。恢复报告冲突或另存副本，不覆盖现有作品。</p>
    {!portable && <p role="status">便携备份宿主尚未连接，此处不会扫描本机或生成空备份。</p>}
    <div className="eco-actions">
      <button type="button" className="btn-secondary" disabled={!work || !portable?.export || !!pending || backupView.error?.unknown}
        onClick={() => void run('work-export', () => exportBackup({ scope: 'work', work: { runtimeId: work.runtimeId, workId: work.workId } }),
          (result, error) => setBackupView((old: any) => ({ ...old, result, error: error ?? null })))}>导出单作品便携备份（无 Key）</button>
      <button type="button" className="btn-secondary" disabled={!portable?.export || !!pending || backupView.error?.unknown}
        onClick={() => void run('machine-export', () => exportBackup({ scope: 'machine' }),
          (result, error) => setBackupView((old: any) => ({ ...old, result, error: error ?? null })))}>导出整机便携备份（无 Key）</button>
    </div>
    <label className="eco-file">从备份 ZIP 恢复<input type="file" accept=".zip" disabled={!!pending || backupView.error?.unknown}
      onChange={event => { setBackup(event.currentTarget.files?.[0] ?? null); setBackupView({ inspection: null, result: null, error: null }); }} /></label>
    {backup && <p>{backup.name}</p>}
    <button type="button" className="btn-secondary" disabled={!backup || !portable?.inspectRestore || !!pending || backupView.error?.unknown}
      onClick={() => void run('inspect', inspectBackup, (inspection, error) => setBackupView({ inspection, result: null, error: error ?? null }))}>检查备份 ZIP</button>
    {backupView.inspection && <div className="eco-preview"><p>预检作品：{backupView.inspection.works?.map((row: any) => row.title ?? row.id).join('、') || '无作品'}</p>
      <p>同名冲突：{backupView.inspection.conflicts?.length ?? 0}</p>
      <div className="eco-actions">{(['report', 'copy'] as const).map(onConflict => <button key={onConflict} type="button" className="btn-secondary"
        disabled={!backupView.inspection.inspectionId || !portable?.restore || !!pending || backupView.error?.unknown || !!backupView.result}
        onClick={() => void run('restore', () => restoreBackup(onConflict),
          (result, error) => setBackupView((old: any) => ({ ...old, owner: ecosystem, result, targets: null, readError: null, resumeFailed: false, error: error ?? null })))}>
        {onConflict === 'report' ? '恢复 · 保留冲突作品' : '恢复 · 冲突另存副本'}</button>)}</div>
    </div>}
    {pending && pending !== 'import' && <p role="status">正在等待备份操作回执…</p>}
    {backupView.error && <p role="alert">{errorText(backupView.error)}{backupView.error.unknown ? ' · 结果未决，请核对原操作，不再发送。' : ''}</p>}
    {backupView.result && <p role="status">{backupView.result.delivered === true ? '已请求浏览器下载备份 ZIP，请在下载列表确认保存。' :
      `已恢复 ${backupView.result.restored?.length ?? 0} 件；冲突 ${backupView.result.conflicts?.length ?? 0} 件。非敏感偏好未自动应用。`}</p>}
    {backupView.result?.draftOnly === true && <p role="status">恢复结果包含尚未接回的项目；可继续的会话与待接回项目分别列出。</p>}
    {backupView.result?.pending?.map((row: any, index: number) => <div key={index} role="status">
      {runtimeLabel(row.runtimeId)} · {row.workId}{row.sessionId && <> · {row.sessionId}</>}：{restoredSessionFeedback(row)}
      {row.registrationError && <p>原会话登记失败：<code>{row.registrationError.code}</code>。请在作品库核对，不重复恢复 ZIP。</p>}
      {(row.registrationError?.code || row.requiredRuntime?.error?.code) && <details><summary>恢复详情</summary><code>{row.registrationError?.code ?? row.requiredRuntime.error.code}</code></details>}
    </div>)}
    {backupView.result?.sessions?.filter((row: any) => !row.canResume).map((row: any) => <p key={JSON.stringify(row.scope)} role="status">
      {runtimeLabel(row.runtimeId)} · {row.workId} · {row.sessionId}：原会话未获继续资格，暂不能继续；请在作品库核对。
    </p>)}
    {backupView.readError && <p role="alert">{backupView.resumeFailed && <>{backupView.readError.operation === 'playClose'
      ? '原会话保存退出未完成，未能进入恢复目标；原页面和草稿仍保留。 '
      : '未能恢复原会话，暂不能继续；请在作品库核对，或明确重新开始。 '}</>}
      {errorText(backupView.readError)}{backupView.readError.code && <> · {backupView.readError.code}</>}</p>}
    {backupView.owner === ecosystem && backupView.result?.sessions?.some((row: any) => row.canResume) && onRestored && <button type="button" className="btn-secondary" disabled={!!pending}
      onClick={() => refreshRestored(backupView.result)}>刷新已恢复存档目录</button>}
    {backupView.targets?.map((row: any) => <div className="eco-actions" key={JSON.stringify(row.scope)} data-restored-session={row.sessionId}>
      <span>{runtimeLabel(row.runtimeId)} · {row.title} · 存档 {row.sessionId} · 分支 {row.branchId}</span>
      {onResumeRestored && <button type="button" className="btn-primary" disabled={!!pending || backupView.owner !== ecosystem}
        onClick={() => void run('restore-resume', async () => {
          const result = await onResumeRestored(row);
          if (result === false) throw Object.assign(new Error('未取得成功进入回执；不会自动新开会话。'), { code: 'RESTORE_RESUME_NOT_CONFIRMED' });
          return result;
        }, (_, error) =>
          setBackupView((old: any) => ({ ...old, readError: error ?? null, resumeFailed: !!error })))}>继续已恢复存档</button>}
    </div>)}
  </details>;
  const ready = mounted && host;
  // 作品库顶栏封顶两行：导入只在导入弹窗里，跨设备备份只在设置页「数据与备份」；逐卡脚本授权在游玩页输入岛。
  const target = ready && nav === 'settings' && settingsPage === 'backup' ? host.querySelector('#view-settings .section-body') : null;
  const importTarget = ready ? host.querySelector('#dialog-import-card .modal-body') : null;
  return <>
  {target && createPortal(<div className="eco-tools" data-region="ecosystem-tools"><style>{css}</style>{backupPanel}</div>, target)}
  {importTarget && createPortal(<div className="eco-tools"><style>{css}</style>{importPanel('dialog')}</div>, importTarget)}
  </>;
}
