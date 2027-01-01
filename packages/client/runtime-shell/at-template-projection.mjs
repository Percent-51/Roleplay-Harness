import { readAuthorPath } from '../../compatibility/st-compat/author-state-map.mjs';
import { frameMessageText } from '../../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { fields, object, safeJson, uiError } from './custom-ui/protocol.mjs';

// Both the template compiler and the live guest resolve exact dotted keys first.
// Filter the object before projecting a path, so a macro prefix cannot mask a private key.
export function atTemplateValues(display, { user, char, persona }, templates) {
  const values = { ...display, user, char, persona };
  const roots = safeJson({ user: display.user, char: display.char, persona: display.persona });
  for (const { html } of templates) {
    for (const [, path] of html.matchAll(/\{\{\s*(?:#each\s+)?((?:user|char|persona)(?:\.[\p{L}\p{N}_$-]+)+)(?:\s+as\s+[\p{L}\p{N}_$]+)?\s*\}\}/gu)) {
      if (Object.hasOwn(values, path)) continue;
      const value = readAuthorPath(roots, path.split('.'));
      if (value !== undefined) values[path] = value;
    }
  }
  return values;
}

const mismatch = () => { throw uiError('ORIGINAL_UI_SCOPE', '面板的变量来源与当前存档不一致，请重新打开'); };

// The host has already joined the original container, ID and schema. Never
// substitute an adjacent declaration by its visible position or by key overlap.
export function checkTemplateProtocol(value, play) {
  const protocol = value.templateProtocol;
  if (protocol !== undefined) {
    fields(protocol, ['templates', 'state', 'namespaced', 'checkpoints']);
    if (!Array.isArray(protocol.templates) || !object(protocol.state))
      throw uiError('ORIGINAL_UI_DECLARATION', '原模板协议需要模板声明与当前状态');
  }
  if (protocol?.namespaced !== true) {
    if (protocol?.namespaced !== undefined || protocol?.checkpoints !== undefined || value.templates.some(t => t.sourcePath !== undefined)) mismatch();
    return;
  }
  const owners = new Map(), paths = new Set();
  for (const t of protocol.templates) {
    if (!t || typeof t.id !== 'string' || !t.id || owners.has(t.id) || typeof t.sourcePath !== 'string' ||
        !t.sourcePath || paths.has(t.sourcePath) || !Array.isArray(t.fields) ||
        t.fields.some(row => typeof row?.field !== 'string' || !row.field) ||
        new Set(t.fields.map(row => row.field)).size !== t.fields.length) mismatch();
    owners.set(t.id, t.sourcePath);
    paths.add(t.sourcePath);
  }
  for (const row of value.templates) {
    if (row.sourcePath === undefined && !owners.has(row.id)) continue;
    if (!owners.has(row.id) || owners.get(row.id) !== row.sourcePath || !['top', 'bottom'].includes(row.placement)) mismatch();
  }
  const validState = state => object(state) && Object.keys(state).length === owners.size &&
    protocol.templates.every(({ id, fields }) => Object.hasOwn(state, id) && object(state[id]) &&
      Object.keys(state[id]).length === fields.length && fields.every(({ field }) => Object.hasOwn(state[id], field)));
  if (owners.size < 2 || !validState(protocol.state) || !Array.isArray(protocol.checkpoints) ||
      protocol.checkpoints.length !== play.messages?.length || protocol.checkpoints.some((point, i) =>
        !validState(point?.state) || point.messageId !== play.messages[i].messageId)) mismatch();
}

function ownedValues(protocol, declaration, state) {
  const owner = protocol?.namespaced && protocol.templates.find(t => t.id === declaration.id);
  if (!owner || owner.sourcePath !== declaration.sourcePath || !object(state?.[owner.id]) || !Object.hasOwn(state, owner.id)) mismatch();
  const values = state[owner.id];
  return safeJson(Object.fromEntries(owner.fields.filter(({ field }) => Object.hasOwn(values, field))
    .map(({ field }) => [field, values[field]])));
}

export function panelSnapshot(play, declaration, snapshot = play.visualUi.snapshot) {
  if (!declaration?.sourcePath) return snapshot;
  const protocol = play.originalUi?.templateProtocol;
  const local = ownedValues(protocol, declaration, protocol?.state);
  const values = atTemplateValues({ ...snapshot.values, ...local }, snapshot.values, [declaration]);
  if (Object.hasOwn(snapshot.values, 'progress')) values.progress = snapshot.values.progress;
  return { ...snapshot, values };
}

// A saved response may still contain the instructions which changed another
// panel. Only the reader receives the raw response; frames get the visible text.
export function panelText(play, role, text, streaming = false) {
  return play.originalUi?.templateProtocol?.namespaced && role === 'assistant' ? frameMessageText(text, streaming) : text;
}

export function panelHelper(play, declaration) {
  const helper = play.helperReadState, protocol = play.originalUi?.templateProtocol;
  if (!helper || !protocol?.namespaced) return helper;
  const messages = helper.messages.map((message, index) => {
    const point = protocol.checkpoints[index];
    if (point?.messageId !== message.messageId) mismatch();
    const stat_data = declaration?.sourcePath ? ownedValues(protocol, declaration, point.state) : {};
    return { ...message, text: panelText(play, message.role, message.text), data: { ...message.data, stat_data } };
  });
  return { ...helper, messages };
}
