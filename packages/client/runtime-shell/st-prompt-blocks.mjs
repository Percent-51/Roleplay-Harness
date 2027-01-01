import { stPresetObject } from './preset-splitter.mjs';
import { stPromptDefinitions, stPromptOrder } from '../../compatibility/st-preset-options.mjs';

const names = new Map(Object.entries({ main: '主指令', worldInfoBefore: '角色前世界书', charDescription: '角色描述',
  charPersonality: '性格', scenario: '场景', personaDescription: '玩家人设', worldInfoAfter: '角色后世界书',
  dialogueExamples: '对话示例', chatHistory: '聊天历史', jailbreak: '后置指令' }));
const marker = id => names.has(id) && !['main', 'jailbreak'].includes(id);
const roles = { system: '系统', user: '玩家', assistant: '助手' };
const blockName = block => block.name || names.get(block.identifier) || block.identifier;
const positionLabel = block => block?.injection_position === 1 ? ` · 深度 ${Number(block.injection_depth ?? 4)}` : '';

// Work directly on a private copy of the original two collections. An order row
// owns enabled; its shared definition owns the content and injection parameters.
export function promptDraft(preset) {
  const { prompts, prompt_order } = structuredClone({ prompts: preset.prompts, prompt_order: preset.prompt_order });
  return { prompts, prompt_order, dirty: false };
}

function begin(draft, preset) {
  draft.prompts ??= [];
  const order = [];
  for (const [identifier, name] of names) {
    if (!draft.prompts.some(row => row.identifier === identifier)) {
      const content = identifier === 'jailbreak' ? preset.post_history_instructions : preset.main_prompt;
      draft.prompts.push({ identifier, name, role: 'system', ...(marker(identifier) ? { marker: true } : { content: content ?? '' }) });
    }
    order.push({ identifier, enabled: true });
  }
  draft.prompt_order = [{ character_id: 100001, order }];
  draft.dirty = true;
}

export function savedBlocks(draft) {
  if (!draft?.dirty) return {};
  return structuredClone({ prompts: draft.prompts, prompt_order: draft.prompt_order });
}

