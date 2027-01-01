import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createAtomicJsonFile, fields, hostError, object } from './batch1-02-host-support.mjs';
import { inlineImage } from './inline-attachment.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

const invalid = () => hostError('PERSONAS_INPUT', '请检查人设名称、编号、头像和默认选择。');
const stale = () => hostError('PERSONAS_STALE', '人设版本已变化，请保留输入，重新读取后核对。');
const storage = () => hostError('PERSONAS_STORAGE', '无法核实本机人设，请保留原件并检查存储。');
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(id);

// Old single profiles can contain several aliases. Match the editors' first
// nonempty value without exposing the shadow fields to a second reader.
export function playerBackground(profile) {
  return [profile?.desc, profile?.description, profile?.bio]
    .find(value => typeof value === 'string' && value.trim())?.trim() ?? '';
}

export function stPlayerProfile(profile, defaultName) {
  const name = [profile?.name, profile?.userName].find(value => typeof value === 'string' && value.trim());
  const desc = playerBackground(profile) || profile?.personaDescription || '';
  return { name: name ?? defaultName, desc };
}

// Browser avatars are cropped by squareAvatar. Never give a card, model or
// portable preferences an image, a user-supplied path or the other profiles.
function checkAvatar(value) {
  if (value === '') return;
  const prefix = typeof value === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,/.exec(value);
  if (!prefix) throw invalid();
  const image = inlineImage(value.slice(prefix[0].length), invalid, invalid);
  if (image.mediaType !== prefix[1] || image.width !== 256 || image.height !== 256) throw invalid();
}

function activeSnapshot(userPersonas, activePersonaId) {
  if (!Array.isArray(userPersonas) || !validId(activePersonaId)) throw invalid();
  const ids = new Set();
  let snapshot;
  for (const row of userPersonas) {
    fields(row, ['id', 'name', 'desc', 'tag', 'avatarId', 'avatarDataUrl'], 'PERSONAS_INPUT');
    const { id, name, desc, tag, avatarId, avatarDataUrl } = row;
    if (!validId(id) || ids.has(id) || typeof name !== 'string' || !name.trim() || name.length > 4000 ||
        (desc !== undefined && (typeof desc !== 'string' || desc.length > 4000)) ||
        (tag !== undefined && (typeof tag !== 'string' || [...tag].length > 64)) ||
        (avatarId !== undefined && avatarId !== '' && !validId(avatarId))) throw invalid();
    ids.add(id);
    if (avatarDataUrl !== undefined) checkAvatar(avatarDataUrl);
    if (id === activePersonaId) snapshot = { id, name, ...(desc !== undefined && { desc }),
      ...(tag !== undefined && { tag }), ...(avatarId && { avatarId }) };
  }
  if (!snapshot) throw invalid();
  return snapshot;
}

export function publicUiPrefs({ personaDirectory, userPersonas, activePersonaId, ...prefs }) {
  return prefs;
}

export function checkLegacyPersona(current, incoming) {
  if (current?.personaDirectory !== undefined && incoming.userPersona !== undefined &&
      !isDeepStrictEqual(incoming.userPersona, current.userPersona)) throw stale();
}

export function personaSlotName(ref) {
  fields(ref, ['workspace', 'slot', 'revision'], 'PERSONAS_STORAGE');
  if (typeof ref.workspace !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(ref.workspace) ||
      ![0, 1].includes(ref.slot) || !validId(ref.revision)) throw storage();
  return ref.workspace + '.' + ref.slot + '.json';
}

// The live reader and offline transfer must agree on both the selected
// revision and the active text snapshot. A previous slot is never a fallback.
export function readPersonaSlot(prefs, saved) {
  const { workspace, revision } = prefs.personaDirectory;
  fields(saved, ['revision', 'workspace', 'userPersonas', 'activePersonaId'], 'PERSONAS_STORAGE');
  if (saved.revision !== revision || saved.workspace !== workspace) throw storage();
  const { userPersonas, activePersonaId } = saved;
  const userPersona = activeSnapshot(userPersonas, activePersonaId);
  if (!isDeepStrictEqual(userPersona, prefs.userPersona)) throw storage();
  return { revision, userPersonas, activePersonaId, userPersona };
}

export function createPlayerPersonas({ root, workspaceId, uiPrefs }) {
  const workspace = Buffer.from(workspaceId).toString('hex');
  const file = async ref => createAtomicJsonFile({
    file: await checkedPath(join(root, 'player-personas', personaSlotName(ref))),
  });
  // Legacy reads stay read-only. Ordinary formatting or theme changes do not
  // invalidate an edit, but a different single profile or a restart does.
  let legacy;
  async function read(prefs = {}) {
    if (!object(prefs)) throw storage();
    const { personaDirectory: ref, userPersona } = prefs;
    if (ref === undefined) {
      if (!legacy || !isDeepStrictEqual(legacy.userPersona, userPersona))
        legacy = { revision: randomUUID(), userPersona };
      return { revision: legacy.revision, userPersonas: [], activePersonaId: '', ...(userPersona && { userPersona }) };
    }
    if (ref?.workspace !== workspace) throw storage();
    return readPersonaSlot(prefs, await (await file(ref)).read());
  }

  return {
    async readPersonas() {
      try { return await read(await uiPrefs.read()); }
      catch { throw storage(); }
    },
    async savePersonas(input) {
      fields(input, ['expectedRevision', 'userPersonas', 'activePersonaId'], 'PERSONAS_INPUT');
      const { expectedRevision, userPersonas, activePersonaId } = input;
      if (typeof expectedRevision !== 'string' || !expectedRevision.trim()) throw invalid();
      const userPersona = activeSnapshot(userPersonas, activePersonaId);
      try {
        return await uiPrefs.change(async current => {
          const prior = await read(current);
          if (expectedRevision !== prior.revision) throw stale();
          // The existing per-file queue owns both writes. A failed write to
          // either file leaves the previous slot and published identity live.
          const slot = current?.personaDirectory?.slot === 0 ? 1 : 0;
          const revision = randomUUID();
          const personaDirectory = { workspace, revision, slot };
          const target = await file(personaDirectory);
          await target.change(() => ({ value: { workspace, revision, userPersonas, activePersonaId } }));
          return {
            value: { ...current, personaDirectory, userPersona },
            result: { revision, userPersonas, activePersonaId, userPersona },
          };
        });
      } catch (error) {
        if (error?.code === 'PERSONAS_STALE') throw error;
        throw storage();
      }
    },
  };
}
