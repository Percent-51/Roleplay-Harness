import { useEffect, useId, useState } from 'react';
import { novelAiDefaults } from '../../media-plugins/novelai-catalog.mjs';
import { NovelAiParameterFields } from '../../media-plugins/NovelAiParameterFields.tsx';
import { NovelAiPromptFields } from '../../media-plugins/NovelAiPromptFields.tsx';
import type { NovelAiParameterValue } from '../../media-plugins/NovelAiParameterFields.tsx';

export type TurnMediaSelection = { kind: 'image'; count: number; resolution: '1K' | '2K'; aspectRatio: string; novelAiParameters?: NovelAiParameterValue }
  | { kind: 'tts'; scope: 'full' | 'dialogue-inner' };
type MediaConfiguration = { provider: string; model: string; novelAiParameters?: NovelAiParameterValue };
type NovelAiPreset = { presetId: string; name: string; parameters: NovelAiParameterValue };
type Result = { status: string; attachments?: unknown[]; promptFallback?: boolean; promptNotice?: string; error?: { code: string; message: string } };

/** The host reads the chosen message; no transcript or free-form prompt crosses this control. */
export function MessageMediaActions({ blocked = false, onGenerate, mediaConfiguration, novelAiPresets }: {
  blocked?: boolean; onGenerate: (selection: TurnMediaSelection) => Promise<Result>;
  mediaConfiguration?: MediaConfiguration; novelAiPresets?: NovelAiPreset[];
}) {
  const id = useId();
  const [kind, setKind] = useState<'image' | 'tts' | null>(null);
  const [count, setCount] = useState(1);
  const [resolution, setResolution] = useState<'1K' | '2K'>('1K');
  const [aspectRatio, setAspectRatio] = useState('1:1');
  const [scope, setScope] = useState<'full' | 'dialogue-inner'>('full');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const isNovelAi = ['novelai', 'novelai-proxy'].includes(mediaConfiguration?.provider ?? '');
  const initialParameters = { ...novelAiDefaults, ...mediaConfiguration?.novelAiParameters, model: mediaConfiguration?.model ?? novelAiDefaults.model };
  const [novelParameters, setNovelParameters] = useState<NovelAiParameterValue>(initialParameters);
  const [presetId, setPresetId] = useState('');
  useEffect(() => {
    if (!kind) setNovelParameters({ ...novelAiDefaults, ...mediaConfiguration?.novelAiParameters,
      model: mediaConfiguration?.model ?? novelAiDefaults.model });
  }, [mediaConfiguration]);
  const choose = (next: 'image' | 'tts') => { setKind(kind === next ? null : next); setError(''); setNotice(''); };
  const generate = async () => {
    if (!kind) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await onGenerate(kind === 'image' ? { kind, count, resolution, aspectRatio, ...(isNovelAi ? { novelAiParameters: novelParameters } : {}) } : { kind, scope });
      if (result.error) setError(result.error.message);
      else if (result.status === 'attached') setNotice(kind === 'image'
        ? `${result.attachments?.length ?? count} 张图片已挂在本楼附件。${result.promptNotice ?? ''}` : '语音已挂在本楼附件。');
      else setError('媒体插件未开启，请到设置 → 模型 → 配图与语音开启。');
    } catch (error: any) { setError(error.message); }
    finally { setBusy(false); }
  };
  return <>
    <button type="button" className="msg-micro-btn" data-action="image-msg" disabled={blocked || busy}
      aria-expanded={kind === 'image'} aria-controls={`${id}-choices`} onClick={() => choose('image')}>配图</button>
    <button type="button" className="msg-micro-btn" data-action="tts-msg" disabled={blocked || busy}
      aria-expanded={kind === 'tts'} aria-controls={`${id}-choices`} onClick={() => choose('tts')}>朗读</button>
    {kind && <div id={`${id}-choices`} className="message-media-choices" role="group" aria-label={kind === 'image' ? '本楼配图参数' : '本楼朗读范围'}>
      {kind === 'image' ? <>
        {isNovelAi && <NovelAiParameterFields id={id} value={novelParameters} disabled={busy} onChange={setNovelParameters} />}
        {isNovelAi && <NovelAiPromptFields id={id} value={novelParameters.promptPreset} disabled={busy} compact
          onChange={promptPreset => setNovelParameters(current => ({ ...current, promptPreset }))} />}
        {isNovelAi && <label className="form-label" htmlFor={`${id}-preset`}>复用预设 <select className="form-select" id={`${id}-preset`} value={presetId} disabled={busy}
          onChange={event => { const id = event.target.value; setPresetId(id); const preset = novelAiPresets?.find(row => row.presetId === id); if (preset) setNovelParameters({ ...preset.parameters }); }}>
          <option value="">当前参数</option>{novelAiPresets?.map(row => <option key={row.presetId} value={row.presetId}>{row.name}</option>)}
        </select></label>}
        <label className="form-label" htmlFor={`${id}-count`}>张数 <select className="form-input" id={`${id}-count`} value={count} disabled={busy}
          onChange={event => setCount(Number(event.target.value))}>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{value} 张</option>)}</select></label>
        <label className="form-label" htmlFor={`${id}-resolution`}>清晰度 <select className="form-input" id={`${id}-resolution`} value={resolution} disabled={busy}
          onChange={event => setResolution(event.target.value as '1K' | '2K')}><option>1K</option><option>2K</option></select></label>
        <label className="form-label" htmlFor={`${id}-ratio`}>比例 <select className="form-input" id={`${id}-ratio`} value={aspectRatio} disabled={busy}
          onChange={event => setAspectRatio(event.target.value)}>{['1:1', '16:9', '9:16', '4:3', '3:4'].map(value => <option key={value}>{value}</option>)}</select></label>
      </> : <label className="form-label" htmlFor={`${id}-scope`}>朗读范围 <select className="form-input" id={`${id}-scope`} value={scope} disabled={busy}
        onChange={event => setScope(event.target.value as typeof scope)}><option value="full">全文朗读</option><option value="dialogue-inner">读对话 + 心里话</option></select></label>}
      <button type="button" className="msg-micro-btn" data-action="generate-turn-media" disabled={blocked || busy} onClick={() => void generate()}>
        {busy ? '正在生成…' : kind === 'image' ? '按本楼画面生成图片' : '生成本楼语音'}</button>
      <button type="button" className="msg-micro-btn" disabled={busy} onClick={() => setKind(null)}>收起</button>
      {kind === 'tts' && <span className="form-hint">读对话 + 心里话：按原文顺序读引号内对白，以及括号、斜体或心理/内白标记内的心理活动。</span>}
      {notice && <span role="status">{notice}</span>}{error && <span role="alert">{error}</span>}
    </div>}
  </>;
}
