import { registerModalSurface } from '../runtime-shell/modal-surface.mjs';
import { createWorkshopAdoptionHistory } from './workshop-adoption-history.mjs';

const groupLabels = { authorState: '原状态更新', formulas: '公式', owners: '人物归属', natural: '人物简称',
  workshopTriggers: '按工坊规则触发', joinRanges: '拼回断开的量词' };
const authorStateReasons = {
  AT_STATE_NO_OPENING: '当前开场白没有可启用的原状态声明',
  AUTHOR_STATE_INVALID: '原状态声明存在冲突或不符合协议，不能启用',
  AT_STATE_PREVIEW_UNAVAILABLE: '原状态校验未通过，暂不能启用',
};
const reasons = {
  'ambiguous-name-declaration': '姓名声明有歧义',
  'missing-group-fields': '缺少可用的姓名或同组字段',
  'overlapping-groups': '多个分组重复声明了同一字段',
  'incomplete-formula-binding': '算式缺少可用的输入或目标字段',
  'unparsed-formula-condition': '无法完整识别算式的生效条件',
  'unparsed-bridge-condition': '周期与库存的关联条件不明确',
  'incomplete-calendar-binding': '无法核实日期、月份与季节的对应关系',
  'incomplete-priority-binding': '分类、库存或扣除顺序不完整',
  'conflicting-priority': '存在多种扣除顺序',
  'conflicting-formulas': '同一字段有相互冲突的公式',
  'cyclic-formulas': '公式之间循环依赖',
  unparseable: '无法识别完整算式', type_mismatch: '字段类型不支持计算', ambiguous: '规则指向不明确',
};

export const atRuleNames = groups => groups.map(group => groupLabels[group] ?? group).join('、');

const hasId = value => typeof value === 'string' && Boolean(value.trim());
const sameGroups = (left, right) => Array.isArray(left) && Array.isArray(right) &&
  left.length === right.length && left.every((key, i) => key === right[i]);
const isIndexList = value => Array.isArray(value) && value.every(item => Number.isSafeInteger(item) && item >= 0);
const sameIndexList = (left, right) => Array.isArray(left) && Array.isArray(right) &&
  left.length === right.length && left.every((item, i) => item === right[i]);
const isValidAtAuthorState = value => Boolean(value && value.enabled === true && hasId(value.protocol) &&
  isIndexList(value.openingIndices) && isIndexList(value.groupOpeningIndices));
const protocolLabel = protocol => protocol === 'merge' ? '增量合并（merge）' : (hasId(protocol) ? protocol : '未标明');
const formatOpeningRanges = (indices, label) => isIndexList(indices) && indices.length
  ? `${label} ${indices.map(index => `#${index + 1}`).join('、')}` : '';
const describeAuthorStateScope = row => [
  formatOpeningRanges(row?.openingIndices, '普通开场'),
  formatOpeningRanges(row?.groupOpeningIndices, '群聊开场'),
].filter(Boolean).join('；') || '无';
const isUnknownAdoptionError = error => error?.code === 'RPH_02_NO_RECEIPT' ||
  error?.code === 'WORKSHOP_ADOPTION_RECEIPT' || error?.unknown === true;
