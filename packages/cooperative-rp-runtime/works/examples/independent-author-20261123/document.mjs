import { mountCooperativeWorkDocumentLifecycle } from '../../../../client/runtime-shell/cooperative-work-ui-document-lifecycle.product-0.1-assembly.mjs';
import { mountRainroomPanel } from './panel.mjs';

const sameBinding = (a, b) => a && Object.keys(a).length === 4 && ['workId', 'workVersion', 'instanceId', 'surfaceId'].every(key => a[key] === b[key]);
export function mountRainroomWorkDocument(options) {
  const element = options.window.document.getElementById('author-program-resource');
  if (!element) throw Object.assign(new Error('受信检视页资源信息缺失。'), { code: 'WORK_UI_RESOURCE_UNAVAILABLE' });
  const payload = JSON.parse(element.textContent);
  if (!sameBinding(payload.descriptor?.binding, options.binding) || !sameBinding(payload.recovery?.binding, options.binding))
    throw Object.assign(new Error('文档与受信恢复信息不属于同一检视页。'), { code: 'WORK_UI_BINDING_MISMATCH' });
  return mountCooperativeWorkDocumentLifecycle(options, args => {
    if (['actions', 'views'].some(key => JSON.stringify(args.surface[key]) !== JSON.stringify(payload.descriptor[key])))
      throw Object.assign(new Error('真实describe与受信资源声明不一致。'), { code: 'WORK_UI_DESCRIPTOR_INVALID' });
    return mountRainroomPanel({ ...args, recovery: payload.recovery });
  });
}
