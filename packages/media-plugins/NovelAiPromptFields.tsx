import { novelAiArtistPresets, novelAiPromptDefaults, novelAiQualityPresets } from './novelai-prompt-presets.mjs';

export type NovelAiPromptValue = {
  enabled: 'on' | 'off'; artistPreset: string; positivePrefix: string; negativePrefix: string;
  quality: 'off' | 'standard' | 'high' | 'ultra';
};

/** Compact mode adds only selections to the existing message controls. */
export function NovelAiPromptFields({ id, value, disabled = false, compact = false, onChange }: {
  id: string; value?: NovelAiPromptValue; disabled?: boolean; compact?: boolean;
  onChange: (value: NovelAiPromptValue) => void;
}) {
  const preset: NovelAiPromptValue = value ?? novelAiPromptDefaults;
  const inactive = disabled || preset.enabled !== 'on';
  return <>
    <label className="form-label"><input type="checkbox" id={`${id}-nai-prefix-enabled`} checked={preset.enabled === 'on'} disabled={disabled}
      onChange={event => onChange({ ...preset, enabled: event.target.checked ? 'on' : 'off' })} /> 使用画师串 / 质量前缀</label>
    <label className="form-label" htmlFor={`${id}-nai-artist`}>画师串 <select className="form-select" id={`${id}-nai-artist`}
      value={preset.artistPreset} disabled={inactive} onChange={event => {
        const artistPreset = event.target.value;
        const selected = novelAiArtistPresets.find(row => row.presetId === artistPreset);
        onChange({ ...preset, artistPreset, ...(selected ? { positivePrefix: selected.positivePrefix, negativePrefix: selected.negativePrefix } : {}) });
      }}>{novelAiArtistPresets.map(row => <option key={row.presetId} value={row.presetId}>{row.label}</option>)}
      <option value="custom">自定义</option></select></label>
    <label className="form-label" htmlFor={`${id}-nai-quality`}>质量前缀 <select className="form-select" id={`${id}-nai-quality`}
      value={preset.quality} disabled={inactive} onChange={event => onChange({ ...preset, quality: event.target.value as NovelAiPromptValue['quality'] })}>
      {novelAiQualityPresets.map(row => <option key={row.quality} value={row.quality}>{row.label}</option>)}</select></label>
    {!compact && <>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-nai-positive-prefix`}>正面前缀</label>
        <textarea className="form-textarea" id={`${id}-nai-positive-prefix`} rows={4} value={preset.positivePrefix} disabled={inactive}
          onChange={event => onChange({ ...preset, artistPreset: 'custom', positivePrefix: event.target.value })} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-nai-negative-prefix`}>风格负面词</label>
        <textarea className="form-textarea" id={`${id}-nai-negative-prefix`} rows={2} value={preset.negativePrefix} disabled={inactive}
          onChange={event => onChange({ ...preset, artistPreset: 'custom', negativePrefix: event.target.value })} /></div>
      <p className="form-hint">权重文本原样拼接：1.2::soft lighting::、[[[soft lighting]]]、{'{{soft lighting}}'}。修改后可用上方「保存当前为预设」另存。</p>
    </>}
  </>;
}
