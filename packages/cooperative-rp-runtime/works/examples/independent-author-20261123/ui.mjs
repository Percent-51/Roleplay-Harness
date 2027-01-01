import { createWorkUiClient } from '../../../work-ui-client.mjs';
import { createWorkUiReadProjection } from '../../../work-ui-read-projection.mjs';

export function createRainroomUi(surface) {
  const client = createWorkUiClient(surface);
  const display = createWorkUiReadProjection({ client, viewId: 'inspection', project: data => ({
    扫描件: data.frames, 已核顺序: data.checkedOrder, 缺号: data.missingEdgeNumbers, 个人固定笔记: data.pinnedNote,
  }) });
  return { client, display };
}
