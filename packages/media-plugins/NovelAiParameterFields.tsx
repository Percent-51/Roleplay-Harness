import type { ChangeEvent } from 'react';
import { novelAiModels, novelAiSamplers } from './novelai-catalog.mjs';
import type { NovelAiPromptValue } from './NovelAiPromptFields.tsx';

export type NovelAiParameterValue = {
  model: string; steps: number | ''; sampler: string; scale: number | '';
  negativePrompt: string; seed: number | ''; ucPreset: number | ''; cfgRescale: number | '';
  promptPreset?: NovelAiPromptValue;
};

/** Shared by the settings preview and the actual message-generation action. */
export function NovelAiParameterFields({ id, value, disabled = false, onChange }: {
  id: string; value: NovelAiParameterValue; disabled?: boolean;
  onChange: (value: NovelAiParameterValue) => void;
}) {
  const set = (key: keyof NovelAiParameterValue) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    onChange({ ...value, [key]: ['steps', 'scale', 'seed', 'ucPreset', 'cfgRescale'].includes(key)
      ? event.target.value === '' ? '' : Number(event.target.value) : event.target.value });
  return <>
    <div className="form-field"><label className="form-label" htmlFor={`${id}-nai-model`}>NovelAI 模型</label>
      <select className="form-select" id={`${id}-nai-model`} value={value.model} disabled={disabled}
        onChange={set('model')}>{novelAiModels.map(row => <option key={row.model} value={row.model}>{row.label} · {row.billing}</option>)}</select>
      <span className="form-hint">4.5 的免费额度与尺寸、账户有关；5 代需要付费额度。以实际服务返回为准。</span></div>
    <div className="od-row">
      <label className="form-label" htmlFor={`${id}-nai-steps`}>步数 <input className="form-input" id={`${id}-nai-steps`} type="number" min="1" max="50" required value={value.steps} disabled={disabled} onChange={set('steps')} /></label>
      <label className="form-label" htmlFor={`${id}-nai-scale`}>CFG <input className="form-input" id={`${id}-nai-scale`} type="number" min="0" max="20" step="0.1" required value={value.scale} disabled={disabled} onChange={set('scale')} /></label>
      <label className="form-label" htmlFor={`${id}-nai-seed`}>种子（-1 随机） <input className="form-input" id={`${id}-nai-seed`} type="number" min="-1" max="4294967295" step="1" required value={value.seed} disabled={disabled} onChange={set('seed')} /></label>
    </div>
    <div className="od-row">
      <label className="form-label" htmlFor={`${id}-nai-sampler`}>采样器 <select className="form-select" id={`${id}-nai-sampler`} value={value.sampler} disabled={disabled}
        onChange={set('sampler')}>{novelAiSamplers.map(sampler => <option key={sampler}>{sampler}</option>)}</select></label>
      <label className="form-label" htmlFor={`${id}-nai-uc`}>质量预设 <select className="form-select" id={`${id}-nai-uc`} value={value.ucPreset} disabled={disabled}
        onChange={set('ucPreset')}>{[0, 1, 2, 3].map(preset => <option key={preset} value={preset}>{preset}{preset === 3 ? '（仅自定义负面词）' : ''}</option>)}</select></label>
      <label className="form-label" htmlFor={`${id}-nai-rescale`}>CFG Rescale <input className="form-input" id={`${id}-nai-rescale`} type="number" min="0" max="1" step="0.01" required value={value.cfgRescale} disabled={disabled} onChange={set('cfgRescale')} /></label>
    </div>
    <div className="form-field"><label className="form-label" htmlFor={`${id}-nai-negative`}>负面提示词</label>
      <textarea className="form-textarea" id={`${id}-nai-negative`} rows={2} value={value.negativePrompt} disabled={disabled} onChange={set('negativePrompt')} /></div>
  </>;
}
