import { registerModalSurface } from './modal-surface.mjs';
import { saveExportBlob } from './file-export.mjs';

function surface(title) {
  if (document.getElementById('rph-learning')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'rph-learning';
  dialog.setAttribute('aria-label', title);
  dialog.style.width = 'min(520px, 94vw)';
  dialog.innerHTML = `<header><strong></strong> <button type="button" data-close>关闭</button></header>
    <p role="status" aria-live="polite"></p><fieldset style="border:0;padding:0;min-width:0;display:grid;gap:10px"></fieldset>`;
  const status = dialog.querySelector('p'), body = dialog.querySelector('fieldset'), close = dialog.querySelector('button');
  dialog.querySelector('strong').textContent = title;
  close.onclick = () => dialog.close();
  dialog.oncancel = e => { if (close.disabled) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  registerModalSurface(dialog, { variant:'sheet', canClose:()=>!close.disabled });
  document.body.append(dialog); dialog.showModal();
  const run = async fn => {
    if (body.disabled) return;
    close.disabled = body.disabled = true;
    status.textContent = '正在处理…';
    try { await fn(); } catch (error) { status.textContent = error.message || '操作失败，请稍后重试。'; }
    finally { close.disabled = body.disabled = false; }
  };
  return { status, body, run };
}

export function openLearning(api, card, correction = '', refresh) {
  const panel = surface('/learn · 审阅后记住');
  if (!panel) return;
  const { body, status, run } = panel;
  const target = card?.sessionId && card.workId && card.runtimeId ?
    { runtimeId:card.runtimeId, workId:card.workId, sessionId:card.sessionId } : undefined;
  body.innerHTML = `<label>补充纠偏（留空读取已提交的重试指导）<textarea rows="2" maxlength="2400" style="width:100%"></textarea></label>
    <div><button data-read>查看原句</button> <button data-summarize>发送给主模型归纳</button></div><section></section>`;
  const field = body.querySelector('textarea'), list = body.querySelector('section');
  field.value = correction;
  const read = summarize => run(async () => {
    list.replaceChildren();
    const text = field.value.trim();
    if (!text && !target) { status.textContent = '请先打开要学习的存档，或在这里输入一条纠偏。'; return; }
    const { candidates } = await api.personalMemory.learn({ target, ...(text && { correction:text }), summarize });
    status.textContent = candidates.length ? '请逐条核对来源、内容和适用范围。' : '当前没有未学习的重试指导。';
    for (const c of candidates) {
      const row = document.createElement('section');
      row.innerHTML = `<p style="overflow-wrap:anywhere"></p><textarea rows="3" aria-label="记忆内容" maxlength="2400" style="width:100%"></textarea>
        <select aria-label="适用范围">${target?'<option value="work">当前作品</option>':''}<option value="play">玩家游玩（跨作品）</option><option value="workshop">工坊创作</option></select>
        <button>确认记住</button>`;
      row.querySelector('p').textContent = `${c.turn ? `第 ${c.turn} 轮指导` : '纠偏原句'}：${c.excerpt}`;
      const rule = row.querySelector('textarea'), scope = row.querySelector('select');
      rule.value = c.text; scope.value = c.recommendedScope;
      row.querySelector('button').onclick = () => run(async () => {
        await api.personalMemory.confirmLearn({id:c.id,scope:scope.value,text:rule.value,confirmed:true});
        row.remove(); status.textContent = '已保存到个人记忆。';
        await refresh?.();
      });
      list.append(row);
    }
  });
  body.querySelector('[data-read]').onclick = () => read(false);
  body.querySelector('[data-summarize]').onclick = () => read(true);
  return read(false);
}

export function deriveWritingPreset(api, onLibrary) {
  const panel = surface('从游玩记忆生成写作预设');
  if (!panel) return;
  const { body, status, run } = panel;
  return run(async () => {
    const { entry, count } = await api.personalMemory.toWritingPreset({name:`我的游玩偏好 ${new Date().toLocaleString('zh-CN')}`});
    status.textContent = `已用 ${count} 条玩家偏好生成「${entry.name}」。未切换当前预设，分享前请核对内容。`;
    body.innerHTML = '<textarea rows="7" readonly aria-label="预设内容"></textarea><button>导出预设 JSON</button>';
    body.querySelector('textarea').value = entry.specification.guide;
    body.querySelector('button').onclick = () => run(async () => {
      const result = await saveExportBlob(JSON.stringify(entry,null,2),`${entry.name}.json`,'application/json');
      status.textContent = result.status === 'cancelled' ? '已取消导出，本机预设保留。' : '已交给系统保存。';
    });
    try { onLibrary(await api.engineConfig.listWritingPresets()); }
    catch { status.textContent += ' 预设列表刷新失败，请重新打开引擎设置。'; }
  });
}
