const format = 'opendesign-author-input@1';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0;
const sequence = value => Number.isSafeInteger(value) && value >= 0;

/** Only the current producer's project/question identity names an unsent input. */
export function workshopAuthorInputKey({ runtimeId, projectId, mode, checkpoint, guided, guide, readOnly } = {}) {
  if (!id(runtimeId) || !id(projectId) || readOnly) return null;
  let context;
  if (guided) {
    if (!object(guide) || !sequence(guide.sequence) || !id(guide.phase)
      || ['confirmed', 'closed'].includes(guide.phase)) return null;
    const question = guide.question;
    if (question !== null && (!object(question) || !id(question.id))) return null;
    // The producer's stable question id owns the answer. Cancel/error may advance
    // sequence without asking a new question; that must not erase unsent input.
    context = ['guide', question?.id ?? null];
  } else {
    if (!['model', 'author', 'preserve'].includes(mode) || !object(checkpoint)
      || !sequence(checkpoint.sequence) || !sequence(checkpoint.version)) return null;
    context = ['edit', mode, checkpoint.sequence, checkpoint.version];
  }
  return `multi-runtime:author-input@1:${JSON.stringify([runtimeId, projectId, ...context])}`;
}

function failure(code, message, cause) {
  return { code, message, cause };
}

export function readWorkshopAuthorInput(storage, key) {
  if (!key) return { text: '', error: null };
  let raw;
  try { raw = storage.getItem(key); }
  catch (cause) { return { text: '', error: failure('AUTHOR_INPUT_READ_FAILED', '无法读取本机未发送输入；可继续在此填写。', cause) }; }
  if (raw === null || raw === undefined) return { text: '', error: null };
  try {
    const value = JSON.parse(raw);
    if (!object(value) || value.format !== format || value.key !== key || typeof value.text !== 'string'
      || Object.keys(value).length !== 3) throw new Error('Stored author input does not match its context');
    return { text: value.text, error: null };
  } catch (cause) {
    return { text: '', error: failure('AUTHOR_INPUT_INVALID', '本机未发送输入无法核对，未恢复旧文本；可重新填写。', cause) };
  }
}

/** Empty text is an explicit clear, requiring no new removeItem contract. */
export function writeWorkshopAuthorInput(storage, key, text) {
  try {
    storage.setItem(key, JSON.stringify({ format, key, text }));
    return null;
  } catch (cause) {
    return failure('AUTHOR_INPUT_WRITE_FAILED', '未发送输入仍留在当前页，但本机草稿保存失败。', cause);
  }
}
