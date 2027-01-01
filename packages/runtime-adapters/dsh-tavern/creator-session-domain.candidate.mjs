import { createCreatorProjectSession, inspectCreatorDocumentProject, openCreatorProjectSession } from '../../../scripts/creator-project-session.mjs';
import { createCreatorDocumentWorkbenchClient } from '../../../scripts/creator-document-public-view.mjs';

/** Register only for a trusted DSH source mapping. The existing project port
 * remains the sole session owner and keeps its normal checkpoint/close path. */
export function createDshCreatorSessionDomain({ call } = {}) {
  if (typeof call !== 'function') throw new TypeError('DSH 制作项目必须绑定原生作者 Agent');
  return Object.freeze({
    create: options => createCreatorProjectSession({ ...options, call }),
    open: options => openCreatorProjectSession({ ...options, call }),
    inspect: inspectCreatorDocumentProject,
    workbenchClient: createCreatorDocumentWorkbenchClient,
  });
}