function list(draft, esc) {
  const order = stPromptOrder(draft);
  if (!Array.isArray(order) || !draft.prompts?.length) {
    if (draft.prompt_order?.length) return '<p>未识别此顺序格式。保存采样参数会保留原编排。</p>';
    return '<p>当前沿用原卡顺序。</p><button type="button" data-action="st-block-start">开始编排</button>';
  }
  const definitions = stPromptDefinitions(draft.prompts);
  const used = new Set(order.map(row => row.identifier));
  const spare = [...definitions.values()].filter(row => !used.has(row.identifier));
  const rows = order.map(({ identifier: id, enabled }, index) => {
    const block = definitions.get(id);
    const name = esc(block ? blockName(block) : names.get(id) || id);
    const dynamic = marker(id) || block?.marker;
    const position = positionLabel(block);
    return `<div data-index="${index}" data-block-id="${esc(id)}">
      <div class="st-block-line"><button type="button" role="switch" aria-label="启用 ${name}" aria-checked="${enabled === true}" data-action="st-block-toggle" ${!block ? 'disabled' : ''}>${enabled === true ? '开' : '关'}</button>
      <strong>${name}<small>${!block ? '缺少定义' : dynamic ? '动态占位' : roles[block.role] ?? '系统'}${position}</small></strong>
      <button type="button" data-action="st-block-up" aria-label="上移 ${name}" ${!index ? 'disabled' : ''}>↑</button>
      <button type="button" data-action="st-block-down" aria-label="下移 ${name}" ${index === order.length - 1 ? 'disabled' : ''}>↓</button></div>
      ${!block || dynamic ? '' : `<details><summary>编辑内容</summary>
        <label>名称<input data-field="name" value="${name}"></label>
        <label>消息角色<select data-field="role">${Object.entries(roles).map(([key, label]) => `<option value="${key}" ${block.role === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>提示词<textarea data-field="content" rows="5">${esc(block.content ?? '')}</textarea></label>
        ${['main', 'jailbreak'].includes(id) ? `<label><input type="checkbox" data-field="forbid_overrides" ${block.forbid_overrides ? 'checked' : ''}> 始终使用这段指令，不让原卡覆盖</label>` : ''}</details>`}
    </div>`;
  }).join('');
  return `${rows}<div class="st-block-line"><button type="button" data-action="st-block-new">添加提示块</button>
    ${spare.length ? `<select aria-label="未编排的提示块" data-spare>${spare.map(row => `<option value="${esc(row.identifier)}">${esc(row.name || row.identifier)}</option>`).join('')}</select><button type="button" data-action="st-block-include">加入</button>` : ''}</div>`;
}

export function promptEditor(draft, esc) {
  return `<section data-st-blocks><style>
    [data-st-blocks]{min-width:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
    [data-st-blocks] [data-index]{border-bottom:1px solid var(--border-subtle,#8884);padding:9px 0}
    [data-st-blocks] .st-block-line{display:flex;align-items:center;gap:6px;min-width:0}
    [data-st-blocks] strong,[data-st-blocks] select{flex:1;min-width:0}
    [data-st-blocks] small{display:block;font-weight:400;color:var(--text-secondary);font-size:12px}
    [data-st-blocks] :is(button,input:not([type=checkbox]),textarea,select){box-sizing:border-box;max-width:100%;border:1px solid var(--border-strong,#9997);border-radius:9px;background:var(--bg-elevated,Canvas);padding:6px 9px;font:inherit;color:inherit;min-height:38px}
    [data-st-blocks] :is(input:not([type=checkbox]),textarea){display:block;width:100%;user-select:text}
    [data-st-blocks] label{display:block;margin:8px 0}[data-st-blocks] button{min-width:38px;cursor:pointer}
    [data-st-blocks] summary{cursor:pointer;color:var(--accent);padding:5px 0}[data-st-blocks] button:disabled{opacity:.4}
    [data-st-blocks] button[aria-checked=true]{background:var(--accent);color:var(--accent-fg,white)}
    [data-st-blocks] [data-action=st-block-new]{margin:10px 0}
  </style><strong>提示词编排</strong><p>按下方顺序发送。编辑后保存预设，下一轮生效。</p><div data-list>${list(draft, esc)}</div></section>`;
}

export function editBlock(button, draft, preset, esc) {
  const root = button.closest('[data-st-blocks]');
  const index = Number(button.closest('[data-index]')?.dataset.index);
  const order = stPromptOrder(draft);
  const action = button.dataset.action;
  let focus;
  if (action === 'st-block-start') begin(draft, preset);
  else if (action === 'st-block-new' || action === 'st-block-include') {
    const create = action === 'st-block-new';
    const identifier = create ? crypto.randomUUID() : root.querySelector('[data-spare]').value;
    if (create) draft.prompts.push({ identifier, name: '新提示块', role: 'system', content: '' });
    focus = order.length;
    order.push({ identifier, enabled: true });
  } else if (action === 'st-block-toggle') {
    order[index].enabled = !order[index].enabled;
    button.setAttribute('aria-checked', String(order[index].enabled));
    button.textContent = order[index].enabled ? '开' : '关';
    draft.dirty = true;
    return;
  } else {
    focus = index + (action === 'st-block-up' ? -1 : 1);
    [order[index], order[focus]] = [order[focus], order[index]];
  }
  draft.dirty = true;
  root.querySelector('[data-list]').innerHTML = list(draft, esc);
  const row = root.querySelector(`[data-index="${focus}"]`);
  if (row && action === 'st-block-new') {
    row.querySelector('details').open = true;
    row.querySelector('input').select();
  }
  row?.scrollIntoView({ block: 'nearest' });
}

export function updateBlock(input, draft) {
  const row = input.closest('[data-block-id]');
  if (!row || !input.dataset.field) return;
  const block = stPromptDefinitions(draft.prompts).get(row.dataset.blockId);
  const field = input.dataset.field, prop = input.type === 'checkbox' ? 'checked' : 'value';
  block[field] = input[prop];
  // Preserve focus, caret and per-reference switches while editing a shared block.
  for (const ref of row.closest('[data-st-blocks]').querySelectorAll('[data-block-id]')) {
    if (ref.dataset.blockId !== block.identifier) continue;
    if (ref !== row) ref.querySelector(`[data-field="${field}"]`)[prop] = block[field];
    if (field === 'name') {
      const name = blockName(block);
      ref.querySelector('strong').firstChild.textContent = name;
      ref.querySelector('[data-action="st-block-toggle"]').setAttribute('aria-label', '启用 ' + name);
      ref.querySelector('[data-action="st-block-up"]').setAttribute('aria-label', '上移 ' + name);
      ref.querySelector('[data-action="st-block-down"]').setAttribute('aria-label', '下移 ' + name);
    }
    if (field === 'role') ref.querySelector('strong small').textContent = roles[block.role] + positionLabel(block);
  }
  draft.dirty = true;
}

export async function importStPreset(file, service, expectedRevision) {
  const raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  const preset = stPresetObject(raw);
  const modules = raw?.rawPreset ?? raw?.preset ?? raw;
  // A list of writing modules has no card layout of its own. Only the import
  // boundary can tell it apart from a saved, deliberately sparse ST order.
  if (Array.isArray(modules) && modules.every(row => !row.marker && !names.has(row.identifier))) {
    const draft = { prompts: preset.prompts };
    begin(draft, preset);
    const group = draft.prompt_order[0];
    const prefix = stPromptOrder(preset).filter(row => row.identifier !== 'chatHistory');
    group.order = prefix.concat(group.order);
    preset.prompt_order = draft.prompt_order;
  }
  if (!preset || typeof preset !== 'object' || Array.isArray(preset) ||
      !['prompts', 'temperature', 'temp_openai', 'openai_max_context', 'openai_max_tokens', 'main_prompt'].some(key => Object.hasOwn(preset, key)))
    throw new Error('请选择 ST 对话补全预设 JSON。');
  const order = stPromptOrder(preset);
  const valid = rows => Array.isArray(rows) && rows.every(row => typeof row?.identifier === 'string' && row.identifier.length);
  if ((preset.prompts !== undefined && !valid(preset.prompts)) || (preset.prompt_order !== undefined &&
      (!Array.isArray(preset.prompt_order) || (preset.prompt_order.length && !valid(order))))) throw new Error('提示词定义或编排格式不完整。');
  const name = file.name.replace(/\.json$/i, '').trim() || '导入预设';
  const result = await service.importPreset({ id: crypto.randomUUID(), name, preset, expectedRevision });
  if (!result?.entry) throw new Error('未收到导入回执。');
  return name;
}
