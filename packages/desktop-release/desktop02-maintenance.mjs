// Embedded in the signed-off Electron entry pair. No renderer IPC or renderer-supplied paths.
export function maintenanceWorker({ dataRoot, closePlay, openPlay, startMaintenance, send, stopping, currentTarget, importTarget }) {
  let current, busy, session, answer, lastId = 0;
  const actions = new Set(['backupLibrary', 'restoreLibrary', 'rollbackSnapshot', 'prepareSafeMode', 'clearSafeMode',
    'exportSession', 'importSession']);
  const rejected = code => ({ ok: false, error: { code } });
  function confirm(id, plan) {
    return new Promise(resolve => {
      const timer = setTimeout(() => answer?.(), 180000);
      answer = decision => { clearTimeout(timer); answer = undefined; resolve(decision); };
      send({ type: 'desktop02-maintenance-plan', id, plan });
    });
  }
  async function execute({ id, method, file, input }) {
    let port, result;
    async function call(method, input) {
      const response = await fetch(port.endpoint, { method: 'POST', redirect: 'error',
        headers: { authorization: port.authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ method, input }) });
      return response.json();
    }
    try {
      if (!actions.has(method)) throw Error('TRANSFER_DENIED');
      const single = method.endsWith('Session'), importing = method === 'importSession';
      if (single && !session) throw Error('TRANSFER_WORK');
      if (importing) session = importTarget(dataRoot, file, session);
      const methods = importing ? ['preflightSession', method] : [method];
      port = await startMaintenance({ dataRoot, workspaceId: 'desktop02', desktopReceipt: true, methods, file, ...(single && { session }) });
      if (!importing) result = await call(method, input);
      else {
        result = await call('preflightSession', {});
        if (result.ok && !stopping()) {
          const { conflict, choices, branches, preflightId, stageCoverage, stageDatabases, stImportCopy } = result.value;
          const decision = await confirm(id, { workId: session.workId, sessionId: session.sessionId,
            conflict, choices, branches: branches.length, ...(stageCoverage && { stageCoverage, stageDatabases }),
            ...(stImportCopy && { stImportCopy }) });
          result = decision?.confirm === true && !stopping()
            ? await call(method, { preflightId, confirm: true, strategy: decision.strategy })
            : rejected('TRANSFER_CANCELLED');
        }
      }
    } catch (error) {
      const code = error.code ?? error.message;
      result = rejected(/^TRANSFER_[A-Z_]{1,40}$/.test(code) ? code : 'TRANSFER_FAILED');
    }
    finally { await port?.close(); }
    if (stopping()) return;
    const host = await openPlay();
    current = undefined;
    send({ type: 'desktop02-maintenance-ready', id, result, url: host.url, healthUrl: host.healthUrl });
  }
  function receive(message) {
    if (!message?.type?.startsWith('desktop02-maintenance-') || stopping()) return;
    const { id, type } = message;
    if (type === 'desktop02-maintenance-decision' && id === current && answer) return answer(message.decision);
    if (busy || !Number.isSafeInteger(id) || id < 1) return;
    if (type === 'desktop02-maintenance-begin' && !current && id > lastId) {
      current = lastId = id;
      try { session = message.single ? currentTarget?.() : undefined; }
      catch { session = undefined; }
      busy = closePlay().then(() => send({ type: 'desktop02-maintenance-closed', id }));
    } else if (type === 'desktop02-maintenance-run' && id === current) busy = execute(message);
    else return;
    busy = busy.catch(() => {
      current = -1;
      send({ type: 'desktop02-maintenance-failed', id });
    }).finally(() => { busy = undefined; });
  }
  return { receive, drain() { answer?.(); return busy; } };
}

