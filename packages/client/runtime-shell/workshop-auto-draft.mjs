import { registerModalSurface } from './modal-surface.mjs';

const topics = { topic: '题材', relationships: '角色关系', worldRules: '世界规则', playStyle: '玩法' };

/** Re-read the host's offer; neither selecting a mode nor reviewing this dialog spends it. */
export async function openAutoDraft({ api, projectId, sessionId, modelSelection, current, reload, resume }) {
  if (document.getElementById('workshop-auto-draft')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'workshop-auto-draft';
  dialog.setAttribute('aria-labelledby', 'draft-review-title');
  dialog.innerHTML = `<style>
    #workshop-auto-draft{box-sizing:border-box;width:min(520px,94vw);max-height:88dvh;overflow:auto;overscroll-behavior:contain;padding:20px;font:inherit;text-align:left}
    #workshop-auto-draft h2{font-size:18px;margin:0}#workshop-auto-draft p{font-size:14px;line-height:1.6;margin:12px 0;overflow-wrap:anywhere}
    #workshop-auto-draft dl{padding:12px 0;display:grid;grid-template-columns:max-content 1fr;gap:9px 14px;border-block:1px solid var(--border-subtle);font-size:14px;line-height:1.6}
    #workshop-auto-draft dt{color:var(--text-secondary)}#workshop-auto-draft dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
    #workshop-auto-draft .answer-question{grid-column:1/-1;overflow-wrap:anywhere;font-weight:600}
    #workshop-auto-draft .answer-question+dd{grid-column:1/-1}
    #workshop-auto-draft footer{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
    #workshop-auto-draft button{font:inherit;font-size:14px;min-height:42px;padding:6px 13px;border-radius:var(--radius-sm,8px);background:transparent;color:inherit;border:1px solid var(--border-strong);cursor:pointer}
    #workshop-auto-draft [data-run]{background:var(--accent);color:var(--accent-fg);border-color:transparent}#workshop-auto-draft button:disabled{opacity:.55}
    #workshop-auto-draft [hidden]{display:none}#workshop-auto-draft [role=alert]{color:var(--danger)}
    </style><h2 id="draft-review-title">核对创作简报</h2><dl></dl>
    <p>将调用工坊模型，依次保存人物与作者备注、开场、世界书和示例对话。只做剩余部分，不会自动试玩、采纳或修改游玩存档。</p>
    <p role="status" aria-live="polite">正在读取草稿…</p>
    <footer><button data-back>返回</button><button data-refresh hidden>查看进度</button><button data-stop hidden>停止制作</button>
    <button data-run hidden>确认简报，自动制作</button></footer>`;
  const find = selector => dialog.querySelector(selector);
  const back = find('[data-back]'), stop = find('[data-stop]'), run = find('[data-run]'), refresh = find('[data-refresh]');
  const status = find('[role=status]');
  const say = (text, error = false) => {
    status.setAttribute('role', error ? 'alert' : 'status');
    status.textContent = text;
  };
  const read = async () => {
    const { guide } = await api.workshop('readOpeningGuide', { projectId });
    if (!current() || guide.sessionId !== sessionId) throw new Error('已切换项目，请回到原草稿核对。');
    return guide;
  };
  let binding, pending = false;
  const running = busy => {
    run.hidden = true;
    refresh.hidden = stop.hidden = !busy;
    back.disabled = busy && pending;
    if (!busy) back.textContent = '返回工坊';
  };
  const settled = async (result, failure) => {
    running(false);
    const project = await api.workshop('authorWorkbenchGetState', { projectId });
    if (project.sessionId !== sessionId || !current()) throw new Error('会话已改变，请重新打开原稿。');
    await reload();
    const version = `已保存到草稿 r${project.state.version}`;
    if (failure) return say(`${failure.message}。${version}，未自动重试。`, true);
    if (result?.status === 'cancelled') return say(`制作已停止，${version}。`);
    if (project.complete && project.state.savedApproval?.autoDraftId === binding.proposalId)
      say(`四块内容已完成，${version}。可以先试玩，再决定是否采纳。`);
    else say(`本次制作已结束，${version}。请核对草稿后再继续。`);
  };
  const inspect = async () => {
    refresh.disabled = true;
    try {
      const guide = await read();
      if (refresh.hidden) return;
      if (!guide.busy && !pending) return await settled();
      if (guide.autoDraft?.proposalId === binding.proposalId && guide.busy)
        say(`正在制作，已保存到草稿 r${guide.autoDraft.revision}。停止后保留已完成的内容。`);
    } catch (error) { if (!refresh.hidden) say(error.message, true); }
    finally { refresh.disabled = false; }
  };
  refresh.onclick = inspect;
  stop.onclick = async () => {
    stop.disabled = true;
    try {
      const receipt = await api.workshop('cancelAutoDraft', binding);
      if (!stop.hidden) say(receipt.cancelled ? '已请求停止，正在核对保存进度…' : '请查看最新制作进度。');
      if (!pending) await inspect();
    } catch (error) { if (!stop.hidden) { stop.disabled = false; say(error.message, true); } }
  };
  run.onclick = async () => {
    if (pending || !current()) return;
    pending = true;
    back.disabled = run.disabled = true;
    let result, failure;
    try {
      const confirmation = await api.requestApproval({ kind: 'agent-proposal', sessionId, proposalId: binding.proposalId });
      if (!current() || !dialog.open) throw new Error('当前项目已变化，未启动制作');
      running(true);
      say('正在制作。每完成一块就保存一次，可随时停止。');
      result = await api.workshop('runAutoDraft', { ...binding, ...(modelSelection && { modelSelection }) },
        { 'x-desktop02-approval': confirmation });
    } catch (error) { failure = error; }
    try {
      if (failure && (await read()).busy) {
        running(true); say('宿主仍在制作，请查看进度，不要重复提交。');
      } else await settled(result, failure);
    } catch (error) { say(`无法核对结果：${error.message}。请重新打开草稿，不要重复提交。`, true); }
    finally { pending = false; back.disabled = false; }
  };
  back.onclick = () => dialog.close();
  dialog.oncancel = event => { if (pending) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  registerModalSurface(dialog, { variant: 'confirm', canClose: () => !pending });
  document.body.append(dialog); dialog.showModal();
  try {
    const guide = await read();
    if (!dialog.open) return;
    const offer = guide.autoDraft;
    if (resume && !offer?.running) {
      await reload();
      say('自动制作已结束，请返回工坊核对最新草稿。');
      return;
    }
    if (guide.pendingInteractions?.length) throw new Error('请返回工坊对话，回答或跳过待答问题，再核对简报。');
    if (!offer) throw new Error('没有可授权的剩余内容。请核对权限、简报和待审提案。');
    binding = { projectId, sessionId, proposalId: offer.proposalId };
    for (const [key, label] of Object.entries(topics)) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label; dd.textContent = guide.authoring.decisions[key];
      find('dl').append(dt, dd);
    }
    for (const { question, selected, custom } of guide.answeredQuestions ?? []) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.className = 'answer-question'; dt.textContent = question;
      dd.textContent = [...selected.map(item => item.description ? `${item.label}：${item.description}` : item.label), custom]
        .filter(Boolean).join('\n');
      find('dl').append(dt, dd);
    }
    if (offer.running) { running(true); say(`正在制作，已保存到草稿 r${offer.revision}。`); }
    else {
      const project = await api.workshop('authorWorkbenchGetState', { projectId });
      if (!current() || project.sessionId !== sessionId || project.state.version !== offer.revision)
        throw new Error('草稿已变化，请重新核对。');
      say(`草稿 r${offer.revision} · 从「${project.generation.title}」开始，还需 ${5 - project.generation.step} 块。`);
      run.hidden = false;
    }
  } catch (error) { say(error.message, true); }
}
