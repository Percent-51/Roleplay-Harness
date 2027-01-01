import { readFile } from 'node:fs/promises';

const fail = () => Object.assign(new Error('原ST serviceFactory租约锚点缺失或重复'), { code: 'ST_MEMORY_NATIVE_SOURCE_DRIFT' });
const anchor = '  const service = serviceFactory({ distributionRoot, dataRoot: root, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest });';
const groupAnchor = `  const service = serviceFactory({ distributionRoot, dataRoot: root, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest,
    ...(groupResume && { inspectNativeProxy, getManagedGroupViewLease: () => active?.reattaching ? undefined : active?.groupMount }) });`;
const replacement = `  const service = serviceFactory({ distributionRoot, dataRoot: root, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest,
    getMemoryDocumentLease() {
      if (!active || active.status !== 'ready' || active.revoking || active.closing || active.attaching || active.reattaching || !active.documentId || !active.sessionId) {
        throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原ST游玩文档不再是已就绪的准确租约');
      }
      return Object.freeze({ workId: active.workId, sessionId: active.sessionId, documentId: active.documentId });
    },
    assertMemoryDocument(identity) {
      if (!active || active.status !== 'ready' || active.revoking || active.closing || active.attaching || active.reattaching ||
          ['workId', 'sessionId', 'documentId'].some(key => active[key] !== identity[key])) {
        throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原ST最终派发/授权租约已失效');
      }
    },
    assertMemorySaveDocument(identity, scope) {
      if (!active?.documentId || active.status !== 'ready' || active.revoking || active.attaching || active.reattaching ||
          ['workId', 'sessionId', 'documentId'].some(key => active[key] !== identity[key]) || scope.workId !== active.workId ||
          (active.closing && (active.command?.public.operation !== 'close' || active.command.settled || scope.sessionId !== active.sessionId))) {
        throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原ST保存回执不属当前文档或未完成的同档关闭');
      }
    },
    getMemoryManagerLease(request) {
      if (active?.intent !== 'manager' || !active.documentId || request.headers['x-managed-token'] !== active.token ||
          request.headers['x-managed-document'] !== active.documentId || (request.headers.origin && request.headers.origin !== service.baseUrl)) {
        throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原ST管理文档租约不匹配');
      }
      return Object.freeze({ documentId: active.documentId });
    },
    assertMemoryManagerLease(lease, phase) {
      if (active?.intent !== 'manager' || !active.documentId || active.documentId !== lease.documentId || active.revoking || active.attaching || active.reattaching ||
          (active.closing ? phase === 'begin' || active.command?.public.operation !== 'close-manager' || active.command.settled
            : active.command?.public.operation !== 'manager' || !active.command.settled)) {
        throw fail('ST_MEMORY_DOCUMENT_REVOKED', '原ST管理退档不属当前文档与命令');
      }
    },
  });`;
const groupReplacement = replacement.replace('\n  });', `
    ...(groupResume && { inspectNativeProxy, getManagedGroupViewLease: () => active?.reattaching ? undefined : active?.groupMount }) });`);

/** Add private callbacks from the ORIGINAL closure, not browser-supplied lease
 * guesses. They never enter an HTTP DTO. All original adapter functions remain. */
export function projectStMemoryNativeDocumentLeaseSource(source) {
  const matches = [anchor, groupAnchor].map(value => source.split(value).length - 1);
  if (matches[0] + matches[1] !== 1) throw fail();
  return matches[0] === 1 ? source.replace(anchor, replacement) : source.replace(groupAnchor, groupReplacement);
}

export async function loadStControlledNativeAdapter() {
  const moduleRoot = new URL('../../../runtime-adapters/sillytavern/', import.meta.url);
  const source = await readFile(new URL('index.mjs', moduleRoot), 'utf8');
  let projected = projectStMemoryNativeDocumentLeaseSource(source);
  for (const name of ['native-api.mjs', 'managed-service.mjs']) {
    projected = projected.replaceAll(`'./${name}'`, JSON.stringify(new URL(name, moduleRoot).href));
  }
  const module = await import(`data:text/javascript;base64,${Buffer.from(projected).toString('base64')}`);
  return module.createSillyTavernAdapter;
}
