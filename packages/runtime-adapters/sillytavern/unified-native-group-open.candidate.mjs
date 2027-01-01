const marker = 'worldRuntimeOpenManagedGroup';
function drift(message) {
  throw Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
}
function replaceOne(source, before, after) {
  const offset = source.indexOf(before);
  if (offset < 0 || source.indexOf(before, offset + before.length) >= 0) {
    drift('Fixed ST group open anchor missing or repeated: ' + before.split('\n')[0]);
  }
  return source.replace(before, () => after);
}

/** Keep the native settings and all other initialization; do not select from history in a leased group document. */
export function projectSt119ManagedGroupRossStartupCandidate(source) {
  if (typeof source !== 'string' || !source.includes('export function initRossMods() {')) {
    drift('Expected unprojected ST RossAscends-mods.js');
  }
  return replaceOne(source, `    if (power_user.auto_load_chat) {
        RA_autoloadchat();
    }

    if (power_user.auto_connect) {`, `    // The leased group document opens only the explicit, verified native session.
    if (power_user.auto_connect) {`);
}

/** Serve only at /scripts/group-chats.js in the dedicated unified execution document.
 * The integrating host must supply its leased snapshot and gate native writes separately. */
export function projectSt119ManagedGroupOpenCandidate(source) {
  if (typeof source !== 'string' || source.includes(marker)) drift('Expected unprojected ST group-chats.js');
  source = replaceOne(source, `async function loadGroupChat(chatId) {
    const response = await fetch('/api/chats/group/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ id: chatId }),
    });

    if (response.ok) {`, `async function loadGroupChat(chatId, strict = false) {
    const response = await fetch('/api/chats/group/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ id: chatId }),
    });

    if (strict && !response.ok) {
        throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_READ_HTTP', 'ST group read HTTP ' + response.status);
    }
    if (response.ok) {`);
  source = replaceOne(source, 'export async function getGroupChat(groupId, reload = false) {',
    'export async function getGroupChat(groupId, reload = false, proof) {');
  source = replaceOne(source, `    // Run validation before any loading
    await validateGroup(group);
    await unshallowGroupMembers(groupId);

    const chat_id = group.chat_id;
    const data = await loadGroupChat(chat_id);`, `    if (proof) worldRuntimeAssertOpenGroup(proof);
    // For stock calls this still precedes the original read.
    await validateGroup(group);
    await unshallowGroupMembers(groupId);
    if (proof) worldRuntimeAssertOpenGroup(proof);

    const data = proof ? proof.data : await loadGroupChat(group.chat_id);`);
  source = replaceOne(source, `    await loadItemizedPrompts(getCurrentChatId());

    if (group && Array.isArray(group.members) && freshChat) {`, `    await loadItemizedPrompts(getCurrentChatId());
    if (proof) worldRuntimeAssertOpenGroup(proof);

    if (group && Array.isArray(group.members) && freshChat) {`);
  source = replaceOne(source, 'export async function openGroupById(groupId) {',
    'export async function openGroupById(groupId, proof) {');
  source = replaceOne(source, `    if (!is_send_press && !is_group_generating) {
        select_group_chats(groupId, false);

        if (selected_group !== groupId) {`, `    if (!is_send_press && !is_group_generating) {
        if (proof) worldRuntimeAssertGroupSource(proof, groupId);
        else select_group_chats(groupId, false);

        if (proof || selected_group !== groupId) {`);
  source = replaceOne(source, `            cancelTtsPlay();
            selected_group = groupId;
            setEditedMessageId(undefined);
            updateChatMetadata({}, true);
            await getGroupChat(groupId);`, `            if (proof) worldRuntimeAssertGroupSource(proof, groupId, null);
            cancelTtsPlay();
            selected_group = groupId;
            if (proof) {
                // The managed snapshot corresponds to an existing file. Do not persist a new
                // group pointer before the host's native write gate is attached.
                proof.group.chat_id = proof.sessionId;
                select_group_chats(groupId, false);
            }
            setEditedMessageId(undefined);
            updateChatMetadata({}, true);
            await getGroupChat(groupId, false, proof);`);
  return source + `

// worldRuntimeManagedGroupOpen: verified open for an existing native group session only.
let worldRuntimeGroupOpenProof;
function worldRuntimeGroupOpenError(code, message) {
    return Object.assign(new Error(message), { code });
}
function worldRuntimeGroupOwnsFile(group, sessionId) {
    // Native /group/get addresses a file by sessionId, not by group. An ambiguous
    // reference cannot attest ownership; Windows can alias differently cased names.
    const key = sessionId.toLowerCase();
    const owners = groups.filter(item => Array.isArray(item.chats) && item.chats.some(id => typeof id === 'string' && id.toLowerCase() === key));
    return owners.length === 1 && owners[0] === group && group.chats.includes(sessionId);
}
function worldRuntimeAssertGroupSource(proof, groupId, expectedGroup = proof.previousGroup) {
    if (worldRuntimeGroupOpenProof !== proof || proof.group.id !== groupId ||
        proof.group.chat_id !== proof.previousSession || selected_group !== expectedGroup ||
        !worldRuntimeGroupOwnsFile(proof.group, proof.sessionId)) {
        throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_IDENTITY', 'ST native group or selected chat changed during managed open');
    }
}
function worldRuntimeAssertOpenGroup(proof) {
    if (worldRuntimeGroupOpenProof !== proof || selected_group !== proof.group.id ||
        proof.group.chat_id !== proof.sessionId || !worldRuntimeGroupOwnsFile(proof.group, proof.sessionId)) {
        throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_IDENTITY', 'ST native group or selected chat changed during managed open');
    }
}
export async function ${marker}({ groupId, sessionId, records }) {
    if (worldRuntimeGroupOpenProof || isChatSaving || is_send_press || is_group_generating) {
        throw worldRuntimeGroupOpenError('ST_PLAY_BUSY', 'ST native group is busy');
    }
    const group = groups.find(item => item.id === groupId);
    if (typeof sessionId !== 'string' || !sessionId || !worldRuntimeGroupOwnsFile(group, sessionId)) {
        throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_IDENTITY', 'ST selected group does not uniquely own the requested chat');
    }
    if (!Array.isArray(records) || !records.length) {
        throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_SNAPSHOT', 'ST managed group snapshot contains no native records');
    }
    const snapshot = JSON.stringify(records);
    const proof = { group, sessionId, previousGroup: selected_group, previousSession: group.chat_id };
    worldRuntimeGroupOpenProof = proof;
    try {
        const data = await loadGroupChat(sessionId, true);
        if (!data.length || JSON.stringify(data) !== snapshot) {
            throw worldRuntimeGroupOpenError('ST_GROUP_OPEN_SNAPSHOT', 'ST native group read does not match the requested disk snapshot');
        }
        proof.data = data;
        worldRuntimeAssertGroupSource(proof, groupId);
        if (!await openGroupById(groupId, proof)) {
            throw worldRuntimeGroupOpenError('ST_PLAY_BUSY', 'ST native group could not be selected');
        }
        worldRuntimeAssertOpenGroup(proof);
        return { groupId, sessionId };
    } finally {
        worldRuntimeGroupOpenProof = undefined;
    }
}
// worldRuntimeManagedGroupOpenEnd

import { cancelDebounce as worldRuntimeCancelGroupDebounce } from './utils.js';
export async function worldRuntimePersistManagedGroupPointer({ groupId, sessionId }) {
    const group = groups.find(item => item.id === groupId);
    if (selected_group !== groupId || group?.chat_id !== sessionId || !worldRuntimeGroupOwnsFile(group, sessionId)) {
        throw worldRuntimeGroupOpenError('ST_PLAY_NATIVE_IDENTITY', 'ST group pointer changed before its native save');
    }
    // The original save queued this same group. Flush through original edit,
    // not a second serialization or a reload that could overwrite the view.
    worldRuntimeCancelGroupDebounce(saveGroupDebounced);
    await editGroup(groupId, true, false);
}
`;
}
