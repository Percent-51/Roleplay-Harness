import { registerHooks } from 'node:module';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLAYER_ATTACHMENT_READ_SOURCE_FILES = Object.freeze([
  'tavern-plugin/lib/index.js', 'tavern-plugin/lib/domain/worldbook-skill-read.js',
]);
const stale = file => Object.assign(Error(`前台原附件读取差额与前像不匹配：${file}`), { code: 'DSHT_PLAYER_FILE_READ_STALE' });

function replaceOne(source, before, after, file) {
  const eol = value => source.includes('\r\n') ? value.replaceAll('\n', '\r\n') : value;
  const needle = eol(before);
  if (!source.includes(needle) || source.indexOf(needle) !== source.lastIndexOf(needle)) throw stale(file);
  return source.replace(needle, () => eol(after));
}

const attachmentPredicate = `/** Resolve only a player's real file blocks still visible in this native session. */
export function hasSurfacePlayerAttachmentPath(ctx, session, requested) {
  if (typeof requested !== 'string' || !requested || !Array.isArray(session?.surface?.nodes) || typeof session.eventAt !== 'function') return false
  const attachments = ctx.get('attachments')
  const fs = ctx.get('fs')
  if (!attachments || !fs) return false
  const nodes = session.surface.nodes
  for (let index = nodes.length - 1; index >= 0; index--) {
    const event = session.eventAt(nodes[index])
    const message = event?.data
    if (event?.type !== 'user/message' || message?.role !== 'user' || message.source?.kind !== 'user' || message.source.repair) continue
    for (const block of message.content || []) {
      if (block?.type !== 'file' || !block.attachment) continue
      // Same original services as the SDK model-facing handle. Missing or malformed
      // files do not confer access; the original read tool still checks the target.
      let hostPath
      try { hostPath = attachments.fileHostPath(block.attachment) } catch { continue }
      if (hostPath !== undefined && fs.processPathFromHostPath(hostPath) === requested) return true
    }
  }
  return false
}

/** Scope guard only: filesystem IO`;

export function transformNativePlayerAttachmentReadSource(file, source) {
  const edit = (source, before, after) => replaceOne(source, before, after, file);
  const [index, guard] = PLAYER_ATTACHMENT_READ_SOURCE_FILES;
  if (file === index) {
    if (source.includes('    playerAttachmentRead:')) throw stale(file);
    return edit(source, '  installWorldbookSkillRead(ctx, worldbookSkillProvider, {\n    async virtualOnly(agent) {',
      `  installWorldbookSkillRead(ctx, worldbookSkillProvider, {
    playerAttachmentRead: agent => Boolean(agent?.session?.id && !backgroundAgentRunner.owns(agent.session.id)),
    async virtualOnly(agent) {`);
  }
  if (file !== guard) throw new TypeError('不是前台附件原读口接头目标');
  if (source.includes('hasSurfacePlayerAttachmentPath')) throw stale(file);
  let contents = edit(source, '/** Scope guard only: filesystem IO', attachmentPredicate);
  contents = edit(contents, 'virtualOnly = async () => false }', 'virtualOnly = async () => false, playerAttachmentRead }');
  return edit(contents, "      if (await virtualOnly(exec.agent)) throw Error('This game’s read tool is limited to its generated worldbook files')", `      if (await virtualOnly(exec.agent)) {
        exec.signal?.throwIfAborted()
        if (!playerAttachmentRead?.(exec.agent) || !hasSurfacePlayerAttachmentPath(ctx, exec.agent?.session, requested)) {
          throw Error('This game’s read tool is limited to its generated worldbook files')
        }
        exec.signal?.throwIfAborted()
      }`);
}

/** Only the trusted ordinary CLI owner may opt in before the first native import. */
export function installNativePlayerAttachmentReadSource(sourceRoot, observed = () => {}) {
  if (!isAbsolute(sourceRoot)) throw new TypeError('需要准确绝对 Tavern 源根');
  const targets = new Map(PLAYER_ATTACHMENT_READ_SOURCE_FILES.map(file => [pathToFileURL(resolve(sourceRoot, file)).href, file]));
  return registerHooks({ load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    const file = targets.get(url);
    if (!file) return result;
    if (result.format !== 'module' || result.source == null) throw stale(file);
    const source = transformNativePlayerAttachmentReadSource(file,
      typeof result.source === 'string' ? result.source : new TextDecoder('utf-8', { fatal: true }).decode(result.source));
    observed({ file });
    return { ...result, source };
  } });
}
