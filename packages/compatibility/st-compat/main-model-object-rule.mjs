import { cardTemplateSources } from '../clean-room-card-mapper.mjs';
import { readLegacyTemplateExtension } from '../legacy-template-namespace.mjs';
import { uniqueMembers } from './session-update-object-paths.mjs';

const open = '<ui_template_updates>', close = '</ui_template_updates>';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const directive = line => line?.replace(/\*\*|[ \t]/g, '').replace(/^\d+[.、]/u, '');

// This format declares a single example on a line between two delimiters. Its
// paths can corroborate the binding, but neither its values nor its example-only
// placeholders define any writable fields.
function example(lines, at, initial, book) {
  if (lines[at] !== open || lines[at + 2] !== close) return;
  let sample;
  try { sample = JSON.parse(lines[at + 1]); }
  catch (error) { if (error instanceof SyntaxError) return; throw error; }
  if (!object(sample) || !uniqueMembers(lines[at + 1], sample) || Object.hasOwn(sample, 'updates') ||
      Object.hasOwn(sample, 'id') && Object.hasOwn(sample, 'variables')) return;
  const pairs = [];
  for (const [root, values] of Object.entries(sample)) {
    if (book && values === null && /^\w+_placeholder$/.test(root) && !Object.hasOwn(initial, root) &&
        directive(lines[at + 3])?.includes('把' + root + '这种占位键删掉')) continue;
    if (root.includes('.') || !Object.hasOwn(initial, root) || !object(values) || !object(initial[root])) return;
    for (const [key, value] of Object.entries(values)) {
      if (key.includes('.') || !Object.hasOwn(initial[root], key) || value === null || typeof value === 'object' ||
          typeof initial[root][key] !== typeof value) return;
      pairs.push([root, key]);
    }
  }
  return pairs;
}

function instructions(source, book, initial) {
  if (typeof source !== 'string' || /<%|\{\{|\x60\x60\x60|~~~|<!--|<\/?(?:pre|code|example|script)\b/iu.test(source)) return;
  const lines = source.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const tags = source.match(/<\/?ui_template_updates\b[^>]*>/gi);
  if (tags?.join('') !== (book ? open : '') + open + close) return;
  const at = lines.indexOf(open);
  if (at < 2) return;
  const lead = directive(lines[at - 1]);
  if (book) {
    if (!/^(?:最高命令铁则[：:])?每次回复的正文结束后[，,]输出一个<ui_template_updates>隐藏更新块（先正文[，,]后更新块）。/u.test(directive(lines[0])) ||
        !/^【格式[：:][^【】（）]*JSON协议（强制优先[，,]不得折中或混用）】$/u.test(directive(lines[at - 2])) ||
        !/^更新块里只能放一个合法的JSON值[，,]它就是变量对象本身。不要(?:Markdown)?代码围栏、不要说明文字、不要reason字段、不要id\/variables包装对象。$/u.test(lead)) return;
  } else if (at !== 2 || !/^【输出格式（[^【】（）]*JSON协议[，,]强制优先）】$/u.test(directive(lines[0])) ||
      !/^在正文结束后追加一个隐藏块[，,]块内只能是一个合法JSON值（就是变量对象本身）[：:]$/u.test(lead) ||
      directive(lines[at + 3]) !== '不要代码围栏、不要说明文字、不要reason、不要id/variables包装。') return;

  // The operative clauses must belong to one ordered rule list, not to
  // unrelated field descriptions, code samples or an alternate protocol.
  const rules = lines.slice(at + 3).map(directive);
  const start = rules.findIndex(line => line.startsWith('必须是合法JSON：'));
  if (start < 1 || !/^【(?:四条铁律|更新铁律(?:（[^【】]*）)?)】$/u.test(rules[start - 1]) ||
      !/^只(?:写|输出)本轮确实(?:发生)?变化的字段。省略=保持原值。/u.test(rules[start + 1]) ||
      !/^严格沿用(?:下面给出的)?嵌套层级[，：:].*严禁(?:写成|把嵌套字段展平成)"[^".]+\.[^"]+"这种点分路径键/u.test(rules[start + 2])) return;
  const arrays = rules[start + 3];
  if (book ? !/^对象按字段合并（只写要改的键即可）；数组必须整段写成完整的新数组，不是追加，也不能用下标。$/u.test(arrays)
    : arrays !== '数组一律整段写成完整新数组，不是追加、不是下标。无变化输出空对象{}。') return;
  if (lines.some(line => /(?:禁止|不再|不要|无需|不得)(?:输出|提交|追加|写入)(?:任何)?(?:隐藏|变量|更新)块|(?:改用|必须使用|只用)(?:点分路径|包装|旧协议)/u.test(directive(line)))) return;
  return example(lines, at, initial, book);
}

// This names a candidate only. The runtime must still prove that this exact
// local rule reached the writer and that the state belongs to this template.
export function mainModelObjectRule(template, entries) {
  if (template?.enabled !== true || template.disabled || template.disable || template.updateMode !== 'mainModel' ||
      template.scope !== 'character' || template.placement !== 'bottom' || typeof template.id !== 'string' ||
      !template.id || template.id !== template.id.trim() || template.updateInstructions ||
      Object.hasOwn(template.extensions ?? {}, 'rph_session_updates') || !object(template.initialVariableState) || !Array.isArray(entries)) return;
  const fields = instructions(template.variableSchema, false, template.initialVariableState);
  if (!fields?.length) return;
  let index;
  for (const [i, row] of entries.entries()) {
    if (!row || row.enabled === false || row.disable || row.disabled || typeof row.content !== 'string' ||
        !/<\/?ui_template_updates\b/i.test(row.content)) continue;
    if (index !== undefined || row.sourceBook !== undefined || row.constant !== true) return;
    const paths = instructions(row.content, true, template.initialVariableState);
    if (!paths?.some(([root, key]) => fields.some(([a, b]) => a === root && b === key))) return;
    index = i;
  }
  if (index !== undefined) return { source: 'book', indexes: [index], single: 'template' };
}

export function mainModelObjectUpdates(original, entries) {
  const source = original.data ?? original.character ?? original;
  const rows = readLegacyTemplateExtension(source.extensions);
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.updateMode !== 'mainModel' ||
      source.uiTemplates !== undefined || source.ui_templates !== undefined) return;
  const [item, other] = cardTemplateSources(original);
  if (other || !item?.direct?.extension || item.template !== rows[0] || item.direct.index !== 0 ||
      typeof item.template.htmlTemplate !== 'string' || !item.template.htmlTemplate.trim()) return;
  const objectRule = mainModelObjectRule(item.template, entries);
  if (objectRule) return { updateSource: item.template, objectRule };
}
