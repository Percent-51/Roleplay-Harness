import { assertStJson } from './st-shell-semantics.mjs';

const envelope = /^【BG4_JS_PATCH_V1】[^<>]*<bg4_js_patch>(\{[\s\S]*\})<\/bg4_js_patch>$/u;
const packetKeys = ['protocol', 'version', 'transaction_id', 'kind', 'summary', 'guards', 'atomic',
  'required_paths', 'variables', 'variable_count', 'variable_digest'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const label = value => typeof value === 'string' && value && value === value.trim() && !/[\p{Cc}\p{Bidi_Control}<>]/u.test(value);

// The wire checksum covers JSON property order and UTF-16 code units, not UTF-8 bytes.
function digest(variables) {
  const json = JSON.stringify(variables);
  let hash = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) hash = Math.imul(hash ^ json.charCodeAt(i), 0x01000193);
  return `fnv1a32-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function readPacket(text) {
  if (typeof text !== 'string') return null;
  const raw = envelope.exec(text.trim())?.[1];
  if (!raw) return null;
  let packet;
  try {
    packet = JSON.parse(raw);
    assertStJson(packet);
    // The original button uses JSON.stringify. Reject duplicate keys instead of silently taking the last value.
    if (JSON.stringify(packet) !== raw) return null;
  } catch { return null; }
  if (!exactKeys(packet, packetKeys) || packet.protocol !== 'BG4_JS_PATCH_V1' || packet.version !== 1 ||
      packet.kind !== 'inventory_commit' || packet.atomic !== true || !label(packet.transaction_id) || typeof packet.summary !== 'string' ||
      !exactKeys(packet.guards, ['actor_key', 'object_name', 'action', 'source_quantity'])) return null;
  const { actor_key: actor, object_name: name, action, source_quantity: quantity } = packet.guards;
  if (typeof actor !== 'string' || !/^(?:player|companion[123])$/.test(actor) || !label(name) ||
      !['equip', 'unequip'].includes(action) || quantity !== 1) return null;
  const { variables, required_paths: paths } = packet;
  if (!exactKeys(variables, [`${actor}.equipment`, `${actor}.bag`]) || packet.variable_count !== 2 ||
      !Array.isArray(paths) || paths.length !== 2 || !Object.keys(variables).every((key, i) => key === paths[i]) ||
      packet.variable_digest !== digest(variables)) return null;
  return { actor, name, action, next: { equipment: variables[`${actor}.equipment`], bag: variables[`${actor}.bag`] } };
}

function indexInventory({ equipment, bag }) {
  if (!Array.isArray(equipment) || !Array.isArray(bag)) return null;
  const ids = new Map(), slots = new Set();
  for (const list of [equipment, bag]) for (const item of list) {
    if (!object(item) || !label(item.id) || ids.has(item.id) || !label(item.name) ||
        (item.detail !== undefined && typeof item.detail !== 'string') ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0) return null;
    if (list === equipment) {
      if (!label(item.slot) || slots.has(item.slot) || item.quantity !== 1 || Object.hasOwn(item, 'equipped')) return null;
      slots.add(item.slot);
    } else if (item.slot !== '' || item.equipped !== false) return null;
    ids.set(item.id, item);
  }
  return ids;
}

// A transfer may change only the two location fields. All other item data belongs to the saved character.
function sameContents(before, after) {
  const fields = row => Object.keys(row).filter(key => key !== 'slot' && key !== 'equipped');
  const keys = fields(before);
  return keys.length === fields(after).length && keys.every(key => Object.hasOwn(after, key) &&
    JSON.stringify(before[key]) === JSON.stringify(after[key]));
}

function displacedSlots(incoming) {
  const slots = new Set([incoming.slot]);
  if (incoming.slot === '主手' || incoming.slot === '副手') slots.add('双手');
  if (incoming.slot === '双手' || /双手|two[- ]handed/i.test(`${incoming.name} ${incoming.detail ?? ''}`)) {
    slots.add('主手'); slots.add('副手'); slots.add('双手');
  }
  return slots;
}

/** Preview an issued action without changing the host state or granting permission to commit. */
export function previewInventoryTransaction(text, state) {
  const packet = readPacket(text);
  if (!packet || !object(state) || !Object.hasOwn(state, packet.actor)) return null;
  const { actor, name, action, next } = packet, current = state[actor];
  if (!object(current) || current.active !== true || current.created !== true || !label(current.name)) return null;
  const before = indexInventory(current), after = indexInventory(next);
  if (!before || !after || before.size !== after.size) return null;
  const matches = [...before.values()].filter(item => item.name === name);
  if (matches.length !== 1 || matches[0].quantity !== 1) return null;
  const target = matches[0], equip = action === 'equip';
  if (Boolean(target.slot) === equip) return null;
  for (const [id, item] of before) {
    const updated = after.get(id);
    if (!updated || !sameContents(item, updated)) return null;
  }
  const moved = after.get(target.id);
  if (Boolean(moved.slot) !== equip) return null;
  const displaced = equip ? displacedSlots(moved) : new Set([target.slot]);
  const returned = current.equipment.filter(item => displaced.has(item.slot));
  const slots = current.equipment.filter(item => !displaced.has(item.slot));
  const bag = current.bag.filter(item => item !== target);
  if (equip) slots.push(moved);
  bag.push(...returned);
  if (slots.length !== next.equipment.length || bag.length !== next.bag.length ||
      slots.some((item, i) => next.equipment[i].id !== item.id || next.equipment[i].slot !== item.slot) ||
      bag.some((item, i) => next.bag[i].id !== item.id)) return null;

  const changes = returned.map(item => `${item.name}：${item.slot} → 背包`);
  if (equip) changes.unshift(`${name}：背包 → ${moved.slot}`);
  return { title: `${current.name}：${equip ? '装备' : '卸下'}${name}`, changes, patch: { [actor]: next } };
}