export async function handoffMaintenance(child, id, command, decide) {
  return new Promise((resolve, reject) => {
    let closed = false, asked = false, finished = false;
    const fail = () => finish(new Error('PORTABLE_MAINTENANCE_UNCONFIRMED'));
    const timer = setTimeout(fail, 300000);
    function finish(error, reply) {
      finished = true;
      clearTimeout(timer);
      child.off('message', receive); child.off('exit', fail); child.off('disconnect', fail);
      if (error) reject(error); else resolve(reply);
    }
    function receive(reply) {
      if (reply?.id !== id) return;
      if (reply.type === 'desktop02-maintenance-failed') return fail();
      if (!closed && reply.type === 'desktop02-maintenance-closed') {
        closed = true;
        child.send({ ...command, type: 'desktop02-maintenance-run', id }, error => { if (error) fail(); });
      } else if (closed && !asked && command.method === 'importSession' && reply.type === 'desktop02-maintenance-plan') {
        asked = true;
        Promise.resolve().then(() => decide?.(reply.plan)).catch(() => undefined).then(decision => {
          if (!finished && child.connected) child.send({ type: 'desktop02-maintenance-decision', id, decision }, error => { if (error) fail(); });
        });
      } else if (closed && reply.type === 'desktop02-maintenance-ready') finish(null, reply);
    }
    child.on('message', receive); child.once('exit', fail); child.once('disconnect', fail);
    child.send({ type: 'desktop02-maintenance-begin', id, single: command.method.endsWith('Session') }, error => { if (error) fail(); });
  });
}