const adoptErrorMessage = (error, isAuthorState = false) => {
  const detail = hasId(error?.message) ? error.message.trim() : '';
  const withDetail = hint => detail ? `${hint}（${detail}）` : hint;
  switch (error?.code) {
    case 'OPERATION_ID': return withDetail('缺少或无效的原状态操作编号，请返回工坊重新预览');
    case 'AT_RULES_STALE': return withDetail('原件、操作编号或所选规则已变化，请返回工坊重新预览');
    case 'AT_RULES_APPROVAL': return withDetail('规则审批未通过或已失效，请重新确认后再另建');
    case 'OPERATION_CONFLICT': return withDetail('原操作编号已绑定其他参数，不可混用，请核对作品库并重新预览');
    default:
      if (isAuthorState && isUnknownAdoptionError(error)) {
        return '未收到保存结果，请点击「核对另建状态」只读查回原操作号，避免重复另建。';
      }
      if (error?.code === 'WORKSHOP_ADOPTION_RECEIPT') {
        return detail || '未取得匹配的采用回执，请核对原操作号。';
      }
      if (error?.code === 'RPH_02_NO_RECEIPT' || error?.unknown === true) {
        return '未收到保存结果，请先核对另建状态与作品库，避免重复另建。';
      }
      return detail || '另建作品失败';
  }
};
const matchesAuthorStateReceipt = (input, receipt, expectedAuthorState = null) => {
  const runtime = receipt?.runtimeId ?? receipt?.targetRuntimeId;
  const sourceRevision = receipt?.sourceRevision ?? receipt?.expectedRevision;
  const ruleGroups = receipt?.ruleGroups ?? receipt?.atRules?.groups;
  const done = receipt?.state === 'completed' || receipt?.status === 'committed';
  if (receipt?.operationId !== input.operationId || !done || receipt.mode !== 'create' ||
      runtime !== 'agent-tavern' || !hasId(receipt.workId) || sourceRevision !== input.expectedRevision ||
      !sameGroups(ruleGroups, input.atRules.groups) || !isValidAtAuthorState(receipt.atAuthorState)) {
    return false;
  }
  if (!expectedAuthorState) return true;
  return receipt.atAuthorState.protocol === expectedAuthorState.protocol &&
    sameIndexList(receipt.atAuthorState.openingIndices, expectedAuthorState.openingIndices) &&
    sameIndexList(receipt.atAuthorState.groupOpeningIndices, expectedAuthorState.groupOpeningIndices);
};

function triggerText(rule) {
  if (rule.kind === 'season') return `${rule.day} 或 ${rule.month} 变化时，按原卡历法计算`;
  if (rule.kind === 'derived') return rule.dependencies.length ? `${rule.dependencies.join('、')} 中任一项变化时` : '每次结算时';
  const { field, kind, step } = rule.trigger;
  return kind === 'increase' ? `${field} 每增加 ${step}，结算一次` : `${field} 变化时`;
}

