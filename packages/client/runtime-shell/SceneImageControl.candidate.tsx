import { useEffect, useState, useSyncExternalStore } from 'react';
import { createConfiguredSceneImagePreview, createSceneImagePreview, EMPTY_SCENE_IMAGE } from './scene-image-preview.mjs';

const readIdle = () => EMPTY_SCENE_IMAGE;
const subscribeIdle = () => () => {};

export function useSceneImagePreview(controller: any, visible: boolean) {
  const [service] = useState(() => createConfiguredSceneImagePreview());
  const [preview, setPreview] = useState<ReturnType<typeof createSceneImagePreview>>();
  useEffect(() => {
    if (!service) return;
    const player = createSceneImagePreview({ controller, service });
    setPreview(player);
    return () => player.dispose();
  }, [controller, service]);
  useEffect(() => { if (!visible) preview?.close(); }, [preview, visible]);
  const view = useSyncExternalStore(preview?.subscribe ?? subscribeIdle, preview?.getSnapshot ?? readIdle, readIdle);
  return { preview, view, runtimeIds: service?.runtimeIds, visible };
}

export function SceneImageControl({ scene, play, message, blocked }: any) {
  const { preview, view, runtimeIds, visible } = scene;
  if (!visible || !preview || !runtimeIds?.includes(play.runtimeId) || message.role !== 'assistant') return null;
  const binding = view.binding;
  const selected = binding?.messageId === message.messageId && ['runtimeId', 'workId', 'sessionId', 'revision'].every(key => binding[key] === play[key]);
  if (!selected || view.status === 'error') return <div>
    <button className="mrs-quiet" type="button" disabled={blocked || play.generation.state !== 'idle'}
      onClick={() => preview.prepare(message.messageId)}>生成场景图</button>
    {selected && view.error && <p role="alert">{view.error.message}</p>}
  </div>;
  if (view.status === 'confirming') return <div role="group" aria-label="确认场景图预览">
    <p>使用这条回复生成本机模拟预览。正文不会发到外部，也不会计费。</p>
    <button type="button" className="mrs-primary" disabled={blocked || play.generation.state !== 'idle'}
      onClick={event => { if (event.nativeEvent.isTrusted) void preview.confirm(binding); }}>确认预览</button>
    <button type="button" className="mrs-quiet" onClick={() => preview.close()}>取消</button>
  </div>;
  if (view.status === 'loading') return <div>
    <p role="status">正在准备场景图…</p>
    <button type="button" className="mrs-quiet" onClick={() => preview.close()}>取消场景图</button>
  </div>;
  return <div>
    <img src={view.url} alt="所选剧情的模拟场景图" style={{ display: 'block', maxWidth: '100%' }}
      onError={() => preview.previewFailed(view.url)} />
    <button type="button" className="mrs-quiet" onClick={() => preview.close()}>关闭预览</button>
  </div>;
}
