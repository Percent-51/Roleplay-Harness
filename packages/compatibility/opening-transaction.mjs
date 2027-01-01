import { isDeepStrictEqual } from 'node:util';
import { assertStJson } from './st-shell-semantics.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const packetKeys = new Set(['protocol', 'version', 'transaction_id', 'kind', 'summary', 'guards', 'variable_count', 'variables']);
const openingKinds = new Set(['registration', 'profile_commit', 'character_creation']);
const dataType = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const text = value => typeof value === 'string' && value.trim();

// Both hosts call this only for an action from a verified opening form.
export function openingTransaction(state, draft, writableRoot) {
  const blocks = [...draft.matchAll(/<([\w.-]+)>\s*(\{[\s\S]*?\})\s*<\/\1>/gu)];
  if (blocks.length !== 1) return;
  let packet;
  try { packet = JSON.parse(blocks[0][2]); assertStJson(packet); }
  catch { return; }
  if (!text(packet.protocol) || !text(packet.transaction_id) || !openingKinds.has(packet.kind) || !object(packet.variables) ||
      !object(packet.guards) || !Object.keys(packet.guards).length || packet.version !== 1 ||
      Object.keys(packet).some(key => !packetKeys.has(key))) return;
  const entries = Object.entries(packet.variables);
  if (!entries.length || entries.length !== packet.variable_count) return;

  const candidate = structuredClone(state), fields = [], guards = [];
  for (const [path, value] of entries) {
    const parts = path.split('.'), [root] = parts;
    if (parts.length < 2 || !writableRoot(root)) return;
    let target = candidate;
    for (const [i, key] of parts.entries()) {
      if (!key || !object(target) || !Object.hasOwn(target, key)) return;
      if (i < parts.length - 1) {
        if (Object.hasOwn(packet.variables, parts.slice(0, i + 1).join('.'))) return;
        target = target[key];
      }
    }
    const leaf = parts.at(-1), before = target[leaf];
    if (dataType(value) !== dataType(before)) return;
    fields.push({ path, before, value, changed: !isDeepStrictEqual(before, value) });
    target[leaf] = value;
  }
  for (const [name, expected] of Object.entries(packet.guards)) {
    const targets = fields.filter(({ path }) => name === path || name === path.replaceAll('.', '_') || name === path.split('.').at(-1));
    if (targets.length !== 1 || !isDeepStrictEqual(targets[0].before, expected)) return;
    guards.push({ name, path: targets[0].path, expected });
  }
  if (!fields.some(field => field.changed)) return;
  return { candidate, preview: { summary: text(packet.summary) || packet.kind, fields, guards } };
}
