export function formatUnavailableSaveReason(code) {
  if (code === 'LWN_REVISION') return '作品版本不符，无法打开';
  if (code === 'PLAY_SCOPE_INVALID') return '档号或文件无效，无法打开';
  return '存档暂不可读';
}

export function applyCardSessions(card, branches) {
  card.branches = branches;
  const current = branches.find(branch => branch.sessionId === card.sessionId);
  if (current) card.activeBranch = current.name;
}

// Resuming the last game may retire a read started just after opening the
// library. Never use the retired result, or retry an operation on the save.
export async function inspectSaves(card, read, current) {
  card.loadingSaves = !card._savesHydrated;
  try {
    const branches = await read(card).catch(error => {
      if (error?.code !== 'PLAY_ARCHIVE_RETIRED' || !current()) throw error;
      return read(card);
    });
    if (!current()) return;
    applyCardSessions(card, branches);
    card._savesHydrated = true;
    card.saveReadFailed = false;
  } catch (error) {
    if (!current()) return;
    card.saveReadFailed = !card._savesHydrated;
    throw error;
  } finally {
    if (current()) card.loadingSaves = false;
  }
}
