import { createWorkUiClient } from '../../../work-ui-client.mjs';
import { createWorkUiReadProjection } from '../../../work-ui-read-projection.mjs';

// 此处只接状态与动作，HTML/模板/正则仍由原认证客户端挂载。
export function createAssemblyUi(surface) {
  const client = createWorkUiClient(surface);
  const display = createWorkUiReadProjection({ client, viewId: 'inventory', project: data => ({
    剩余零件: data.parts, 已组装组件: data.components, 配方: data.recipes,
  }) });
  return { client, display };
}