function reviewMarkup({ formulas, owners, triggers, choices, authorState = null, restrictions = [] }, esc) {
  const fields = list => list.map(key => `<code>${esc(key)}</code>`).join('、');
  const evidence = source => `<blockquote><code>${esc(source.fieldPath ?? source.sourcePath)}</code>
    <span>${esc(source.snippet)}</span></blockquote>`;
  const allChoices = authorState?.choices?.length ? [...choices, ...authorState.choices] : choices;
  const available = key => allChoices.some(choice => choice.groups.includes(key));
  const option = (key, summary) => `<label class="at-rule-choice">
    <input type="checkbox" value="${key}" ${available(key) ? '' : 'disabled'}>
    <strong>${groupLabels[key]} · ${esc(summary)}</strong></label>`;
  const authorStateSection = authorState ? `<section class="at-author-state">
    ${option('authorState', authorState.available && authorState.choices?.length
      ? `${authorState.choices.length} 组可用组合` : '暂无可用组合')}
    <p>仅接入已支持的原状态更新协议，不执行面板脚本，也不与公式、人物归属或其简称方案合签。</p>
    ${authorState.choices?.length ? `<ul>${authorState.choices.map(row => `<li>
      <strong>${esc(atRuleNames(row.groups))}</strong> · 协议：${esc(protocolLabel(row.protocol))} · 适用范围：${esc(describeAuthorStateScope(row))}
    </li>`).join('')}</ul>` : ''}
    ${authorState.unavailable?.length ? `<details class="at-unavailable" data-at-state-unavailable><summary>原状态更新 · ${authorState.unavailable.length} 项暂不可用</summary>
      ${authorState.unavailable.map(row => `<article><strong>${esc(atRuleNames(row.groups))}</strong>
        <p>${esc(authorStateReasons[row.code] ?? row.code)}</p></article>`).join('')}
    </details>` : ''}
    </section>` : '';
  const formula = rule => `<article>
    <strong>${rule.inferred ? '跨来源推断' : '原卡明示'} · ${esc(triggerText(rule))}</strong>
    ${rule.deductionFormula ? `<code class="at-expression">${esc(rule.deductionFormula)}</code>` : ''}
    <code class="at-expression">${esc(rule.formula)}</code>
    <details><summary>查看 ${rule.sources.length} 处原文依据</summary>${rule.sources.map(evidence).join('')}</details>
  </article>`;
  const owner = row => {
    const binding = owners.natural?.bindings.find(item => item.nameField === row.nameField);
    const names = binding ? `${esc(binding.owner)} · ${binding.aliases.length
      ? `简称 ${binding.aliases.map(item => esc(item.alias)).join('、')}` : '只认全名'} · ` : '';
    const sources = binding ? binding.aliases.map(item => `<p>简称「${esc(item.alias)}」来自 ${esc(item.entryId)}${item.single ? '，单字需第二处印证' : ''}</p>${evidence(item)}`).join('') : '';
    const writable = binding && [...binding.statusFields, ...binding.numericFields, ...binding.percentFields];
    return `<details class="at-owner"><summary>${names}姓名字段 <code>${esc(row.nameField)}</code> · 共 ${row.fields.length} 项</summary>
      ${sources}${writable ? `<p>可更新：${writable.length ? fields(writable) : '无'}。本组其他字段保持原值。</p>` : ''}
      <p>前缀 <code>${esc(row.prefix)}</code> 覆盖：${fields(row.fields)}</p>${evidence(row)}</details>`;
  };
  const rejected = (key, rows) => rows.length ? `<details class="at-unavailable"><summary>${groupLabels[key]} · ${rows.length} 项未采用</summary>
    ${key === 'owners' ? '<p>这些声明不参与人物归属核对，也不会因此冻结字段。</p>' : ''}
    ${rows.map(row => `<article><strong>${esc(row.detail || reasons[row.reason] || row.reason)}</strong>
      ${row.targets?.length ? `<p>涉及字段：${fields(row.targets)}</p>` : ''}
      ${row.nameField ? owner(row) : row.sources.map(evidence).join('')}</article>`).join('')}
    </details>` : '';
  const covered = owners.groups.reduce((count, group) => count + group.fields.length, 0);
  const blocked = owners.rejected.filter(row => row.blocked);
  const conflicts = blocked.length ? `<section class="at-conflicts">
    <strong>来源冲突 · ${blocked.length} 组</strong>
    <p>启用人物归属后，以下字段将冻结。请核对原模板后重新确认。</p>
    ${blocked.map(row => `<article><p>冻结字段：${fields(row.fields)}</p>
      ${row.conflicts?.length ? row.conflicts.map(({ field, sources }) => `<details><summary>对照 <code>${esc(field)}</code> 的冲突声明</summary>
        ${sources.map(evidence).join('')}</details>`).join('') : `<p>${esc(reasons[row.reason] ?? row.reason)}</p>${evidence(row)}`}</article>`).join('')}
    </section>` : '';
  return `${restrictions.map(row => `<p class="at-conflicts">${esc(groupLabels[row.group] ?? '组合限制')}：${esc(row.reason)}</p>`).join('')}
    ${authorStateSection}
    ${formulas.rules.length ? `<section>
    ${option('formulas', `${formulas.rules.length} 条算式，接管 ${formulas.ownedFields.length} 个字段`)}
    <p>${fields(formulas.ownedFields)}</p>
    <p>同组公式一起启用。跨周期另有收支时，须说明发生在周期结算前还是之后。</p>
    ${formulas.rules.map(formula).join('')}
    </section>` : ''}
    ${owners.groups.length ? `<section>
    ${option('owners', `${owners.groups.length} 组，覆盖 ${covered} 个字段`)}
    ${owners.natural ? `<p><strong>自然叙事归属实验</strong> · 使用下列全名和有原卡依据的简称，核对正文中连续的本人动作。单字简称须有另一处独立印证。只更新所列短状态、数值和百分比，不用转述或台词记账。</p>`
      : '<p>只核对以本人全名开头的简单动作句，复句和简称可能漏记。</p>'}
    <p>无法确认归属时整笔状态不变，正文保留，可在该楼「仅重算状态」。</p>
    ${owners.groups.map(owner).join('')}
    </section>` : ''}
    ${triggers ? `<section>
    ${option('workshopTriggers', `世界书有 ${triggers.regexEntries} 条动态正则条目`)}
    <p>适合按工坊规则制作、在默认模式下漏触发的卡。默认查最近两条合并消息，条目可另定深度。整张卡不再按 ST 的副关键词、竞争组和冷却筛选，插入位置、正则和 EJS 处理也可能变化。</p>
    ${triggers.joins ? `${option('joinRanges', `${triggers.affectedEntries} 条中可拼接 ${triggers.joins} 处`)}
      <p>需先选工坊规则。只在匹配时拼接，不改原键；能编译不一定符合作者本意。</p>
      ${triggers.samples.length ? `<details><summary>对照原键与拼接结果</summary>${triggers.samples.map(row => `<article>
        <strong>第 ${row.index + 1} 条 · 关键词 ${row.first + 1}–${row.last + 1}</strong>
        <code class="at-expression">${esc(row.parts.join(' ｜ '))}</code><code class="at-expression">→ ${esc(row.key)}</code>
      </article>`).join('')}</details>` : ''}` : ''}
    </section>` : ''}
    ${conflicts}${rejected('formulas', formulas.rejected)}${rejected('owners', owners.rejected.filter(row => !row.blocked))}`;
}