export function installMaintenanceMenu({ Menu, MenuItem, window, dialog, run, available, lastSnapshot }) {
  let pending = false;
  const risks = {
    exportSession: '支持酒馆和增强酒馆。活世界请用整库快照。文件含聊天原文，未加密，请妥善保管。',
    importSession: '支持酒馆和增强酒馆。活世界请用整库还原。请选择与当前作品匹配的可信 .rphx 存档。检查后会再次请你确认。',
    backupLibrary: '包含受管作品、存档、聊天原文、记忆、偏好和已保存的人设及头像，不含模型密钥。文件未加密，请妥善保管。',
    restoreLibrary: '整库还原会替换当前受管资料，不会合并。备份后新增的作品和存档可能消失，进度、记忆、偏好、分组和作品移除记录会回到备份时的状态。本机密钥不变。还原前会留存快照，但有新进度后可能无法回滚。请先另存当前进度，只使用同一工作区的可信 .rphx 文件。',
    rollbackSnapshot: '将恢复上次导入或还原涉及的文件，原有的损坏文件也会回来。检测到进度冲突会拒绝覆盖。回滚后不能再次撤销。',
    prepareSafeMode: '将恢复中断的迁档，停用外部插件，隔离损坏的引擎配置和作品登记。相关作品可能暂时无法打开，原件和存档保留。若插件启用记录格式损坏，会隔离原记录，保留插件文件，退出安全启动后需逐个确认启用。模型设置损坏时会保留原文件，清除损坏或失去主模型的配置；供应商目录损坏时将置空。目录或授权记录损坏时需重新授权。请核对接口和模型。用量记录损坏时将保留原件并重新记账，之前的用量请向服务方核对。最近访问记录损坏会清空列表；界面偏好损坏会重置并关闭“显示推荐行动”。',
    clearSafeMode: '退出后按现有记录加载插件。若损坏的启用记录已隔离，请逐个确认启用插件。退出不会修复损坏的登记、放回已隔离的配置或撤销重置。故障未排除时可能再次启动失败。',
  };
  const busy = '资料库正在使用。请等原操作结束，不要删除锁文件。';
  const sensitiveData = '资料可能含密钥或其他凭据，已停止。请勿分享文件；在来源设备排查敏感内容，移除后再导出。';
  const errors = {
    TRANSFER_RECEIPT_UNKNOWN: '操作可能已经生效，但未能保存完成回执。请核对作品、存档和最新进度，不要重复操作。',
    TRANSFER_CANCELLED: '已取消导入，存档未改动。',
    TRANSFER_BUSY: busy, TRANSFER_HOST_BUSY: busy,
    TRANSFER_STALE: '资料已变化或确认已过期。请核对并另存最新进度，勿用旧快照覆盖。',
    TRANSFER_SNAPSHOT: '回滚快照缺失或损坏。请保留本机资料并核对备份。',
    TRANSFER_WORKSPACE: '无法确认资料属于同一工作区。请核对快照来源。',
    TRANSFER_PERSONAS: '人设目录缺失或与当前身份不一致。请保留原资料，核对包含人设和偏好的完整备份。',
    TRANSFER_ST_SESSION: '本机酒馆存档损坏，未能备份整库。请保留原目录，先逐档导出仍能读取的进度。',
    TRANSFER_ST_COLLISION: '本机有损坏的酒馆存档与备份同名，未还原。请保留原目录，换用空目录核对备份。',
    TRANSFER_LWN: '活世界的剧情、存档目录或提交记录不匹配。请保留原资料，改用完整的整库备份。',
    TRANSFER_LWN_UNBOUND: '旧版活世界存档缺少换机所需的归属记录，请保留原机资料。',
    TRANSFER_REGISTRY: '作品登记异常，请保留资料和原件，使用安全启动核对作品和存档。',
    TRANSFER_PLUGIN_STATE: '插件启用记录损坏，仍处于安全启动。请再次选择「离线维护 → 进入安全启动」并确认，隔离原记录后再退出安全启动。',
    TRANSFER_SECRET: sensitiveData,
    TRANSFER_INTEGRITY: '备份未通过完整性检查。请核对来源和文件是否完整。',
    TRANSFER_LIBRARY_GROUPS: '作品分组记录损坏。请保留原件，核对本机资料和备份。',
    TRANSFER_LIBRARY_REMOVALS: '作品移除记录损坏。请保留原件，核对本机资料和备份。',
    TRANSFER_PATH_TOO_LONG: '存档路径过长，请将数据目录或备份目标移至较浅的文件夹后重试。',
    TRANSFER_PATH: '请核对资料和备份的位置，不要使用链接或将备份放在资料库内。',
  };
  const actions = [ ['导出当前存档…', 'exportSession'], ['预检并导入本作品存档…', 'importSession'],
    ['整库备份…', 'backupLibrary'], ['还原整库…', 'restoreLibrary'], ['回滚上次导入或还原', 'rollbackSnapshot'],
    ['进入安全启动', 'prepareSafeMode'], ['退出安全启动', 'clearSafeMode'] ];
  async function decide(plan) {
    const labels = { 'keep-both-branch': '保留双方', 'replace-with-pre-snapshot': '先快照再替换' };
    const choices = plan.conflict ? plan.choices.map(key => labels[key]) : ['确认导入'];
    const progress = plan.stageCoverage === 'legacy-unknown'
      ? '旧版增强酒馆单档未包含作者面板进度。如需保留，请先取消，在原机用新版重新导出，或使用整库备份。\n\n'
      : plan.stageCoverage === 'complete' ? '来档面板数据库：' + plan.stageDatabases + ' 个\n' : '';
    const { response } = await dialog.showMessageBox(window, { type: 'warning', message: '确认导入此存档？',
      detail: progress + '作品：' + plan.workId + '\n存档：' + plan.sessionId + '\n分支：' + plan.branches +
        (plan.conflict ? '（与本机存档冲突）' : ''), buttons: ['取消', ...choices], defaultId: 0, cancelId: 0 });
    if (response > 0 && response <= choices.length) return { confirm: true, strategy: plan.choices[response - 1] };
  }
  async function choose(label, method) {
    if (pending || !available()) return;
    pending = true;
    try {
      let file;
      const snapshotId = method === 'rollbackSnapshot' ? await lastSnapshot() : null;
      if (method === 'rollbackSnapshot' && !snapshotId) {
        await dialog.showMessageBox(window, { message: '未取得可回滚的快照。请先核对本机存档和上次操作结果。' });
        return;
      }
      if (method === 'backupLibrary') file = (await dialog.showSaveDialog(window, { defaultPath: 'library.rphx' })).filePath;
      if (method === 'exportSession') file = (await dialog.showSaveDialog(window, { defaultPath: 'session.rphx' })).filePath;
      if (method === 'restoreLibrary' || method === 'importSession') file = (await dialog.showOpenDialog(window, { properties: ['openFile'] })).filePaths[0];
      if ((method.endsWith('Library') || method.endsWith('Session')) && !file) return;
      const consent = await dialog.showMessageBox(window, { type: 'warning', message: label,
        detail: risks[method] + '\n\n将关闭当前游玩并重新启动。请先保存未提交的编辑。',
        buttons: ['取消', '确认继续'], defaultId: 0, cancelId: 0 });
      if (consent.response !== 1 || !available()) return;
      const input = method === 'backupLibrary' || method.endsWith('Session') ? {} : method === 'prepareSafeMode' ? { force: true } :
        { confirm: true, ...(method === 'rollbackSnapshot' && { snapshotId }) };
      const result = await run({ method, file, input }, decide);
      const code = result.error?.code;
      const retained = method === 'restoreLibrary' && result.ok && result.value?.retainedUnreadableSt;
      const message = retained ? '备份中的资料已还原。本机另有 ' + retained + ' 个损坏的酒馆存档留在原处，未修复。请保留原件。'
        : result.ok ? (['restoreLibrary', 'importSession'].includes(method) && result.value?.snapshotId === null
        ? '资料没有变化，原有回滚记录保持不变。' : '维护完成，已重新启动游玩。')
        : code === 'TRANSFER_WORK' && method.endsWith('Session') ? '请先打开对应作品的酒馆或增强酒馆存档，并核对作品版本和开局。活世界请用整库快照。'
        : code === 'TRANSFER_WORK' ? '作品登记或素材不完整，请核对备份和本机原件。'
        : errors[code] ?? '维护未完成，请保留原件并核对资料和备份。错误代号：' + code;
      await dialog.showMessageBox(window, { message });
    } catch { dialog.showErrorBox('维护结果待核对', '请正常退出后重新打开，核对存档和快照，勿重复执行。'); }
    finally { pending = false; }
  }
  const menu = Menu.getApplicationMenu() ?? Menu.buildFromTemplate([]);
  const item = new MenuItem({ label: '离线维护', submenu: actions.map(([label, method]) =>
    ({ label, click: () => choose(label, method) })) });
  menu.append(item); Menu.setApplicationMenu(menu);
}

