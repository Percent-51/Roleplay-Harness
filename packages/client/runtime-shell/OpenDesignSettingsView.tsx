import type { ComponentProps, Ref } from 'react';
import { useId, useState } from 'react';
import { WritingPresetManager } from './WritingPresets.tsx';
import { ModelConnectionSettings } from './ModelConnectionSettings.tsx';
import defaultApplicationStyles from './model-default-application.css';
import modelOnboardingStyles from './model-onboarding.css';
import { ModelUsageSummary } from './ModelUsageSummary.tsx';
import type { ModelUsage } from './ModelUsageSummary.tsx';
import { NativeRuntimeSettings } from './NativeRuntimeSettings.tsx';
import { DesktopDataRecovery } from './DesktopDataRecovery.tsx';
import { DesktopInstallationRollback } from './DesktopInstallationRollback.tsx';
import { originalModelTabs } from './OriginalModelPresentation.tsx';
import { SettingsTabNavigation } from './SettingsTabNavigation.tsx';
import { originalSettingsTitles } from './original-settings-presentation.ts';
import { hasModelDefaultApplication } from './ModelDefaultApplication.tsx';
import { runtimeLabel } from './runtime-registry.mjs';
import { MediaProviderSettings } from './MediaProviderSettings.tsx';

type SingleNativeSettings = ComponentProps<typeof NativeRuntimeSettings>;
type RuntimeId = SingleNativeSettings['scope']['runtimeId'];
export type NativeSettingsRuntimeSelection = {
  service: SingleNativeSettings['service'] & { supportsRuntime(runtimeId: RuntimeId, kind: 'settings'): boolean };
  operationService?: SingleNativeSettings['operationService'];
  runtimeChoices: readonly { runtimeId: RuntimeId; scope: SingleNativeSettings['scope'] }[];
  selectedRuntimeId?: string;
  onSelect: (runtimeId: RuntimeId) => void;
  onOpenNative?: (runtimeId: RuntimeId) => void;
};
export type OpenDesignNativeSettings = SingleNativeSettings | NativeSettingsRuntimeSelection;

function RuntimeSettingsSelection({ service, operationService, runtimeChoices, selectedRuntimeId, onSelect, onOpenNative }: NativeSettingsRuntimeSelection) {
  const [visitState, setVisitState] = useState({ service, identities: [] as string[] });
  const visited = visitState.service === service ? visitState.identities : [];
  if (visitState.service !== service) setVisitState({ service, identities: [] });
  const identity = (choice: NativeSettingsRuntimeSelection['runtimeChoices'][number]) => JSON.stringify([
    choice.scope.instanceId, choice.scope.runtimeId, choice.scope.kind, choice.scope.workId, choice.scope.sessionId,
  ]);
  const allowed = runtimeChoices.filter((choice, index) => ['rph', 'sillytavern'].includes(choice.runtimeId)
    && runtimeChoices.findIndex(row => row.runtimeId === choice.runtimeId) === index
    && choice.scope?.runtimeId === choice.runtimeId && choice.scope.kind === 'settings'
    && typeof choice.scope.instanceId === 'string' && choice.scope.instanceId.trim().length > 0
    && choice.scope.workId === null && choice.scope.sessionId === null
    && typeof service.supportsRuntime === 'function' && service.supportsRuntime(choice.runtimeId, 'settings') === true);
  const selected = allowed.find(choice => choice.runtimeId === selectedRuntimeId);
  if (selected && !visited.includes(identity(selected))) setVisitState({ service, identities: [...visited, identity(selected)] });
  const label = (runtimeId: RuntimeId) => runtimeLabel(runtimeId);
  return <div>
    <nav className="nrs-runtime-selector" aria-label="选择原卡运行底座">{allowed.map(choice => <button key={choice.runtimeId} type="button"
      aria-pressed={selectedRuntimeId === choice.runtimeId} onClick={() => onSelect(choice.runtimeId)}>{label(choice.runtimeId)}</button>)}</nav>
    {!selected && <div className="nrs-runtime-unavailable" role="status"><p>{selectedRuntimeId ? '此底座未知或当前宿主未开放运行设置，请使用原生设置入口。'
      : allowed.length ? '请选择要编辑运行设置的底座。' : '当前宿主未开放原卡运行设置，请使用原生设置入口。'}</p></div>}
    {allowed.filter(choice => visited.includes(identity(choice))).map(choice => <div key={identity(choice)} data-native-runtime={choice.runtimeId} hidden={choice.runtimeId !== selectedRuntimeId}>
      <NativeRuntimeSettings service={service} scope={choice.scope} operationService={operationService} onOpenNative={onOpenNative ? () => onOpenNative(choice.runtimeId) : undefined} />
    </div>)}
  </div>;
}