// A preview belongs to this open dialog only. Nothing is cached in the card or carried into ordinary adoption.
export function openAtRuleReview({ api, esc, title, source, expectedRevision, current, adopt, check: recheckFn, onClose, onRecovered, fromImport = false }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-dialog at-rule-review';
  dialog.setAttribute('aria-labelledby', 'at-rule-title');
  dialog.innerHTML = `<header class="modal-head"><h2 class="modal-title" id="at-rule-title">${esc(title)} · 核对 AT 规则</h2></header>
    <div class="modal-body" tabindex="0"><p data-at-origin></p><div data-at-candidates></div></div>
    <footer class="modal-foot"><span role="status" aria-live="polite">正在读取已保存的规则…</span>
      <button type="button" class="btn-secondary" data-at-recheck hidden>核对另建状态</button>
      <button type="button" class="btn-secondary" data-at-back>${fromImport ? '只保留 ST 原卡' : '返回工坊'}</button>
      <button type="button" class="btn-primary" data-at-confirm disabled>确认并另建 AT 作品</button></footer>`;
  const find = selector => dialog.querySelector(selector);
  const recheck = find('[data-at-recheck]'), back = find('[data-at-back]'), confirm = find('[data-at-confirm]'), status = find('[role="status"]');
  const candidates = find('[data-at-candidates]');
  const boxes = () => Array.from(candidates.querySelectorAll('input[type="checkbox"]'));
  let choices = [], authorState = null, blockedCount = 0, natural = false, submitting = false, rechecking = false, invalid = false, modePicker, pendingInput = null, pendingExpectedState = null;
  const selected = () => {
    const stateBox = find('input[value="authorState"]');
    const triggerBox = find('input[value="workshopTriggers"]');
    const joinBox = find('input[value="joinRanges"]');
    if (stateBox?.checked) {
      const groups = ['authorState', ...(triggerBox?.checked ? ['workshopTriggers'] : []),
        ...(triggerBox?.checked && joinBox?.checked ? ['joinRanges'] : [])];
      const match = authorState?.choices?.find(choice => sameGroups(choice.groups, groups));
      return match ? { ...match, isAuthorState: true, operationId: authorState.operationId } : undefined;
    }
    const groups = boxes().filter(box => box.checked).map(box => box.value);
    return choices.find(choice => sameGroups(choice.groups, groups));
  };
  function fail(message) {
    invalid = true;
    confirm.disabled = true;
    if (modePicker) modePicker.disabled = true;
    for (const box of boxes()) box.disabled = true;
    status.classList.add('is-error');
    status.textContent = message;
  }
  function check() {
    if (!dialog.open || invalid) return false;
    if (current()) return true;
    fail('来源或草稿已变化，请返回工坊重新核对。');
    return false;
  }
  function update() {
    if (!check()) return;
    const stateBox = find('input[value="authorState"]');
    const formulaBox = find('input[value="formulas"]');
    const ownerBox = find('input[value="owners"]');
    const triggerBox = find('input[value="workshopTriggers"]');
    const joinBox = find('input[value="joinRanges"]');
    if (authorState) {
      const stateChoices = authorState.choices ?? [];
      const ordinaryHas = key => choices.some(choice => choice.groups.includes(key));
      if (stateBox?.checked) {
        if (formulaBox) { formulaBox.checked = false; formulaBox.disabled = true; }
        if (ownerBox) { ownerBox.checked = false; ownerBox.disabled = true; }
        if (modePicker) modePicker.disabled = true;
        if (triggerBox) {
          triggerBox.disabled = !stateChoices.some(choice => sameGroups(choice.groups, ['authorState', 'workshopTriggers']));
          if (triggerBox.disabled) triggerBox.checked = false;
        }
        if (joinBox) {
          joinBox.disabled = !triggerBox?.checked ||
            !stateChoices.some(choice => sameGroups(choice.groups, ['authorState', 'workshopTriggers', 'joinRanges']));
          if (joinBox.disabled) joinBox.checked = false;
        }
      } else if (formulaBox?.checked || ownerBox?.checked) {
        if (stateBox) stateBox.disabled = true;
        if (formulaBox) formulaBox.disabled = !ordinaryHas('formulas');
        if (ownerBox) ownerBox.disabled = !ordinaryHas('owners');
        if (modePicker) modePicker.disabled = false;
        if (triggerBox) {
          triggerBox.disabled = !ordinaryHas('workshopTriggers');
          if (triggerBox.disabled) triggerBox.checked = false;
        }
        if (joinBox) {
          joinBox.disabled = !triggerBox?.checked || !ordinaryHas('joinRanges');
          if (joinBox.disabled) joinBox.checked = false;
        }
      } else {
        if (stateBox) stateBox.disabled = !(authorState.available && stateChoices.length);
        if (formulaBox) formulaBox.disabled = !ordinaryHas('formulas');
        if (ownerBox) ownerBox.disabled = !ordinaryHas('owners');
        if (modePicker) modePicker.disabled = false;
        if (triggerBox) {
          triggerBox.disabled = !ordinaryHas('workshopTriggers') &&
            !stateChoices.some(choice => choice.groups.includes('workshopTriggers'));
          if (triggerBox.disabled) triggerBox.checked = false;
        }
        if (joinBox) {
          joinBox.disabled = !triggerBox?.checked ||
            (!ordinaryHas('joinRanges') && !stateChoices.some(choice => choice.groups.includes('joinRanges')));
          if (joinBox.disabled) joinBox.checked = false;
        }
      }
    } else if (joinBox) {
      joinBox.disabled = !triggerBox?.checked;
      if (joinBox.disabled) joinBox.checked = false;
    }
    const choice = selected();
    const hasAnyChoice = choices.length > 0 || Boolean(authorState?.choices?.length);
    confirm.disabled = !choice;
    const warning = blockedCount && choice?.groups.includes('owners') ? `另有 ${blockedCount} 组冲突字段将冻结。` : '';
    const mode = natural && choice?.groups.includes('owners') ? '（自然叙事实验）' : '';
    const stateScope = choice?.isAuthorState ? `（协议：${protocolLabel(choice.protocol)}；${describeAuthorStateScope(choice)}）` : '';
    status.classList.remove('is-error');
    status.textContent = choice ? `新作品启用：${atRuleNames(choice.groups)}${mode}${stateScope}。${warning}原作和已有聊天不变。`
      : !hasAnyChoice ? (fromImport ? '没有可启用的规则。原卡已入库，可在工坊另建普通 AT 作品。' : '没有可启用的规则。返回工坊后仍可选择「采用草稿」。')
      : boxes().some(box => box.checked) ? '当前组合不可用，请调整选择。' : '请选择要启用的规则类别。';
  }
  async function preview() {
    try {
      const result = await api.workshop('previewAtRules', { source, expectedRevision, includeAuthorState: true });
      if (!check()) return;
      if (result.revision !== expectedRevision) return fail('草稿版本已变化，请重新打开原卡核对。');
      authorState = result.authorState ?? null;
      blockedCount = result.owners.rejected.filter(row => row.blocked).length;
      const origin = fromImport ? 'ST 原卡已入库' : expectedRevision === 0 ? '原卡' : '已保存草稿';
      find('[data-at-origin]').textContent = `${origin} · 第 ${expectedRevision} 版 · ${result.fieldCount} 个状态字段`;
      const render = () => {
        const variant = modePicker?.value === 'natural' ? result.naturalVariant : null;
        const owners = variant ? { ...result.owners, natural: variant.binding } : result.owners;
        natural = Boolean(owners.natural);
        choices = variant ? [...result.choices.filter(c => !c.groups.includes('owners')), ...variant.choices] : result.choices;
        const retained = boxes().filter(box => box.checked && box.value !== 'owners').map(box => box.value);
        candidates.innerHTML = reviewMarkup({ ...result, choices, owners, authorState }, esc);
        for (const box of boxes()) box.checked = retained.includes(box.value);
        update();
      };
      if (result.naturalVariant) {
        const label = document.createElement('label');
        label.className = 'at-rule-choice';
        label.innerHTML = '人物归属方式 <select><option value="strict">仅核对全名</option><option value="natural">允许有原文依据的简称（实验）</option></select>';
        candidates.before(label);
        modePicker = label.querySelector('select');
        modePicker.addEventListener('change', render);
      }
      render();
    } catch (error) { fail(error.message); }
  }
  candidates.addEventListener('change', update);
  back.addEventListener('click', () => dialog.close());
  recheck.addEventListener('click', async () => {
    if (!pendingInput || rechecking || !dialog.open) return;
    rechecking = true;
    recheck.disabled = true;
    status.classList.remove('is-error');
    status.textContent = '正在核对原操作号结果…';
    try {
      const receipt = await (recheckFn ? recheckFn(pendingInput) : api.workshop('readCardAdoption', pendingInput));
      if (!dialog.open) return;
      if (receipt?.state === 'completed') {
        if (!matchesAuthorStateReceipt(pendingInput, receipt, pendingExpectedState)) {
          status.classList.add('is-error');
          status.textContent = '查回的完成记录与本次原状态规则、协议或开场范围不符，请先核对作品库，切勿重复另建。';
          recheck.disabled = false;
          return;
        }
        pendingInput = null;
        pendingExpectedState = null;
        recheck.hidden = true;
        if (onRecovered) await onRecovered(receipt);
        dialog.close();
      } else if (receipt?.state === 'not-found') {
        status.classList.add('is-error');
        status.textContent = '暂未查到原操作记录，原请求仍可能到达；请稍后再核对，切勿重复另建。';
        recheck.disabled = false;
      } else if (receipt?.state === 'unknown') {
        status.classList.add('is-error');
        status.textContent = '原操作结果尚未确认，请稍后再核对，切勿重复另建。';
        recheck.disabled = false;
      } else if (receipt?.state === 'failed') {
        if (receipt.operationId !== pendingInput.operationId) {
          status.classList.add('is-error');
          status.textContent = '查回的失败记录操作编号不符，仍按未确认处理，切勿重复另建。';
          recheck.disabled = false;
          return;
        }
        pendingInput = null;
        pendingExpectedState = null;
        recheck.hidden = true;
        fail('本次另建未执行，原稿不变；可返回工坊重新预览后再决定。');
      } else {
        status.classList.add('is-error');
        status.textContent = '未取得有效核对状态，请稍后再核对，切勿重复另建。';
        recheck.disabled = false;
      }
    } catch (error) {
      if (!dialog.open) return;
      if (error?.code === 'OPERATION_CONFLICT') {
        pendingInput = null;
        pendingExpectedState = null;
        recheck.hidden = true;
        fail(adoptErrorMessage(error));
      } else {
        status.classList.add('is-error');
        status.textContent = error?.message || '暂时无法核对另建状态，请稍后重试。';
        recheck.disabled = false;
      }
    } finally { rechecking = false; }
  });
  dialog.addEventListener('cancel', event => { if (submitting || rechecking) event.preventDefault(); });
  dialog.addEventListener('close', () => { dialog.remove(); onClose(); }, { once: true });
  confirm.addEventListener('click', async () => {
    if (submitting || !check()) return;
    const choice = selected();
    if (!choice) return;
    if (choice.isAuthorState && !hasId(choice.operationId)) {
      fail(adoptErrorMessage({ code: 'OPERATION_ID' }));
      return;
    }
    submitting = back.disabled = confirm.disabled = true;
    if (modePicker) modePicker.disabled = true;
    for (const box of boxes()) box.disabled = true;
    status.textContent = '正在确认规则…';
    try {
      const { proposalId, groups } = choice;
      const approval = await api.requestApproval({ kind: 'agent-proposal', sessionId: source.workId, proposalId });
      if (!check()) return;
      const input = {
        source, expectedRevision, mode: 'create', targetRuntimeId: 'agent-tavern',
        ...(choice.isAuthorState && { operationId: choice.operationId }),
        atRules: { groups: [...groups], proposalId },
      };
      const expectedAuthorState = choice.isAuthorState ? {
        protocol: choice.protocol,
        openingIndices: [...choice.openingIndices],
        groupOpeningIndices: [...choice.groupOpeningIndices],
      } : null;
      if (choice.isAuthorState) {
        pendingInput = input;
        pendingExpectedState = expectedAuthorState;
      }
      status.textContent = '正在另建 AT 作品…';
      await adopt(input, { 'x-desktop02-approval': approval }, expectedAuthorState ? { expectedAuthorState } : undefined);
      pendingInput = null;
      pendingExpectedState = null;
      dialog.close();
    } catch (error) {
      if (choice.isAuthorState && isUnknownAdoptionError(error) && pendingInput) {
        fail(adoptErrorMessage(error, true));
        recheck.hidden = false;
        recheck.disabled = false;
      } else {
        pendingInput = null;
        pendingExpectedState = null;
        fail(adoptErrorMessage(error, Boolean(choice.isAuthorState)));
      }
    } finally { submitting = back.disabled = false; }
  });
  registerModalSurface(dialog, { variant: 'reader', canClose: () => !submitting && !rechecking });
  document.body.append(dialog);
  dialog.showModal();
  void preview();
  return { check, close: () => dialog.close(), get open() { return dialog.open; } };
}