// Drain the old page and bind a fresh one only after the offline writer has released its lock.
export function desktopMaintenance({ electron, window, child, dataRoot, available, detach, reconnect }) {
  let active, interrupted = false, id = 0;
  const { Menu, MenuItem, dialog } = electron;
  installMaintenanceMenu({ Menu, MenuItem, window, dialog,
    lastSnapshot: async () => (await import('./product/packages/archive-transfer/maintenance-receipt.mjs')).desktopSnapshot(dataRoot),
    available: () => !interrupted && !active && available(),
    run(command, decide) {
      active = (async () => {
        await detach();
        for (const guest of window.getChildWindows()) guest.destroy();
        await window.loadURL('about:blank');
        const reply = await handoffMaintenance(child, ++id, command, decide);
        const next = new URL(reply.url);
        if (next.protocol !== 'http:' || next.hostname !== '127.0.0.1' || !next.hash ||
            new URL(reply.healthUrl).origin !== next.origin) throw Error('DESKTOP_02_ORIGIN');
        const health = await fetch(reply.healthUrl, {redirect: 'error'});
        if (!health.ok) throw Error('DESKTOP_02_HEALTH');
        reconnect(next);
        await window.loadURL(reply.url);
        return reply.result;
      })().catch(error => { interrupted = true; throw error; }).finally(() => { active = undefined; });
      return active;
    } });
  return { get active() { return active; } };
}
