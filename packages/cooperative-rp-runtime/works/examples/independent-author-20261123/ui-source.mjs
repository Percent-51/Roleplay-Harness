import { assertRainroomWork, rainroomId } from './work-catalog.mjs';

const root = new URL('../../../../../', import.meta.url);
const paths = [
  'packages/cooperative-rp-runtime/works/examples/independent-author-20261123/document.mjs',
  'packages/cooperative-rp-runtime/works/examples/independent-author-20261123/panel.mjs',
  'packages/cooperative-rp-runtime/works/examples/independent-author-20261123/panel.css',
  'packages/client/runtime-shell/cooperative-work-ui-document-lifecycle.product-0.1-assembly.mjs',
  'packages/client/runtime-shell/cooperative-work-ui-transport.mjs',
  'packages/client/runtime-shell/cooperative-work-ui-frame-bridge.mjs',
  'packages/client/runtime-shell/cooperative-work-ui-consumer.mjs',
  'packages/client/runtime-shell/view-policy.mjs',
  'packages/cooperative-rp-runtime/work-ui-client.mjs',
  'packages/cooperative-rp-runtime/work-ui-read-projection.mjs',
];
export function resolveAuthorUiSource(work) {
  if (work?.id !== rainroomId) return undefined;
  const exact = assertRainroomWork(work);
  return { sourceId: `${exact.id}.inspection-ui@${exact.version}`, surfaceId: 'inspection-panel', title: '雨痕放映室 · 个人检视页',
    modulePath: paths[0], mountExport: 'mountRainroomWorkDocument', sources: paths.map(path => ({ path, file: new URL(path, root).href,
      mime: path.endsWith('.css') ? 'text/css' : 'text/javascript' })) };
}
