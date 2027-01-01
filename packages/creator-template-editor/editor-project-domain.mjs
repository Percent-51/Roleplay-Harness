import { isDeepStrictEqual } from 'node:util';
import { createEditorSession, createEditorDomain } from './editor-session.mjs';
import { createEditorEngine, editorJson } from './editor-engine.mjs';
import { createAuthorEditorPort } from './author-editor-port.mjs';
import { inspectProjectStoreCore } from '../../scripts/creator-project-store.mjs';

// Registered with the existing project port, not a parallel lifecycle service.
export function createEditorProjectDomain({ resolveRegistration }) {
  if (typeof resolveRegistration !== 'function') throw new TypeError('resolveRegistration is required');
  const registered = profile => {
    const selected = resolveRegistration(editorJson(profile));
    if (!selected || !isDeepStrictEqual(selected.descriptor, profile)) throw Object.assign(new Error('作者工程与已注册编辑声明不一致'), { code: 'EDITOR_IDENTITY' });
    return { descriptor: selected.descriptor, adapter: selected.adapter };
  };
  return Object.freeze({
    create({ profile, ...options }) {
      return createEditorSession({ ...options, ...registered(profile), mode: 'create' });
    },
    open({ profile, ...options }) {
      return createEditorSession({ ...options, ...registered(profile), mode: 'open' });
    },
    inspect({ profile, dataRoot, projectId, io }) {
      const engine = createEditorEngine(registered(profile));
      return inspectProjectStoreCore({ dataRoot, projectId, io, domain: createEditorDomain({ engine }) });
    },
    templateEditorClient: createAuthorEditorPort
  });
}