type Props = {
  visible: boolean;
  page: keyof typeof originalSettingsTitles;
  slots: { subtabs: Ref<HTMLDivElement>; content: Ref<HTMLDivElement>; appearance: Ref<HTMLDivElement> };
  models: { service: ComponentProps<typeof ModelConnectionSettings>['service'] | null | undefined;
    defaultApplication?: ComponentProps<typeof ModelConnectionSettings>['defaultApplication'];
    slotConfiguration?: ComponentProps<typeof ModelConnectionSettings>['slotConfiguration'];
    activeTab: 'endpoints' | 'slots' | 'catalog'; hasCatalog: boolean; catalogGeneration?: number; onSelect: (tab: 'endpoints' | 'slots' | 'catalog') => void;
    onOpenDiagnostics?: () => void;
    onConfigurationCommitted?: ComponentProps<typeof ModelConnectionSettings>['onConfigurationCommitted'] };
  appearanceMarkup: { __html: string };
  nativeSettings?: OpenDesignNativeSettings;
  dataRecovery?: ComponentProps<typeof DesktopDataRecovery>;
  installationRollback?: ComponentProps<typeof DesktopInstallationRollback>;
  portableBackupAvailable?: boolean;
  modelUsage?: ModelUsage;
  writingPresets?: ComponentProps<typeof WritingPresetManager>;
  mediaPlugins?: ComponentProps<typeof MediaProviderSettings>['service'];
};

