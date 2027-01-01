import { narrativeSentences } from './beat-checklist.mjs';

// 参考 flizzywine / dsh-tavern contributors 的 narrative-damper.js 与
// dsh-tavern-narrative-damper（AGPL-3.0）：按轮提供独立提示。
// 本地复读检测自写，不采用其远端裁判、状态钳制或行为管制。
const REPETITION_HINT = '近几轮出现了重复句式或收尾，本轮换用贴合现场的具体表达，略去已写过的句子，自然续写。';
const textKey = text => text.replace(/[\p{P}\p{Z}\s]/gu, '').toLocaleLowerCase();

function narrativeText(text) {
  return text
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/gu, '\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/gu, '\n')
    .replace(/<<<([A-Z][\w]*)>>>[\s\S]*?<<<END_\1>>>/gu, '\n')
    .replace(/\[([A-Z][\w:-]*)\][\s\S]*?\[\/\1\]/gu, '\n')
    .replace(/<(script|style|status|变量|Update(?:Variable)?|JSONPatch|ui_template_updates)(?=[\s>])[^>]*>[\s\S]*?<\/\1\s*>/giu, '\n')
    // 普通HTML只剥格式标签，保留其中真正呈现的叙事正文。
    .replace(/<[^>]*>/gu, '');
}

function repetitionKeys(text) {
  const sentences = narrativeSentences(narrativeText(text)), keys = new Set();
  for (const sentence of sentences) {
    const key = textKey(sentence);
    if (Array.from(key).length >= 12) keys.add('sentence:' + key);
    // 分句捕捉长口癖，不从任意滑动字串中推定语义重复。
    for (const clause of sentence.split(/[，,；;：:]/u)) {
      const phrase = textKey(clause);
      if (Array.from(phrase).length >= 10) keys.add('phrase:' + phrase);
    }
    if (/不是[^。！？!?\n]+(?:而是|而在于)[^。！？!?\n]+/u.test(sentence)) keys.add('contrast-form');
  }
  const ending = textKey(sentences.at(-1) ?? '');
  if (Array.from(ending).length >= 8) keys.add('ending:' + ending);
  return keys;
}

/**
 * 最近三条连续助手回复须命中同一重复特征，且包括最新一条。
 * 长句至少12个码点、独立分句至少10个码点、相同收尾至少8个码点；
 * “不是…而是…”句型可跨不同内容匹配。短应答及一两次复现不触发。
 * 仅检查 turn.text 的本地副本，未触发返回空字符串，不改历史或前缀。
 */
export function narrativeRepetitionHint(turns, level = 'mild') {
  if (level === 'off') return '';
  const required = level === 'strong' ? 2 : 3;
  const recent = turns.slice(-required);
  if (recent.length < required) return '';
  const keys = recent.map(turn => repetitionKeys(turn.text));
  return [...keys[0]].some(key => keys.slice(1).every(row => row.has(key))) ? REPETITION_HINT : '';
}
