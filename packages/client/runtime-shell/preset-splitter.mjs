import { stPromptOrder } from '../../compatibility/st-preset-options.mjs';
import { expandHostMacros } from '../../compatibility/st-compat/display-host-macros.mjs';

// ST 的存储对象保持原样；只有裸列表需要构造编排。
export function stPresetObject(source) {
  const raw = source?.rawPreset ?? source?.preset ?? source;
  if (!Array.isArray(raw)) return raw;
  if (!raw.length || raw.some(row => !row || typeof row.content !== 'string')) throw new Error('预设列表需要正文模块。');
  const prompts = raw.map((row, i) => ({ ...row, identifier: row.identifier ?? 'module-' + i }));
  if (new Set(prompts.map(row => row.identifier)).size !== prompts.length) throw new Error('预设模块标识重复。');
  if (!prompts.some(row => row.identifier === 'chatHistory')) prompts.push({ identifier: 'chatHistory', marker: true });
  return { prompts, prompt_order: [{ character_id: 100001, order: prompts.map(({ identifier, enabled }) =>
    ({ identifier, enabled: enabled !== false })) }] };
}

const overlap = /状态栏|状态面板|更新变量|变量更新|记账|大总结|阶段总结|剧情总结|摘要归档|思维链|思考链|<\/?(?:cot|think|thinking)\b|\bcot\b|chain.of.thought|status.?bar|summary|json.?patch|stateDelta/iu;
const takeover = /全知|托管|上帝视角|(?:扮演|控制|操控|接管|代演|模拟|负责)[^。！？\n]{0,40}(?:npc|角色|人物|玩家)|(?:play|portray|control|simulate|write for)\b[^.!?\n]*(?:npc|characters?|user)|(?:全部|所有|全体)\s*(?:npc|角色|人物)/iu;
const expression = /文风|笔触|写作风格|人称|反八股|去八股|节奏|破限|writing style|point of view|pacing|jailbreak/iu;

export function splitPreset(source, runtimeId) {
  const preset = stPresetObject(source);
  if (runtimeId === 'sillytavern') return { preset };
  if (!['agent-tavern', 'cooperative-rp-runtime'].includes(runtimeId) || !Array.isArray(preset?.prompts))
    throw new Error('请选择多模块预设 JSON。');
  const lw = runtimeId === 'cooperative-rp-runtime';
  const definitions = new Map(preset.prompts.map(row => [row.identifier, row]));
  const order = stPromptOrder(preset);
  if (preset.prompt_order?.length && !Array.isArray(order)) throw new Error('无法读取提示词顺序。');
  const rows = order ? order.filter(ref => ref.enabled !== false).map(ref => definitions.get(ref.identifier)) : preset.prompts;
  const blocks = [], skipped = [], omitted = [];
  for (const row of rows) {
    if (!row || row.marker || (!order && row.enabled === false)) continue;
    const name = String(row.name || row.identifier || '未命名模块');
    const source = typeof row.content === 'string' ? row.content : '';
    // Guides can be shared across saves. Preserve the two roles, never a save's names.
    const guide = lw ? source : expandHostMacros(source, { user: '玩家', char: '角色' });
    let macros = 0, scripts = 0;
    const content = guide.replace(/\{\{[^{}]*\}\}|<%[\s\S]*?%>/gu, token => {
      if (token.startsWith('<%')) scripts++;
      else macros++;
      return '';
    }).trim();
    const text = name + '\n' + content;
    const folded = overlap.test(text);
    if (!content || (lw && (folded || takeover.test(text) || !expression.test(name)))) {
      skipped.push(name);
      continue;
    }
    if (macros || scripts) omitted.push({ name, macros, scripts });
    blocks.push({ name, content, folded });
  }
  return { blocks, skipped, omitted };
}
