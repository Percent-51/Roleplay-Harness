import { failure, object, requireText } from './protocol.mjs';
import { dynamicPromptText } from './prompt-material.mjs';
import { projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';
import { bm25Rank } from './hybrid-retrieval.mjs';

// Reference: flizzywine / dsh-tavern contributors, style-reference-request.js
// and dsh-tavern-style-recall (AGPL-3.0). A fixed supplied anchor avoids per-turn selection.
export function validateStyleRecall(config) {
  if (!object(config) || typeof config.enabled !== 'boolean')
    throw failure('PACK_INVALID', 'styleRecall需要enabled布尔开关');
  if (!config.enabled) return;
  if (config.mode === 'dynamic-scene') {
    if (!Array.isArray(config.snippets) || !config.snippets.length) throw failure('PACK_INVALID', '动态样文需要snippets样文库');
    for (const row of config.snippets) {
      if (!object(row) || !Array.isArray(row.tags) || row.tags.some(tag => typeof tag !== 'string' || !tag.trim()))
        throw failure('PACK_INVALID', '动态样文条目需要tags文本数组');
      requireText(row.text, '动态场景样文');
      if (dynamicPromptText(row.text)) throw failure('PACK_INVALID', '动态样文库不能含运行态宏或EJS');
    }
    return;
  }
  if (config.source === 'opening' && config.reference === undefined) return;
  if (config.source !== undefined) throw failure('PACK_INVALID', 'styleRecall使用reference样文或source=opening，不能同时指定');
  requireText(config.reference, '文风样文');
  if (dynamicPromptText(config.reference)) throw failure('PACK_INVALID', '文风样文需要固定文本，不能含运行态宏或EJS');
}

export function styleRecallPrefix(pack, session, macros) {
  if (!pack.styleRecall?.enabled) return '';
  if (pack.styleRecall.mode === 'dynamic-scene') return '';
  const reference = pack.styleRecall.source === 'opening' ? session.opening : pack.styleRecall.reference;
  if (dynamicPromptText(reference)) throw failure('PACK_INVALID', '文风锚点需要固定文本，所选开场不能含运行态宏或EJS');
  const prose = reference.replace(/<(script|style|UpdateVariable|ui_template_updates)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '')
    .replace(/<[^>]+>/gu, '').trim();
  if (!prose) return '';
  return '文风样文只参照用词、句子节奏和描写方式，不引入其中人物与事件：\n' + projectHostMacroValues(prose, macros);
}

export function styleRecallDynamic(pack, session, input, macros, override) {
  const config = override ?? pack.styleRecall;
  if (!config?.enabled || config.mode !== 'dynamic-scene') return { messages: [] };
  validateStyleRecall(config);
  const query = [input, session.turns.at(-1)?.text ?? '', session.progress ? pack.chapters[session.progress.chapter]?.title ?? '' : ''].join('\n');
  const documents = config.snippets.map((row, index) => ({ id: String(index), text: [...row.tags, row.text].join('\n') }));
  const ranked = bm25Rank(query, documents), scores = new Map(ranked.map(row => [row.id, row.score]));
  const candidates = config.snippets.map((row, index) => ({ row, index, score: (scores.get(String(index)) ?? 0) +
    row.tags.filter(tag => query.toLocaleLowerCase().includes(tag.toLocaleLowerCase())).length * 10 }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  if (!candidates.length) return { messages: [], trace: { mode: 'dynamic-scene', selectedId: null } };
  const selected = candidates[0], prose = selected.row.text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '').replace(/<[^>]+>/gu, '').trim();
  const reference = [...projectHostMacroValues(prose, macros)].slice(0, 350).join('');
  return { messages: reference ? [{ role: 'system', content: JSON.stringify({ styleRecall: { mode: 'dynamic-scene', reference },
    instruction: '样文只参照用词、句子节奏与描写方式，不引入其中人物与事件。' }) }] : [],
    trace: { mode: 'dynamic-scene', selectedId: selected.row.id ?? String(selected.index), chars: [...reference].length } };
}
