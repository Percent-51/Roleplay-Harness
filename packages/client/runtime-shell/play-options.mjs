import { normalizeLwPreset, DEFAULT_LW_TUNING } from '../../cooperative-rp-runtime/team-engine/presets.mjs';
import { registerModalSurface } from './modal-surface.mjs';

export const atTurnOptions = [
  { key: 'actionSuggestions', defaultValue: true, label: '平台行动建议', hint: '每轮结算生成下一步建议；卡片自带可用行动面板时默认免生成。' },
  { key: 'sceneTimeCues', label: '叙事时间提示', hint: '按作品规则写出时间流逝，不按楼数自动快进。' },
  { key: 'earlyHistory', label: '提前准备长局摘要', hint: '可能增加模型调用和费用。关闭后仍会在达到阈值时正常压缩。' },
  { key: 'stableWriterPrefix', label: '稳定主笔提示顺序（实验）', hint: '仅调整兼容卡的提示顺序，缓存收益取决于模型服务。' },
];

export function atTurnOptionValue(atConfig, option) {
  if (typeof atConfig?.[option.key] === 'boolean') return atConfig[option.key];
  if (typeof option.defaultValue === 'boolean' && typeof atConfig?.sceneTimeCues === 'boolean') {
    return option.defaultValue;
  }
  return undefined;
}

export async function saveAtOptions(api, tuning, previous, expectedRevision) {
  const defaults = new Map(atTurnOptions.filter(o => typeof o.defaultValue === 'boolean').map(o => [o.key, o.defaultValue]));
  const previousValue = key => previous?.[key] !== undefined ? previous[key] : defaults.get(key);
  const changes = Object.fromEntries(Object.entries(tuning).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(previousValue(key))));
  const saved = await api.engineConfig.saveAtTuning({ tuning: changes, expectedRevision });
  if (!Number.isSafeInteger(saved?.revision) || saved.revision !== expectedRevision + 1 || !saved.tuning || atTurnOptions.some(({ key }) =>
    Object.hasOwn(changes, key) && saved.tuning[key] !== changes[key])) {
    throw new Error('未收到 AT 设置的保存回执，请重新读取后核对。');
  }
  return saved;
}

export const lwRuleChoices = [
  { id: 'living', label: '自主世界', hint: '人物按自身利益回应，按作品日程行动，后台整理记忆。' },
  { id: 'classic', label: '经典', hint: '沿用旧版世界规则，不启用自主日程和后台反思。' },
];

export const lwTiers = { auto: '自动', fast: '轻快', standard: '标准', deep: '深度' };
export const lwTierHelp = '轻快可省去日常闲聊的裁决，标准至少由判官核对，深度会补查相关规则。交易和重要选择不会因轻快而跳过裁决。';

export function activeLwPreset(presets) {
  if (!presets?.activeId) return null;
  return [...(presets.entries ?? []), ...(presets.builtins ?? [])].find(p => p.id === presets.activeId);
}

// Only edit the active preset. A work with no preset keeps its own length and writing instructions.
export function lwForm(presets) {
  const active = activeLwPreset(presets);
  const spec = active?.writingPreset?.specification;
  return { gmTone: 'balanced', roles: {}, skills: [], ...structuredClone(active),
    tuning: { ...DEFAULT_LW_TUNING, ...active?.tuning },
    writingGuide: spec?.guide ?? '', writingStyle: spec?.style ?? '', writingTargetLength: spec?.targetLength?.target ?? null };
}

