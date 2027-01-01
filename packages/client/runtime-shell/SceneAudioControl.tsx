import { useEffect, useId, useMemo, useState } from 'react';
import { createSceneAudioPlayer } from '../../audio-scene-plugin/player.mjs';

type Binding = { runtimeId: string; workId: string; sessionId: string; revision: string; messageId: string };
type SceneAudioService = { read(): Promise<{ sceneAudio: 'on' | 'off' }>; setFlag(input: { sceneAudio: 'on' | 'off' }): Promise<{ sceneAudio: 'on' | 'off' }>;
  select(input: Binding & { previousTrackId?: string }): Promise<any>; asset(input: { trackId: string }): Promise<any> };

/** 冻结期间独立交付；解冻后只嵌入已有消息动作区，继承现有表单和按钮样式。 */
export function SceneAudioControl({ service, binding }: { service: SceneAudioService; binding?: Binding }) {
  const id = useId(), player = useMemo(() => createSceneAudioPlayer({ service }), [service]);
  const [enabled, setEnabled] = useState(false), [busy, setBusy] = useState(false);
  const [state, setState] = useState(player.getSnapshot()), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const unsubscribe = player.subscribe(() => { if (live) setState(player.getSnapshot()); });
    service.read().then(next => { if (live) setEnabled(next.sceneAudio === 'on'); }, reason => { if (live) setError(reason.message); });
    return () => { live = false; unsubscribe(); player.dispose(); };
  }, [player, service]);
  useEffect(() => {
    if (enabled && binding) void player.update(binding);
    else player.stop();
  }, [player, enabled, binding?.runtimeId, binding?.workId, binding?.sessionId, binding?.revision, binding?.messageId]);
  const toggle = async (on: boolean) => {
    setBusy(true); setError('');
    try { await player.setFlag(on ? 'on' : 'off'); setEnabled(on); }
    catch (reason: any) { setError(reason.message); }
    finally { setBusy(false); }
  };
  return <div aria-label="场景配乐与音效">
    <label className="form-label"><input type="checkbox" checked={enabled} disabled={busy}
      onChange={event => { void toggle(event.target.checked); }} /> 场景配乐与音效</label>
    {enabled && <>
      <button className="btn small" type="button" disabled={!binding || busy || state.status === 'selecting'}
        onClick={() => { void player.replay(); }}>播放</button>
      <label className="form-label"><input type="checkbox" checked={state.muted}
        onChange={event => player.setLevels({ muted: event.target.checked })} /> 静音</label>
      <label className="form-label" htmlFor={`${id}-bgm`}>BGM 音量</label>
      <input id={`${id}-bgm`} type="range" min="0" max="1" step="0.01" value={state.bgmVolume}
        onChange={event => player.setLevels({ bgmVolume: Number(event.target.value) })} />
      <label className="form-label" htmlFor={`${id}-sfx`}>音效音量</label>
      <input id={`${id}-sfx`} type="range" min="0" max="1" step="0.01" value={state.sfxVolume}
        onChange={event => player.setLevels({ sfxVolume: Number(event.target.value) })} />
      {state.description && <p className="form-hint" role="status">{state.description} {state.track?.name}</p>}
      {state.status === 'selecting' && <p className="form-hint" role="status">正在按本回合正文选曲…</p>}
    </>}
    {(error || state.error) && <p role="alert">{error || state.error?.message}</p>}
  </div>;
}
