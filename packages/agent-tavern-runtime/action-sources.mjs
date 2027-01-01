import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';
import { panelSourceGuard, parseDisplayAttributes, sanitizeDisplayHtml, staticDisplayControlDeclarations } from '../compatibility/play-display-regex.mjs';
import { renderAuthorStateTemplate } from '../compatibility/st-compat/author-state-map.mjs';
import { originalCardTemplates } from './original-card-ui.mjs';
import { failure, object } from './protocol.mjs';
import { hasIndependentBase } from './panel-adjustments.mjs';

// This menu is a presentation fallback, never a replacement for the saved action catalogue.
export const openingShortcuts = [
  { label: '环顾四周', input: '我先看看周围。' },
  { label: '听听动静', input: '我静下来，听听附近的动静。' },
  { label: '找找能用的东西', input: '我找找手边有什么能用的东西。' },
  { label: '稍等片刻', input: '我等一会儿，看看接下来会发生什么。' },
];

// Read the same sanitized controls as the static frame. A hidden example, a disabled
// container or a label without an actual draft must not displace the platform menu.
export function hasOpeningDraft(html) {
  if (!html || !/<button\b/i.test(html)) return false;
  const { html: safe } = sanitizeDisplayHtml(html);
  if (!safe.includes('data-display-action="fill-draft"')) return false;
  const guarded = panelSourceGuard(safe), blocked = [];
  let start;
  for (const span of authorAssetSpans(safe)) {
    const tag = safe.slice(span.start, span.end);
    const token = /^<(\/?)([\w:-]+)/.exec(tag);
    if (!token) continue;
    const [, close, name] = token;
    if (close) {
      if (blocked.at(-1) === name) blocked.pop();
      if (name === 'button' && start !== undefined) {
        const [control] = staticDisplayControlDeclarations(safe.slice(start, span.end)).controls;
        if (control?.enabled && control.action === 'fill-draft' && control.label && control.text?.trim()) return true;
        start = undefined;
      }
    } else if (!['br', 'hr', 'img', 'input', 'col', 'wbr', 'meta', 'source', 'textarea', 'title'].includes(name)) {
      const attrs = new Map(parseDisplayAttributes(tag.slice(token[0].length, -1)) ?? []);
      if (blocked.length || attrs.has('disabled') || attrs.has('readonly') || attrs.get('aria-disabled') === 'true') blocked.push(name);
      // Test inside the element, not inside the protected markup of its opening tag.
      if (name === 'button' && !blocked.length && !guarded(span.end, span.end + 1)) start = span.start;
    }
  }
  return false;
}

// Same explicit choice marker and draft semantics as installOriginalIndirectControls.
// Never execute card scripts or infer actions from variable names or generic buttons.
export function hasActionPanel(templates, state, granted) {
  return granted === true && templates.some(template => {
    if (template.placement !== 'bottom' || !template.html?.includes('data-choice')) return false;
    let rendered;
    try {
      rendered = renderAuthorStateTemplate(template.html, state, { displayBindings: { collection() {}, leaf() {} } });
    } catch (error) {
      if (error.code === 'ST_AUTHOR_STATE_BINDING') return false;
      throw error;
    }
    return !choiceButtons(rendered).next().done;
  });
}

function* choiceButtons(rendered) {
  const markup = rendered.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const [, source, body] of markup.matchAll(/<button\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/button\s*>/gi)) {
    const attrs = new Map(parseDisplayAttributes(source) ?? []);
    if (attrs.has('hidden') || attrs.has('disabled') || attrs.get('aria-disabled') === 'true' ||
      attrs.get('class')?.split(/\s+/).includes('disabled') || attrs.has('data-slash') || attrs.has('onclick')) continue;
    if (!attrs.has('data-choice') && !attrs.get('data-choice-command')?.trim()) continue;
    if (body.replace(/<[^>]*>/g, '').trim()) yield attrs;
  }
}

// Resolve the actual loop binding, never a field-name convention. No script execution.
export function actionCollections(pack, state) {
  const paths = new Set();
  if (pack.settlementSchema || pack.authorState?.protocol || pack.authorSettlement?.stateProtocol) return paths;
  for (const template of originalCardTemplates(pack)) {
    if (template.placement !== 'bottom' || !template.html?.includes('data-choice-command')) continue;
    const arrays = new Set();
    let markup;
    try {
      markup = renderAuthorStateTemplate(template.html, state, { preserveBindings: true, displayBindings: {
        collection(path, items) { if (Array.isArray(items)) arrays.add(path); }, leaf() {},
      } });
    } catch (error) {
      if (error.code === 'ST_AUTHOR_STATE_BINDING') continue;
      throw error;
    }
    for (const attrs of choiceButtons(markup)) {
      const path = /^\{\{([^{}]+)\}\}$/.exec(attrs.get('data-choice-command'))?.[1];
      if (!path) continue;
      for (const root of arrays) {
        if (path.startsWith(root + '.') && /^\d+(?:\.|$)/.test(path.slice(root.length + 1))) paths.add(root);
      }
    }
  }
  return paths;
}

