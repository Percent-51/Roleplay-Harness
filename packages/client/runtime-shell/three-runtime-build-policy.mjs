import { projectNativeEditingReleaseSource } from '../../compatibility/native-editing-release-projection.mjs';

/** Fixed distribution projections in the canonical compiler; no runtime overlays. */
export function projectThreeRuntimeSource(path, source) {
  let result = projectNativeEditingReleaseSource(path, source);
  // 完整原卡 UI 分支与 Root 模板/结构页签：固定发行不接纳旧模板运行。
  const legacyTemplateConsumers = ['OriginalCardWorkshopHost.tsx', 'OpenDesignSourceRoot.tsx'];
  if (legacyTemplateConsumers.some(name => path.endsWith('/' + name))) {
    result = result.replace(/(?<![\w$.])isLegacyTemplateRuntime\((?:scope\?\.runtimeId|row\.scope\.runtimeId|activeWorkshopRuntime)\)/g, 'false');
  }
  if (path.endsWith('/traditional/card-runtime.mjs')) return 'export const isTraditionalCardRuntime = () => false;\n';
  if (path.endsWith('/od-source-index.html')) {
    // 旧版导入模板仅供历史回放。发行模板自身只声明现役目标。
    result = result.replace(/^ *<option value="[^"]+">旧卡导入（通用 JSON）<\/option>\r?\n/gm, '')
      .replace('>导入预检<', '>导入通用角色卡（JSON / PNG）<')
      .replace('SillyTavern (PNG / JSON V2)', 'SillyTavern');
  }
  if (path.endsWith('/QuickStartGuide.tsx')) result = result.replace('传统角色卡、SillyTavern、DSH-Tavern 工坊', 'SillyTavern、Agent-Tavern、Living-World 或 Live-Chat 工坊');
  if (path.endsWith('/original-workshop-draft.mjs'))
    result = result.replaceAll(['rp', 'hub', 'ui', 'templates'].join('_'), 'portable_ui_templates');
  if (path.endsWith('/NativeRuntimeSettings.tsx'))
    result = result.replace(/definitions\s*=\s*scope\.runtimeId\s*===\s*(['"])rph\1\s*\?\s*rph\s*:\s*st/g, 'definitions = st')
      .replace(/scope\.runtimeId === 'rph' && def\.id === 'contextSize' \? '[^']*'\s*:\s*scope\.runtimeId === 'rph' && def\.id === 'stream' \? '[^']*' : /, '')
      // Select the compatible identity branch, independently of its retired display label.
      .replace(/scope\.runtimeId\s*===\s*(['"])rph\1\s*\?\s*(['"])(?:\\.|(?!\2)[^\\])*\2\s*:\s*(['"])SillyTavern\3/g, "'SillyTavern'");
  if (path.endsWith('/OriginalCardWorkshopHost.tsx'))
    result = result.replace(/false \? <RphOriginalWorkshopPanel[^\n]*\n\s*: /, '');
  // Retired runtime branches are unreachable in this fixed distribution; shared callers retain their source.
  const traditionalConsumers = ['OpenDesignSettingsView.tsx','native-card-entry-rules.mjs','native-card-collection-model.mjs','native-card-collection-diff.mjs',
    'WorkshopAssistant.tsx','OriginalCardWorkshopPanel.tsx','OriginalCardWorkshopHost.tsx','original-workshop-draft.mjs','OpenDesignSourceRoot.tsx',
    'native-editing-remote.mjs','creator-workbench-remote.mjs'];
  if (traditionalConsumers.some(name => path.endsWith('/' + name))) {
    result = result.replace(/\b(?:[\w$]+\??\.)*runtimeId === 'rph'/g, 'false')
      .replace(/\b(?:[\w$]+\??\.)*runtimeId !== 'rph'/g, 'true')
      .replace(/\['rph', 'sillytavern'\]\.includes\(work\.runtimeId\)/g, "['sillytavern'].includes(work.runtimeId)");
  }
  // Only our presentation sources are renamed; internal routes and card content remain intact.
  if (['od-source-index.html','OriginalWorkshopPages.tsx'].some(name => path.endsWith('/' + name))) {
    result = result.replaceAll('DSH-Tavern', 'Agent-Tavern')
      .replaceAll('SillyTavern（传统角色卡）', 'SillyTavern')
      .replaceAll('自研协作', 'Living-World');
  }
  return result;
}
