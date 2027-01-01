import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { novelAiDefaults } from '../../media-plugins/novelai-catalog.mjs';
import { NovelAiParameterFields } from '../../media-plugins/NovelAiParameterFields.tsx';
import { NovelAiPromptFields } from '../../media-plugins/NovelAiPromptFields.tsx';
import type { NovelAiParameterValue } from '../../media-plugins/NovelAiParameterFields.tsx';
import { imageStylePresets } from '../../media-plugins/image-prompt-styles.mjs';

const imageStyleLabels = { natural: '自然', photorealistic: '写实', anime: '日系动画', impasto: '厚涂', watercolor: '水彩' } as const;

type Kind = 'image' | 'tts';
type Row = { kind: Kind; provider: string; endpoint: string; model: string; voice?: string;
  keyState: 'configured' | 'unconfigured'; credentialRetention: 'process' | 'machine'; novelAiParameters?: NovelAiParameterValue };
type NovelAiPreset = { presetId: string; name: string; parameters: NovelAiParameterValue };
type Snapshot = { mediaPlugins: 'on' | 'off'; imagePromptMode: 'on' | 'off'; imageStyle: string;
  providers: Row[]; credentialRetentionOptions: string[]; novelAiPresets?: NovelAiPreset[] };
type Attachment = { kind: 'image' | 'audio'; url: string };
export type MediaSettingsService = {
  readSettings(): Promise<Snapshot>;
  saveProvider(input: { kind: Kind; provider: string; endpoint: string; model: string; voice?: string; key?: string; retention: string; novelAiParameters?: NovelAiParameterValue }): Promise<Snapshot>;
  saveNovelAiPreset(input: { name: string; parameters: NovelAiParameterValue }): Promise<Snapshot>;
  saveImagePromptOptions(input: { imagePromptMode: 'on' | 'off'; imageStyle: string }): Promise<Snapshot>;
  clearKey(input: { kind: Kind }): Promise<Snapshot>;
  setFlag(input: { mediaPlugins: 'on' | 'off' }): Promise<{ mediaPlugins: 'on' | 'off' }>;
  preview(input: { kind: Kind; text: string; novelAiParameters?: NovelAiParameterValue }): Promise<{ status: string; attachment?: Attachment; error?: { code: string; message: string } }>;
};
const defaults = {
  image: {
    'openai-compatible': { label: 'OpenAI 兼容 Images', endpoint: 'https://api.openai.com/v1', model: 'gpt-image-1' },
    novelai: { label: 'NovelAI', endpoint: 'https://image.novelai.net', model: 'nai-diffusion-4-5-full' },
    'novelai-proxy': { label: 'NovelAI 代理', endpoint: 'https://api.cunzaijiang.cn/v1', model: 'nai-diffusion-4-5-full' },
    'gpt-image': { label: 'GPT Image', endpoint: 'https://xinyue.mom/v1', model: 'gpt-image-2.5' },
    custom: { label: '通用图片 endpoint', endpoint: '', model: '' },
  },
  tts: {
    'openai-compatible': { label: 'OpenAI 兼容 TTS', endpoint: 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy' },
    siliconflow: { label: 'SiliconFlow 硅基流动', endpoint: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/CosyVoice2-0.5B', voice: 'FunAudioLLM/CosyVoice2-0.5B:anna' },
  },
};

export function MediaProviderSettings({ service }: { service: MediaSettingsService }) {
  const id = useId();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [kind, setKind] = useState<Kind>('image');
  const [provider, setProvider] = useState('openai-compatible');
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [voice, setVoice] = useState('');
  const [key, setKey] = useState('');
  const [retention, setRetention] = useState('process');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [text, setText] = useState('雨后的街道，柔和灯光。');
  const [attachment, setAttachment] = useState<Attachment>();
  const [novelParameters, setNovelParameters] = useState<NovelAiParameterValue>({ ...novelAiDefaults });
  const [presetId, setPresetId] = useState('');
  const [presetName, setPresetName] = useState('');
  const [providerDirty, setProviderDirty] = useState(false);
  const apply = (next: Snapshot, nextKind: Kind) => {
    const row = next.providers.find(row => row.kind === nextKind)!;
    const preset = (defaults[nextKind] as Record<string, { endpoint: string; model: string; voice?: string }>)[row.provider];
    setSnapshot(next); setProvider(row.provider); setEndpoint(row.endpoint || preset.endpoint);
    setModel(row.model || preset.model); setVoice(row.voice || preset.voice || ''); setKey(''); setRetention(row.credentialRetention);
    setNovelParameters({ ...novelAiDefaults, ...row.novelAiParameters, model: row.model || preset.model }); setPresetId(''); setPresetName(''); setProviderDirty(false);
  };
  useEffect(() => {
    let active = true;
    service.readSettings().then(next => { if (active) apply(next, 'image'); }, error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [service]);
  const saved = snapshot?.providers.find(row => row.kind === kind);
  const dirty = !saved || saved.provider !== provider || saved.endpoint !== endpoint || saved.model !== model
    || kind === 'tts' && saved.voice !== voice || !!key || providerDirty
    || kind === 'image' && ['novelai', 'novelai-proxy'].includes(provider)
      && JSON.stringify(saved?.novelAiParameters ?? novelAiDefaults) !== JSON.stringify(novelParameters);
  const operation = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (error: any) { setError(error.message); } finally { setBusy(false); }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void operation(async () => {
      const next = await service.saveProvider({ kind, provider, endpoint, model, ...(kind === 'tts' ? { voice } : {}),
        ...(kind === 'image' && ['novelai', 'novelai-proxy'].includes(provider) ? { novelAiParameters: novelParameters } : {}),
        ...(key ? { key } : {}), retention });
      apply(next, kind); setNotice('配置已保存。');
    });
  };
  const test = () => void operation(async () => {
    setAttachment(undefined);
    const result = await service.preview({ kind, text,
      ...(kind === 'image' && ['novelai', 'novelai-proxy'].includes(provider) ? { novelAiParameters: novelParameters } : {}) });
    if (result.error) setError(`${result.error.message}（${result.error.code}）`);
    else if (result.attachment) { setAttachment(result.attachment); setNotice(kind === 'image' ? '图片已生成。' : '语音已生成。'); }
    else setNotice('媒体插件已关闭，未发送请求。');
  });
  return <section className="clean-panel od-stack" aria-label="配图与语音服务">
    <h3>配图与语音</h3>
    <label className="form-label"><input type="checkbox" checked={snapshot?.mediaPlugins === 'on'} disabled={busy || !snapshot}
      onChange={event => { const mediaPlugins = event.target.checked ? 'on' : 'off'; void operation(async () => {
        await service.setFlag({ mediaPlugins }); setSnapshot(current => current ? { ...current, mediaPlugins } : current);
        if (mediaPlugins === 'off') setAttachment(undefined);
      }); }} /> 开启媒体插件</label>
    <p className="form-hint">默认关闭。服务失败时保留原正文；每次测试会向已保存服务发送一次请求。</p>
    <fieldset className="od-stack" disabled={busy || !snapshot}>
      <legend>本楼配图提示词</legend>
      <label className="form-label"><input type="checkbox" checked={snapshot?.imagePromptMode === 'on'} onChange={event => {
        const imagePromptMode = event.target.checked ? 'on' : 'off';
        void operation(async () => { apply(await service.saveImagePromptOptions({ imagePromptMode, imageStyle: snapshot!.imageStyle }), kind); setNotice('配图提示词设置已保存。'); });
      }} /> 先写画面提示词，再生图</label>
      <p className="form-hint">先在「展开进阶分槽位」为辅助模型单独选择低价文本模型；此步骤不继承主模型。未配置或生成失败时按本楼正文配图。</p>
      <label className="form-label" htmlFor={`${id}-image-style`}>风格预设 <select className="form-select" id={`${id}-image-style`}
        value={snapshot?.imageStyle ?? 'natural'} disabled={busy || !snapshot || snapshot.imagePromptMode !== 'on'} onChange={event => {
          const imageStyle = event.target.value;
          void operation(async () => { apply(await service.saveImagePromptOptions({ imagePromptMode: 'on', imageStyle }), kind); setNotice('画面风格已保存。'); });
        }}>{Object.keys(imageStylePresets).map(value => <option key={value} value={value}>
          {imageStyleLabels[value as keyof typeof imageStyleLabels]}</option>)}</select></label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <form onSubmit={save} className="od-stack">
      <div className="form-field"><label className="form-label" htmlFor={`${id}-kind`}>媒体类型</label>
        <select className="form-select" id={`${id}-kind`} value={kind} disabled={busy || !snapshot} onChange={event => {
          const nextKind = event.target.value as Kind; setKind(nextKind); apply(snapshot!, nextKind);
          setAttachment(undefined); setError(''); setNotice(''); setText(nextKind === 'image' ? '雨后的街道，柔和灯光。' : '你好，今天的故事从这里开始。');
        }}><option value="image">图片</option><option value="tts">语音</option></select></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-provider`}>服务商</label>
        <select className="form-select" id={`${id}-provider`} value={provider} disabled={busy || !snapshot} onChange={event => {
          const name = event.target.value, preset = (defaults[kind] as Record<string, { endpoint: string; model: string; voice?: string }>)[name];
          setProvider(name); setEndpoint(preset.endpoint); setModel(preset.model); setVoice(preset.voice || ''); setKey(''); setRetention('process'); setAttachment(undefined);
          setNovelParameters({ ...novelAiDefaults, model: preset.model }); setProviderDirty(true);
        }}>{Object.entries(defaults[kind]).map(([name, row]) => <option key={name} value={name}>{row.label}</option>)}</select></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-endpoint`}>接口地址 (Endpoint)</label>
        <input className="form-input" id={`${id}-endpoint`} type="url" required autoComplete="off" value={endpoint} disabled={busy || !snapshot} onChange={event => setEndpoint(event.target.value)} />
        <span className="form-hint">{provider === 'custom' ? '填写完整图片操作 URL，采用 OpenAI images JSON 协议。' : '填写服务根地址，保留服务需要的 /v1；不要附加生成路径。'}</span></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-model`}>模型 ID</label>
        <input className="form-input" id={`${id}-model`} required value={model} disabled={busy || !snapshot} onChange={event => setModel(event.target.value)} />
        {kind === 'image' && ['novelai', 'novelai-proxy'].includes(provider)
          && <span className="form-hint">NovelAI 只接受英文提示词；中文提示词会被服务拒绝。</span>}</div>
      {kind === 'tts' && <div className="form-field"><label className="form-label" htmlFor={`${id}-voice`}>音色 ID</label>
        <input className="form-input" id={`${id}-voice`} required value={voice} disabled={busy} onChange={event => setVoice(event.target.value)} /></div>}
      <div className="form-field"><label className="form-label" htmlFor={`${id}-key`}>API Key</label>
        <span className="form-hint">{saved?.provider === provider && saved.keyState === 'configured' ? '已有宿主凭据；留空保留。' : '未配置。请填写此服务的密钥。'}</span>
        <input className="form-input" id={`${id}-key`} type="password" autoComplete="new-password" value={key} disabled={busy || !snapshot} onChange={event => setKey(event.target.value)} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-retention`}>新密钥保留方式</label>
        <select className="form-select" id={`${id}-retention`} value={retention} disabled={busy || !key} onChange={event => setRetention(event.target.value)}>
          <option value="process">仅本次运行</option>{snapshot?.credentialRetentionOptions.includes('machine') && <option value="machine">记住这台机器（Windows 系统凭据）</option>}
        </select></div>
      <div className="od-row">
        <button type="submit" className="btn-primary" disabled={busy || !snapshot || !dirty}>保存媒体配置</button>
        {saved?.provider === provider && saved.keyState === 'configured' && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void operation(async () => {
          apply(await service.clearKey({ kind }), kind); setNotice('此服务的宿主凭据已清除。');
        })}>清除密钥</button>}
      </div>
    </form>
    {kind === 'image' && ['novelai', 'novelai-proxy'].includes(provider) && <section className="od-stack" aria-label="NovelAI 生成参数">
      <h3>NovelAI 生成参数</h3>
      <div className="od-row"><label className="form-label" htmlFor={`${id}-preset`}>已保存预设 <select className="form-select" id={`${id}-preset`} value={presetId} disabled={busy}
        onChange={event => { const id = event.target.value; setPresetId(id); const preset = snapshot?.novelAiPresets?.find(row => row.presetId === id);
          if (preset) { setNovelParameters({ ...preset.parameters }); setModel(preset.parameters.model); setPresetName(preset.name); setNotice(`已载入「${preset.name}」，保存媒体配置后用于生图。`); } }}>
        <option value="">选择预设</option>{snapshot?.novelAiPresets?.map(row => <option key={row.presetId} value={row.presetId}>{row.name}</option>)}
      </select></label><label className="form-label" htmlFor={`${id}-preset-name`}>预设名称 <input className="form-input" id={`${id}-preset-name`} value={presetName} disabled={busy} placeholder="例如：快速、精细" onChange={event => setPresetName(event.target.value)} /></label>
      <button type="button" className="btn-secondary" disabled={busy || !presetName.trim()} onClick={() => void operation(async () => {
        const name = presetName.trim();
        const next = await service.saveNovelAiPreset({ name, parameters: novelParameters });
        setSnapshot(next); setPresetId(next.novelAiPresets?.find(row => row.name === name)?.presetId ?? ''); setNotice('预设已保存，可在消息配图中复用。');
      })}>保存当前为预设</button></div>
      <NovelAiParameterFields id={id} value={novelParameters} disabled={busy} onChange={value => { setNovelParameters(value); setModel(value.model); }} />
      <NovelAiPromptFields id={id} value={novelParameters.promptPreset} disabled={busy}
        onChange={promptPreset => setNovelParameters(current => ({ ...current, promptPreset }))} />
      {dirty && <p className="form-hint">参数已调整；点击上方「保存媒体配置」后用于测试和消息配图。</p>}
    </section>}
    <div className="form-field"><label className="form-label" htmlFor={`${id}-text`}>{kind === 'image' ? '测试图片提示词' : '测试朗读文本'}</label>
      <textarea className="form-textarea" id={`${id}-text`} rows={3} value={text} disabled={busy} onChange={event => setText(event.target.value)} /></div>
    {dirty && <p className="form-hint">先保存媒体配置，再测试连接。</p>}
    <div className="od-row"><button type="button" className="btn-secondary" disabled={busy || dirty || snapshot?.mediaPlugins !== 'on' || !text.trim()} onClick={test}>
      {busy ? '正在处理…' : kind === 'image' ? '生成测试图片' : '生成测试语音'}</button></div>
    {attachment?.kind === 'image' && <img src={attachment.url} alt="服务生成的测试图片" style={{ maxWidth: '100%', height: 'auto' }} />}
    {attachment?.kind === 'audio' && <audio controls preload="none" src={attachment.url} aria-label="服务生成的测试语音" />}
  </section>;
}