export function lwPresetForSave(presets, form) {
  const source = activeLwPreset(presets);
  const copy = !source || presets.builtins.some(p => p.id === source.id);
  const entry = { ...source, format: 'lw-preset/v1', ...(copy ? { id: `personal-${crypto.randomUUID()}`,
    name: source ? `${source.name} · 我的副本` : '协作偏好' } : {}),
    gmTone: form.gmTone, roles: form.roles, skills: form.skills, styleAnchor: form.styleAnchor,
    tuning: { ...form.tuning } };
  const { tierPreference, maxFocalOffscreenActors: limit } = entry.tuning;
  if (!Object.hasOwn(lwTiers, tierPreference)) throw new Error('请选择协作档位。');
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('每轮离屏人数上限须为 1–10 的整数。');
  delete entry.tuning.defaultEffort;
  const spec = { ...source?.writingPreset?.specification };
  for (const [key, value] of [['guide', form.writingGuide], ['style', form.writingStyle]]) {
    if (value?.trim()) spec[key] = value.trim(); else delete spec[key];
  }
  if (form.writingTargetLength != null) spec.targetLength = { ...spec.targetLength, target: form.writingTargetLength };
  else if (spec.targetLength?.target) {
    const { target, ...range } = spec.targetLength;
    if (Object.keys(range).length) spec.targetLength = range; else delete spec.targetLength;
  }
  entry.writingPreset = Object.keys(spec).length ? { ...source?.writingPreset, specification: spec } : null;
  return normalizeLwPreset(entry);
}

export function chooseLwPreset({ save, error }) {
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = '.json,application/json';
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      const raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (raw?.format !== 'lw-preset/v1') throw new Error('请选择 lw-preset/v1 格式的活世界预设。');
      const source = normalizeLwPreset(raw);
      const dialog = document.createElement('dialog');
      dialog.id = 'lw-preset-preview';
      dialog.innerHTML = `<style>
        #lw-preset-preview{padding:clamp(16px,3vw,22px)}
        #lw-preset-preview form{display:flex;flex-direction:column;gap:10px}
        #lw-preset-preview strong{font-size:17px}
        #lw-preset-preview p{margin:0;font-size:13.5px;color:var(--text-secondary)}
        #lw-preset-preview label{display:grid;gap:6px;font-size:13.5px}
        #lw-preset-preview pre{margin:0;padding:10px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:36dvh;overflow:auto;user-select:text;font-size:12.5px}
        #lw-preset-preview .lw-preset-foot{display:flex;gap:10px;justify-content:flex-end;margin-top:4px}
      </style><form method="dialog"><strong>导入活世界预设</strong><p></p>
        <label>副本名称<input class="form-input m-text-input" required maxlength="80" style="display:block;width:100%"></label>
        <details><summary style="cursor:pointer;padding:6px 0">查看完整配置</summary><pre></pre></details>
        <div class="lw-preset-foot"><button class="btn-secondary m-btn-secondary" value="cancel" formnovalidate>取消</button><button class="btn-primary m-btn-primary" value="save">另存并启用</button></div></form>`;
      dialog.querySelector('p').textContent = `协作节奏：${lwTiers[source.tuning.tierPreference]} · 离屏上限 ${source.tuning.maxFocalOffscreenActors} 人 · ${Object.values(source.roles).filter(r => r.guidance).length} 项岗位指引 · ${source.skills.length} 个技能。启用后适用于所有活世界作品。`;
      const name = dialog.querySelector('input');
      name.value = `${source.name.slice(0, 75)} · 导入`;
      dialog.querySelector('pre').textContent = JSON.stringify(source, null, 2);
      dialog.onclose = () => {
        dialog.remove();
        if (dialog.returnValue === 'save') void save({ ...source, id: `personal-${crypto.randomUUID()}`, name: name.value.trim() }).catch(error);
      };
      registerModalSurface(dialog, { variant: 'sheet' });
      document.body.append(dialog); dialog.showModal();
    } catch (cause) { error(cause instanceof SyntaxError ? new Error('预设文件不是有效的 JSON。') : cause); }
  };
  picker.click();
}

export async function saveLwOptions(api, entry, expectedRevision) {
  const saved = await api.engineConfig.saveLwPreset({ entry, expectedRevision });
  if (saved?.entry?.id !== entry.id || saved.revision !== expectedRevision + 1) throw new Error('未收到 LW 预设的保存回执。');
  if (saved.activeId !== entry.id) {
    const active = await api.engineConfig.activateLwPreset({ id: entry.id, expectedRevision: saved.revision });
    if (active?.activeId !== entry.id) throw new Error('预设已保存，但没有启用。');
  }
}