export function reviewImportedCard({ api, esc, receipt, current, onClose, onCreated, history, card, storage }) {
  const { workId, runtimeId, title, status } = receipt;
  if (!workId || runtimeId !== 'sillytavern' || status !== 'committed') throw new Error('未确认 ST 原卡是否已入库，请先核对作品库。');
  const source = { kind: 'working-copy', runtimeId, workId };
  const targetCard = card ?? { runtimeId, workId };
  const adoptionHistory = history ?? createWorkshopAdoptionHistory(api, { storage });
  return openAtRuleReview({ api, esc, title, source, expectedRevision: 0, fromImport: true, current, onClose,
    check: input => adoptionHistory.check(targetCard, input.operationId),
    onRecovered: async (result) => { await onCreated(result); },
    async adopt(input, headers, opts) {
      try {
        const result = await adoptionHistory.create(targetCard, input, headers, opts);
        await onCreated(result);
        return result;
      } catch (error) {
        if (error?.adoptionId) {
          let checked = null;
          try { checked = await adoptionHistory.check(targetCard, error.adoptionId); } catch { /* stay unknown */ }
          if (checked?.state === 'completed') {
            await onCreated(checked);
            return checked;
          }
          if (checked?.state === 'failed' && checked.operationId === error.adoptionId) {
            throw Object.assign(new Error('本次另建未执行，原卡不变。'), {
              code: 'WORKSHOP_ADOPTION_FAILED', unknown: false, adoptionId: error.adoptionId,
            });
          }
        }
        throw error;
      }
    },
  });
}