export function OpenDesignSettingsView({ visible, page, slots, models, appearanceMarkup, nativeSettings, dataRecovery, installationRollback, portableBackupAvailable, modelUsage, writingPresets, mediaPlugins }: Props) {
  const tabId = useId();
  const [showNative, setShowNative] = useState(false);
  const [showMedia, setShowMedia] = useState(false);
  const [mediaVisited, setMediaVisited] = useState(false);
  const [nativeVisited, setNativeVisited] = useState(false);
  const [modelVisited, setModelVisited] = useState(false);
  const [recoveryVisited, setRecoveryVisited] = useState(false);
  const [rollbackVisited, setRollbackVisited] = useState(false);
  const nativeSelected = showNative && !!nativeSettings;
  const mediaSelected = showMedia && !!mediaPlugins;
  const slotsAvailable = hasModelDefaultApplication(models.defaultApplication === undefined ? models.service : models.defaultApplication);
  const activeModelTab = models.activeTab === 'slots' && !slotsAvailable || models.activeTab === 'catalog' && (!models.service || !models.hasCatalog)
    ? 'endpoints' : models.activeTab;
  const modelVisible = visible && page === 'models' && !nativeSelected && !mediaSelected;
  const keepModel = modelVisible || modelVisited;
  const modelPanelId = `${tabId}-panel-models`;
  const nativePanelId = `${tabId}-panel-native`;
  const mediaPanelId = `${tabId}-panel-media`;
  const modelPanel = { id: modelPanelId, role: 'tabpanel' as const, tabIndex: 0,
    'aria-labelledby': `${tabId}-tab-${activeModelTab}` };
  const tabs = [
    ...originalModelTabs.filter(tab => tab.key !== 'slots' || slotsAvailable)
      .map(tab => ({ id: tab.key, label: tab.label, panelId: modelPanelId })),
    ...(models.service && models.hasCatalog ? [{ id: 'catalog', label: '可用模型目录', panelId: modelPanelId }] : []),
    ...(nativeSettings ? [{ id: 'native-runtime', label: '原卡运行设置', panelId: nativePanelId }] : []),
    ...(mediaPlugins ? [{ id: 'media', label: '配图与语音', panelId: mediaPanelId }] : []),
  ];
  if (modelVisible && !modelVisited) setModelVisited(true);
  if (visible && page === 'backup' && dataRecovery && !recoveryVisited) setRecoveryVisited(true);
  if (visible && page === 'backup' && installationRollback && !rollbackVisited) setRollbackVisited(true);
  return <>
    <style>{defaultApplicationStyles}</style>
    <style>{modelOnboardingStyles}</style>
    <div ref={slots.subtabs} className="rph-slot-contents">
      <SettingsTabNavigation id={tabId} label="模型与原卡运行设置" tabs={tabs} selected={nativeSelected ? 'native-runtime' : mediaSelected ? 'media' : activeModelTab}
        visible={visible && page === 'models'} onSelect={id => {
          if (id === 'media') { setShowNative(false); setMediaVisited(true); setShowMedia(true); }
          else if (id === 'native-runtime') { setShowMedia(false); setNativeVisited(true); setShowNative(true); }
          else { setShowNative(false); setShowMedia(false); models.onSelect(id as Props['models']['activeTab']); }
        }} />
    </div>
    <div ref={slots.content} className="rph-slot-contents">
      {mediaPlugins && mediaVisited && <div id={mediaPanelId} role="tabpanel" tabIndex={0} aria-labelledby={`${tabId}-tab-media`}
        hidden={!visible || page !== 'models' || !mediaSelected}><MediaProviderSettings service={mediaPlugins} /></div>}
      {visible && page === 'appearance' && writingPresets && <WritingPresetManager {...writingPresets} />}
      {nativeSettings && <div id={nativePanelId} role="tabpanel" tabIndex={0} aria-labelledby={`${tabId}-tab-native-runtime`}
        hidden={!visible || page !== 'models' || !nativeSelected}>
        {nativeVisited && ('runtimeChoices' in nativeSettings ? <RuntimeSettingsSelection {...nativeSettings} /> : <NativeRuntimeSettings {...nativeSettings} />)}
      </div>}
      <div {...modelPanel} hidden={!modelVisible}>
        {models.service && keepModel ? <ModelConnectionSettings service={models.service} subtab={activeModelTab} defaultApplication={models.defaultApplication} catalogCapability={models.hasCatalog} catalogGeneration={models.catalogGeneration} slotConfiguration={models.slotConfiguration} onOpenDiagnostics={models.onOpenDiagnostics} onConfigurationCommitted={models.onConfigurationCommitted} />
          : modelVisible && <div className="clean-panel" data-region="od-model-settings-unavailable" role="status">
            <strong>当前无法配置模型</strong><p>应用尚未连接模型设置服务，这里没有可用的地址、密钥或主模型设置。生成能力尚未确认。</p>
            <p>请查看运行系统诊断；由应用维护者接回模型设置服务后，返回本页即可配置。</p>
            {models.onOpenDiagnostics && <button type="button" className="btn-primary" onClick={models.onOpenDiagnostics}>查看运行系统诊断</button>}
          </div>}
        {keepModel && <ModelUsageSummary {...modelUsage} />}
      </div>
      {dataRecovery && recoveryVisited && <div hidden={!visible || page !== 'backup'}>
        <DesktopDataRecovery {...dataRecovery} />
      </div>}
      {installationRollback && rollbackVisited && <div hidden={!visible || page !== 'backup'}>
        <DesktopInstallationRollback {...installationRollback} />
      </div>}
      {visible && page === 'appearance' ? (
        <div ref={slots.appearance} className="rph-slot-contents" dangerouslySetInnerHTML={appearanceMarkup} />
      ) : null}
    </div>
  </>;
}
