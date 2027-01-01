import { isDeepStrictEqual } from 'node:util';
import { applyEditingChanges } from '../runtime-adapters/native-editing/fields.mjs';
import { renderPlayDisplay } from '../compatibility/play-display-regex.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

const id = 'rph-status-v1';
const palettes = {
  jade: ['#154338', '#edf8f2', '#cef8e4', '#14362f'],
  ink: ['#203452', '#edf3ff', '#e1ebff', '#192b46'],
};
const fail = message => { throw hostError('WORKSHOP_STATUS_BAR', message); };
const pattern = /<status>([^<>|\r\n]+)\|([^<>|\r\n]+)\|([^<>|\r\n]+)\|([^<>|\r\n]+)<\/status>/gi;
const instruction = labels => `【状态栏】每轮正文后另起一行输出一次 <status>${labels.join('|')}</status>，用此刻的值替换四个标签，未知写“未知”，值内不用尖括号、竖线或换行。`;
function ruleFor(options) {
  fields(options, ['labels','tone']);
  const { labels, tone } = options;
  if (!Array.isArray(labels) || labels.length !== 4 || labels.some(s => typeof s !== 'string' || !/^[\p{L}\p{N} ·]{1,12}$/u.test(s) || s !== s.trim())
      || new Set(labels).size !== 4 || !Object.hasOwn(palettes, tone) || typeof tone !== 'string')
    fail('请给出四个不同的短标签（文字或数字，最多 12 字）及 jade 或 ink 配色');
  const [fg,bg,night,paper] = palettes[tone];
  const paint = `color:${fg};background:${bg};color:light-dark(${fg},${night});background:light-dark(${bg},${paper})`;
  const cells = labels.map((label, i) => `<div style="flex:1 1 7em;min-width:0;overflow-wrap:anywhere"><strong>${label}</strong><br>$${i+1}</div>`);
  return { id, scriptName:'随文状态栏', rphStatus:structuredClone(options), findRegex:pattern.toString(),
    replaceString:`<section class="rph-status-v1" style="${paint};display:flex;flex-wrap:wrap;gap:10px;padding:12px 16px;border-radius:12px;line-height:1.55">${cells.join('')}</section>`,
    placement:[2], markdownOnly:true, promptOnly:false, disabled:false, runOnEdit:true, substituteRegex:0, trimStrings:[] };
}
function parts(runtime, card) {
  if (runtime === 'agent-tavern') return { rules:card.displayRules ?? [], prompt:card.premise ?? '', field:'scenario' };
  const data = card.data ?? card;
  return { rules:data.extensions?.regex_scripts ?? [], prompt:data.description ?? '', field:'description' };
}

// Only the managed rule has a known input protocol and a provable, resource-free template.
export function statusBarIssues(runtime, card) {
  const { rules, prompt } = parts(runtime, card);
  if (!Array.isArray(rules)) return [];
  const managed = rules.filter(row => row?.id === id || row?.rphStatus);
  if (!managed.length) return [];
  try {
    if (managed.length !== 1) fail('只应存在一条随文状态栏规则');
    const rule = managed[0];
    if (!rule.rphStatus || !isDeepStrictEqual(rule, ruleFor(rule.rphStatus))) fail('状态栏匹配式、样式或显示范围已被改写，请用状态栏工具重新生成');
    if (prompt.split(instruction(rule.rphStatus.labels)).length !== 2) fail('请核对唯一的状态栏输出说明和字段顺序');
    const values = ['北岸','傍晚','尚可','生疏'];
    for (const authorOutput of [false,true]) {
      const view = renderPlayDisplay({ rules, authorOutput, text:`正文\n<status>${values.join('|')}</status>` });
      if (view.html.split('class="rph-status-v1"').length !== 2 || !view.text.includes('正文') ||
          ![...rule.rphStatus.labels,...values].every(value => view.text.includes(value)) || view.diagnostics.some(d => d.id === id))
        fail('完整规则链未呈现唯一状态栏及四项值，请核对是否已有其他规则消费同一标记');
    }
    return [];
  } catch (error) { return [{ kind:'status-bar', field:'regex', message:error.message }]; }
}

export function buildStatusBar(runtime, card, options) {
  if (!['sillytavern','agent-tavern'].includes(runtime) || runtime === 'agent-tavern' && card.stCompatibility)
    fail('仅适用于 ST 或原生 AT 卡；带独立兼容映射的作品请在源卡修改');
  const rule = ruleFor(options), { rules, prompt, field } = parts(runtime,card);
  if (!Array.isArray(rules) || typeof prompt !== 'string') fail('请先核对原卡正则集合与说明字段');
  const index = rules.findIndex(row => row?.id === id), updated = rules.slice();
  let next = instruction(options.labels);
  if (index < 0) {
    updated.push(rule);
    next = [prompt, next].filter(Boolean).join('\n');
  } else {
    const original = rules[index];
    if (!original.rphStatus) fail('原卡已有同名规则，不能自动替换');
    const line = instruction(original.rphStatus.labels);
    if (!prompt.includes(line)) fail('原状态说明已被手动修改，请先核对原文');
    next = prompt.replace(line, next);
    updated[index] = rule;
  }
  const changes = [];
  if (next !== prompt) changes.push({ id:field, value:next });
  if (!isDeepStrictEqual(updated,rules)) changes.push({ id:'regex', value:updated });
  const { native } = applyEditingChanges({ kind:'card', runtimeId:runtime }, card, changes);
  const [issue] = statusBarIssues(runtime,native);
  if (issue) fail(issue.message);
  return { card:native, changes };
}
