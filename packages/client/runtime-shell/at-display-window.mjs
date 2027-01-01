import { expandHostMacros } from '../../compatibility/st-compat/display-host-macros.mjs';

const maxEntries = 64;

// This stricter proof is required for the literal initializer, not for layout.
export function literalOpeningRule(snapshot) {
  const source = snapshot?.originalUi?.literalOpeningRuleId;
  if (!source) return;
  const opening = snapshot.originalUi.templates?.find(row => row.id === 'original-opening');
  if (!opening || opening.script || opening.css) return;
  const rules = snapshot.displayRules?.filter(row => row.id === source);
  if (rules?.length !== 1) return;
  const [rule] = rules;
  if (!rule.disabled && rule.enabled !== false && !rule.promptOnly && (rule.replaceString ?? rule.replacement) === opening.html) return rule;
}

// The host can project a complete opening from several fragments. Only hide
// its static copy after this particular template has actually mounted.
export function openingDisplayTemplate(snapshot) {
  const row = snapshot?.messages?.[0];
  if (snapshot?.runtimeId !== 'agent-tavern' || snapshot.stShellState?.displayOnly ||
      row?.messageId !== 'opening' || row.role !== 'assistant') return;
  if (row.openingTemplateId === undefined) {
    if (!literalOpeningRule(snapshot)) return;
  } else if (row.openingTemplateId !== 'original-opening') return;
  return snapshot.originalUi?.templates?.find(template => template.id === 'original-opening' && template.placement === 'top')?.id;
}

// AT snapshots are JSON data. Copy containers, not multi-megabyte immutable strings:
// a rule and its nested placement/trim fields may be edited in place between paints.
function copyFields(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyFields);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyFields(item)]));
}

function sameFields(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameFields(a[key], b[key]));
}

// Unknown author markers can be literal regex inputs. Only the host's live macros
// (including ones produced by legacy <USER> etc.) and templates need fresh output.
function liveText(text, identity) {
  if (/<(?:user|bot|char)>/i.test(text)) text = expandHostMacros(text, identity);
  return /<%|\{\{(?:time\}\}|isodate\}\}|lastMessageId\}\}|random::|get_message_variable::)/.test(text);
}

function liveRule(rule, identity) {
  return rule.scope === 'host-ejs-display' || [rule.findRegex, rule.pattern, rule.replaceString, rule.replacement,
    rule.replace_string, rule.replace, ...rule.trimStrings ?? []].some(text => typeof text === 'string' && liveText(text, identity));
}

// Same inclusive gates as renderPlayDisplay. An append only invalidates floors
// that moved across a gate, not every floor whose numerical depth changed.
function inRange(rule, depth) {
  return !(rule.minDepth != null && rule.minDepth >= 0 && depth < rule.minDepth ||
    rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth);
}

/** One instance per reader. Results are read-only display data, never mount handles or grants. */
export function createAtDisplayWindow(projectAtMessageDisplay) {
  let inputs, rows = new Map(), generation = 0;

  function clear() {
    generation++;
    inputs = undefined;
    rows = new Map();
  }

  function begin({ snapshot, cardTitle, userName, persona, authRevision, pendingUser = false, retain = true }) {
    const { messages, displayRules: rules = [], memoryScope, cardUiIdentity } = snapshot;
    const lastMessageId = messages.length - 1 + Number(pendingUser);
    const templateProtocol = snapshot.originalUi?.templateProtocol;
    const data = snapshot.state ?? snapshot.visualUi?.snapshot?.values ?? {};
    const identity = { char: cardTitle, user: userName || '你', persona };
    const next = { memoryScope, cardUiIdentity, workId: snapshot.workId, sessionId: snapshot.sessionId,
      branchId: snapshot.branchId, cardRevision: snapshot.cardRevision, authRevision, cardTitle, userName, persona, rules };
    const same = retain && !templateProtocol?.templates?.length && sameFields(inputs, next);
    const previous = same ? rows : undefined;
    const epoch = ++generation;
    rows = new Map();
    if (!same) inputs = !retain || templateProtocol?.templates?.length || rules.some(rule => liveRule(rule, identity))
      ? undefined : copyFields(next);
    const gates = rules.filter(rule => rule.minDepth != null || rule.maxDepth != null);

    return function project(row, index) {
      const text = String(row.displayText ?? row.content ?? row.text ?? row.mes ?? '');
      const depth = lastMessageId - index;
      const id = row.messageId ?? row.id;
      const reusable = epoch === generation && inputs && !liveText(text, identity);
      const old = reusable && (rows.get(index) ?? previous?.get(index));
      const hit = old && old.id === id && old.role === row.role && old.text === text &&
        gates.every(rule => inRange(rule, old.depth) === inRange(rule, depth));
      const view = hit ? old.view : projectAtMessageDisplay({ text, runtimeId: 'agent-tavern', rules,
        lastFloorIndex: lastMessageId, lastMessageId, depth, cardTitle, data, userName, persona, templateProtocol });
      if (reusable && epoch === generation) {
        rows.set(index, { id, role: row.role, text, depth, view });
        if (rows.size > maxEntries) rows.delete(rows.keys().next().value);
      }
      return view;
    };
  }

  return { begin, clear };
}
