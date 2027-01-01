import { createCommittedWorkUiController } from './cooperative-work-ui-consumer.mjs';
import css from './cooperative-work-ui.product-0.1-assembly.css';

const invalid = () => { throw Object.assign(new Error('库存读面缺少准确连接块、节点或目录。'), { code: 'WORK_UI_DATA_INVALID' }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function projectInventory(data) {
  if (!object(data) || !Number.isSafeInteger(data.parts) || data.parts < 0 || !Array.isArray(data.components) || !Array.isArray(data.recipes)
    || data.components.some(row => !object(row) || typeof row.title !== 'string' || typeof row.recipeId !== 'string'
      || ![null, 'usable', 'unsuitable'].includes(row.judgement))
    || data.recipes.some(row => !object(row) || typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || !row.title
      || !Number.isSafeInteger(row.parts) || row.parts <= 0) || new Set(data.recipes.map(row => row.id)).size !== data.recipes.length) invalid();
  return { 剩余连接块: data.parts, 触觉节点: data.components, 节点目录: data.recipes };
}

/** A view adapter on the original SDK/controller. No optimistic settlement, world clock or actor judgement. */
export async function mountAssemblyInventoryUi({ window, root, surface, makeId, onFrame = () => {} }) {
  const document = window.document;
  const style = document.createElement('style'); style.textContent = css; root.before(style);
  const panel = document.createElement('section'); panel.className = 'assembly-panel'; panel.setAttribute('aria-label', '触觉节点工坊');
  panel.innerHTML = `<header class="assembly-heading"><h1>触觉节点</h1><p class="assembly-stock">剩余连接块 <output data-assembly-parts>—</output></p></header>
    <h2>触觉节点</h2><p class="assembly-empty" data-assembly-components-empty>读取当前库存后显示已组装节点。</p><ul data-assembly-components></ul>
    <h2>节点目录</h2><p class="assembly-empty" data-assembly-recipes-empty>正在读取节点目录…</p><ul data-assembly-recipes></ul>
    <div class="assembly-operations"><p class="assembly-feedback" role="status" data-assembly-feedback>正在读取当前库存…</p>
    <div class="assembly-error" role="alert" data-assembly-error hidden><p data-assembly-error-message></p><code data-assembly-error-code></code></div>
    <button type="button" data-assembly-recover hidden>核对原动作</button><button type="button" data-assembly-refresh>读取当前库存</button></div>`;
  root.append(panel);
  const $ = selector => panel.querySelector(selector), controller = createCommittedWorkUiController({ surface, viewId: 'inventory', project: projectInventory, makeId });
  let displayed = null, disposed = false;
  function element(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
  function render(state) {
    const locked = state.busy || Boolean(state.pendingRequestId || state.error) || !state.frame;
    if (state.frame && state.frame.version !== displayed) {
      const focus = document.activeElement?.dataset?.assemblyRecipe;
      const value = state.frame.variableState;
      $('[data-assembly-parts]').textContent = String(value.剩余连接块);
      const components = $('[data-assembly-components]'); components.replaceChildren();
      value.触觉节点.forEach(row => { const li = element('li'); li.append(element('strong', row.title), element('div', { usable: '合用', unsuitable: '不合用' }[row.judgement] ?? '尚未判断')); components.append(li); });
      $('[data-assembly-components-empty]').hidden = value.触觉节点.length > 0;
      $('[data-assembly-components-empty]').textContent = '还没有组装节点；可从下方目录选择。';
      const recipes = $('[data-assembly-recipes]'); recipes.replaceChildren();
      value.节点目录.forEach(row => {
        const li = element('li'); li.className = 'assembly-recipe'; const copy = element('div', undefined, 'assembly-row-copy');
        copy.append(element('strong', row.title), element('small', `需要 ${row.parts} 份连接块`));
        const button = element('button', '组装维修组件'); button.type = 'button'; button.dataset.assemblyRecipe = row.id;
        button.setAttribute('aria-label', `组装维修组件：${row.title}`); li.append(copy, button); recipes.append(li);
      });
      $('[data-assembly-recipes-empty]').hidden = value.节点目录.length > 0;
      $('[data-assembly-recipes-empty]').textContent = '当前版本没有节点配方。';
      displayed = state.frame.version;
      if (focus) [...panel.querySelectorAll('[data-assembly-recipe]')].find(button => button.dataset.assemblyRecipe === focus)?.focus();
    }
    panel.setAttribute('aria-busy', String(state.busy));
    for (const button of panel.querySelectorAll('[data-assembly-recipe]')) button.disabled = locked;
    $('[data-assembly-refresh]').disabled = state.busy || Boolean(state.pendingRequestId);
    $('[data-assembly-recover]').hidden = !state.pendingRequestId; $('[data-assembly-recover]').disabled = state.busy;
    $('[data-assembly-error]').hidden = !state.error;
    $('[data-assembly-error-message]').textContent = state.error?.message ?? '';
    $('[data-assembly-error-code]').textContent = state.error ? [state.error.code, state.error.cause].filter(Boolean).join(' · ') : '';
    $('[data-assembly-feedback]').textContent = state.busy ? '正在核对原动作与库存…' : state.pendingRequestId ? '动作回执尚未确认，请核对原动作。'
      : !state.frame ? '等待读取当前库存。' : state.outcome?.status === 'completed' ? '原动作已提交；组装不等于安装，人物回应以正文为准。'
        : state.outcome?.status === 'failed' ? '原动作失败，当前显示已提交库存。' : state.outcome?.status === 'cancelled' ? '原动作已取消，当前显示已提交库存。' : '选择配方后，原程序核对连接块并组装。';
    onFrame(state.frame);
  }
  const run = task => { void task().catch(() => { /* Original controller retains the error and exact pending request for recovery. */ }); };
  function click(event) {
    const button = event.target.closest('button'); if (!button || !panel.contains(button) || button.disabled) return;
    if (button.dataset.assemblyRecipe) run(() => controller.act('assemble', { recipeId: button.dataset.assemblyRecipe }));
    else if (button.hasAttribute('data-assembly-recover')) run(() => controller.recover());
    else if (button.hasAttribute('data-assembly-refresh')) run(() => controller.read());
  }
  panel.addEventListener('click', click); const unsubscribe = controller.subscribe(render); render(controller.getSnapshot());
  const ui = { controller, refresh: () => controller.read(), dispose() { if (disposed) return; controller.dispose(); disposed = true; unsubscribe(); panel.removeEventListener('click', click); panel.remove(); style.remove(); } };
  try { await ui.refresh(); return ui; } catch (error) { error.workUi = ui; throw error; }
}