// 只认宿主已写入本档、且位于本次续场之前的 /send。提交不等于掷骰或兑现。
export function hasPanelSubmission(session, turn) {
  if (!turn.triggerOnly || !session.commandMessages?.length) return false;
  const saved = turn.id && session.turns.at(-1)?.id === turn.id;
  const index = session.turns.length - (saved ? 1 : 0);
  const prior = session.turns[index - 1]?.revision ?? 0;
  const limit = saved ? turn.revision : session.revision + 1;
  return session.commandMessages.some(row => row.afterTurns === index && row.command === 'send' && row.role === 'user' &&
    Number.isSafeInteger(row.revision) && row.revision > prior && row.revision < limit);
}

export const ACTION_COST_RULE = '按原卡明示的成本与玩家实际选择区分姿态和招式。戒备、喊话或移动本身不等于选了耗费主动作的防御招式，不额外扣行动或赋予招式效果；原卡明确规定的消耗照算。';
export const CHECK_NARRATION_RULE = '判定只写现场可感知的变化；结果未知就停在动作落定前，不在叙事里解释后台是否掷骰、公布数值或推演命中。作者要求的明示判定与面板照常保留。';
export const PENDING_ACTION_RULE = '上楼按钮只列出可选动作。文字尝试不等于已检定，不代掷、不自动清空待决。待决只约束依赖该结果的行动；除非作者明确禁止，按玩家本轮原意接住改招、撤退或无关互动，不强拉回旧动作。';
export const PANEL_SUBMISSION_RULE = '本轮续场前已有面板消息提交，只证明已发送，不证明掷骰或成功。';

export function suggestionPolicy(pack, options) {
  if (options?.actionSuggestions === false) return 'disabled';
  if (options?.authorActionsAvailable?.()) return 'author-panel';
  return 'platform';
}

// 仅分析与渲染器相同的平坦、显式命名循环。叶子只作提示，不从示例数据推断必填项。
const bindings = new WeakMap();
export function panelRowBindings(pack, memberFields, state) {
  const templates = pack.ui?.author_templates;
  if (!templates) return [];
  if (!bindings.has(templates)) {
    const rows = [];
    for (const template of templates) {
      if (template.placement !== 'bottom') continue;
      const html = template.html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
      const loop = /\{\{\s*(#each\s+[^{}]+|\/each|else)\s*\}\}/g;
      let depth = 0, current;
      for (const token of html.matchAll(loop)) {
        const tag = token[1].trim();
        if (tag.startsWith('#each')) {
          const match = /^#each\s+([\p{L}\p{N}_$-]+)\.([\p{L}\p{N}_$-]+)\s+as\s+([\p{L}\p{N}_$]+)$/u.exec(tag);
          current = depth++ === 0 && match && { match, start: token.index + token[0].length };
        } else if (tag === 'else') {
          if (current) current.end = token.index;
        } else if (--depth === 0 && current) {
          const [, root, member, alias] = current.match;
          const body = html.slice(current.start, current.end ?? token.index);
          const fields = new Set();
          for (const [, name, key] of body.matchAll(/\{\{\s*([\p{L}\p{N}_$]+)\.([\p{L}\p{N}_$-]+)\s*\}\}/gu)) {
            if (name === alias) fields.add(key);
          }
          if (fields.size) {
            const row = { path: [root, member], fields: [...fields] };
            for (const attrs of choiceButtons(body)) {
              const binding = name => [...fields].find(key => attrs.get('data-choice-' + name) === `{{${alias}.${key}}}`);
              const extra = binding('modifier'), reason = binding('modifier-reason');
              if (extra && reason && binding('command') && hasIndependentBase(template)) row.additive = { extra, reason };
            }
            rows.push(row);
          }
          current = undefined;
        }
      }
    }
    bindings.set(templates, rows);
  }
  return bindings.get(templates).filter(({ path: [root, member] }) => memberFields.has(root) && Array.isArray(state[root]?.[member]));
}

export function assertPanelRows(rows, before, delta) {
  const problems = [];
  for (const { path: [root, member], fields } of rows ?? []) {
    const items = delta?.[root]?.set?.[member];
    if (!Array.isArray(items) || !before[root][member].every(object)) continue;
    const index = items.findIndex(item => !object(item));
    if (index !== -1) problems.push({ path: ['stateDelta', root, member], index, fields, count: items.length });
  }
  if (problems.length) throw failure('STATE_DELTA_INVALID', '作者面板逐项读取对象字段，不能把行写为标量',
    { reason: 'panel-object-rows', problems });
}
