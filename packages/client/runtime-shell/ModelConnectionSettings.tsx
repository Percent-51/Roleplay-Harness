import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { OriginalConnectionForm, OriginalModelSlots } from './OriginalModelPresentation.tsx';
import { ModelProfileSetup } from './ModelProfileSetup.tsx';
import type { ModelSetupService } from './ModelProfileSetup.tsx';
import {ModelDefaultApplication, hasModelDefaultApplication} from './ModelDefaultApplication.tsx';
import type {ModelDefaultApplicationService} from './ModelDefaultApplication.tsx';
import type {ModelDefaultState} from './ModelDefaultApplication.tsx';
import { savePrimaryModelConfiguration } from './model-primary-configuration.mjs';
import { ModelSlotInheritance } from './ModelSlotInheritance.tsx';
import type { ModelSlotConfiguration } from './ModelSlotInheritance.tsx';

const keyLabel = { configured: '已有密钥', unconfigured: '未配置', unknown: '状态待确认', managed: '由来源管理' } as const;
const configurationHint = {
  'namespace-missing': '当前宿主未供应可编辑模型配置：原插件尚未提供配置来源。需要宿主接好该插件的设置后，再重新读取。',
  'profile-missing': '尚未创建接口配置；需要宿主提供首次配置入口。此页不会自动创建配置。',
  'read-only': '已有接口配置，但当前宿主设置只读。修改接口地址需由宿主开放原设置写入能力；其它动作仍按当前能力提供。',
  'original-account-auth': '此提供方使用原账户认证。请使用宿主原账户入口；此页不保存该账户的 API Key，也不作 Key 连接检查。',
  unknown: '宿主只公告了运行提供方，尚未公告它的配置来源与设置、诊断能力。请使用原宿主入口或重新读取。',
} as const;
type ConfigurationStatus = 'addressed' | keyof typeof configurationHint;
type Provider = { id: string; title: string; endpoint?: string; endpointWritable?: boolean; keyWritable?: boolean;
  keyState: keyof typeof keyLabel; active: boolean; discoverable?: boolean; revision?: number; models?: string[]; error?: string; protocol?: string;
  configurationStatus?: ConfigurationStatus; setupAvailable?: boolean; credentialRetention?: 'process' | 'machine'; credentialRetentionOptions?: ('process' | 'machine')[] };
type CatalogSnapshot = {
  defaultRoute: { provider: string; model: string } | null;
  routableProviders: string[];
  groups: { id: string; name: string; models: { id: string; name: string; description?: string; reasoning?: {efforts:{id:string;name?:string}[]} }[] }[];
  failures: { id: string; name: string; message: string }[];
};
type Reply<T = undefined> = { ok: true; value: T } | { ok: false; code: string; message: string };
type Service = { read(options?: { reason: 'automatic' | 'explicit' }): Promise<Reply<{ providers: Provider[]; credentialError?: unknown }>>;
  validate(draft: { endpoint?: string; key?: string }): void;
  saveEndpoint(id: string, revision: number | undefined, input: string): Promise<Reply>;
  replaceKey(id: string, draft: string, options?: { retention: 'process' | 'machine' }): Promise<Reply>;
  discover(id: string, draft: { endpoint: string; key: string }): Promise<Reply<{ id: string; name?: string }[]>>;
  diagnoseSaved?(id: string): Promise<Reply<{ providerId: string; modelCount: number; elapsedMs: number }>>;
  hasCatalog?(): boolean;
  readCatalog?(): Promise<Reply<CatalogSnapshot>>;
  readSetup?: ModelSetupService['readSetup']; setupProfile?: ModelSetupService['setupProfile']; completeSetupCredential?: ModelSetupService['completeSetupCredential'];
  openOriginalSettings?(): void } & Partial<ModelDefaultApplicationService>;
type ConnectionDraft = { endpoint: string; baseEndpoint: string; revision: number | undefined; key: string };

export function ModelConnectionSettings({ service, subtab, defaultApplication, catalogCapability, catalogGeneration, slotConfiguration, onOpenDiagnostics, onConfigurationCommitted }: { service: Service; subtab: 'endpoints' | 'slots' | 'catalog'; defaultApplication?: ModelDefaultApplicationService; catalogCapability?: boolean; catalogGeneration?: number; slotConfiguration?: ModelSlotConfiguration; onOpenDiagnostics?: () => void; onConfigurationCommitted?: () => Promise<unknown> | void }) {
  const [providers, setProviders] = useState<Provider[]>();
  const [selected, setSelected] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [key, setKey] = useState('');
  const [retention, setRetention] = useState<'process' | 'machine'>('process');
  const [models, setModels] = useState<{ id: string; name?: string }[]>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [catalog, setCatalog] = useState<CatalogSnapshot>();
  const [connectionCatalog, setConnectionCatalog] = useState<CatalogSnapshot>();
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogUnconfirmed, setCatalogUnconfirmed] = useState(false);
  const [diagnostic, setDiagnostic] = useState<Reply<{ providerId: string; modelCount: number; elapsedMs: number }>>();
  const [diagnosing, setDiagnosing] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const setupGuard = useRef(false);
  const defaultGuard = useRef(false);
  const [defaultBusy,setDefaultBusy] = useState(false);
  const [defaultVisited,setDefaultVisited] = useState(false);
  const [primaryState, setPrimaryState] = useState<ModelDefaultState>();
  const [primaryModel, setPrimaryModel] = useState('');
  const [primaryNeedsRead, setPrimaryNeedsRead] = useState(true);
  const [primaryCheck, setPrimaryCheck] = useState('');
  const primarySource = useRef<ModelDefaultApplicationService>();
  const primaryReadSource = useRef<ModelDefaultApplicationService>();
  const primaryAbort = useRef<AbortController>();
  const settingsFocus = useRef<{form: HTMLFormElement; field: string}>();
  const diagnosisVersion = useRef(0);
  const diagnosisGuard = useRef(false);
  const diagnosisRequest = useRef<object | undefined>(undefined);
  const guard = useRef(false);
  const catalogGuard = useRef(false);
  const catalogAttempted = useRef(false);
  const catalogSource = useRef(service);
  const mounted = useRef(false);
  const connectionEpoch = useRef(0);
  const connectionRequest = useRef<object | null>(null);
  const catalogRequest = useRef<object | null>(null);
  const catalogEpoch = useRef(0);
  const drafts = useRef(new Map<string, ConnectionDraft>());
  const draftService = useRef(service);
  const clearedProviders = useRef(new Set<string>());
  const current = providers?.find(row => row.id === selected);
  const catalogAvailable = Boolean((catalogCapability === undefined || catalogCapability === true)
    && service.hasCatalog?.() && service.readCatalog);
  const connectionBusy = busy || diagnosing || setupBusy || defaultBusy;
  const defaultService = defaultApplication === undefined ? hasModelDefaultApplication(service) ? service : undefined
    : hasModelDefaultApplication(defaultApplication) ? defaultApplication : undefined;
  useEffect(() => {
    primarySource.current = defaultService; primaryReadSource.current = undefined;
    setPrimaryState(undefined); setPrimaryModel(''); setPrimaryNeedsRead(true); setPrimaryCheck('');
    return () => { primaryAbort.current?.abort(); };
  }, [service, defaultService]);
  if(subtab==='catalog'&&defaultService&&!defaultVisited)setDefaultVisited(true);
  const setupAvailable = current?.setupAvailable === true && typeof service.readSetup === 'function'
    && typeof service.setupProfile === 'function' && typeof service.completeSetupCredential === 'function';
  const firstUseHint = current?.configurationStatus === 'profile-missing' && setupAvailable
    ? '尚未创建接口配置。点击创建，填写地址与密钥后保存；也可留空使用原认证方式。'
    : current?.configurationStatus && Object.hasOwn(configurationHint, current.configurationStatus)
      ? configurationHint[current.configurationStatus as keyof typeof configurationHint] : undefined;
  const credentialLabel = current?.configurationStatus === 'namespace-missing' ? '配置来源尚未提供'
    : current?.configurationStatus === 'profile-missing' ? '接口配置尚未创建'
      : current?.configurationStatus === 'original-account-auth' ? '使用原账户认证'
        : current?.configurationStatus === 'unknown' ? '认证方式未公告' : current && (current.credentialRetention === 'process'
          ? `${current.keyState === 'configured' ? '本次运行已配置' : '未配置'} · 凭据只保留到本次运行结束`
          : current.credentialRetention === 'machine' ? '已有密钥 · 已记住这台机器' : keyLabel[current.keyState]);
  const unsaved = Boolean(current && (endpoint !== (current.endpoint ?? '') || key));
  const diagnosisHint = unsaved ? '先保存或撤销地址与密钥的修改，再检查已保存连接。'
    : current?.keyState === 'unconfigured' ? '先保存此接口的密钥，再检查连接。'
    : current?.keyState === 'unknown' ? '重新读取密钥状态，再检查连接。' : '';
  const processConnection = current?.credentialRetention === 'process' || current?.credentialRetention === 'machine';
  const retentionAvailable = current?.credentialRetentionOptions?.includes('machine') === true;
  const credentialService = retentionAvailable ? { ...service, replaceKey: (id: string, draft: string) => service.replaceKey(id, draft, { retention }) } : service;
  const boundRoute = primaryState?.selection ?? connectionCatalog?.defaultRoute;
  const boundProvider = providers?.find(row => row.id === boundRoute?.provider);
  const configuredRoute = boundRoute && boundProvider?.active && boundProvider.keyState === 'configured'
    && (boundProvider.models?.includes(boundRoute.model)
      || connectionCatalog?.groups.some(group => group.id === boundRoute.provider && group.models.some(model => model.id === boundRoute.model)));
  const processState = configuredRoute ? 'configured'
    : current?.keyState === 'unknown' ? 'unknown'
      : current?.keyState === 'unconfigured' && boundRoute?.provider === current.id && !clearedProviders.current.has(current.id) ? 'expired'
        : current?.keyState === 'configured' ? 'needs-model' : 'unconfigured';
  const clearDiagnostic = () => { diagnosisVersion.current++; setDiagnostic(undefined); };

  const editDraft = (changes: Partial<Pick<ConnectionDraft, 'endpoint' | 'key'>>) => {
    if (!current) return;
    const draft = drafts.current.get(current.id) ?? { endpoint: current.endpoint ?? '', baseEndpoint: current.endpoint ?? '', revision: current.revision, key: '' };
    drafts.current.set(current.id, { ...draft, ...changes });
  };

  const selectProvider = (row?: Provider) => {
    clearDiagnostic();
    const draft = row && drafts.current.get(row.id);
    setSelected(row?.id ?? ''); setEndpoint(row?.endpointWritable && draft ? draft.endpoint : row?.endpoint ?? '');
    setKey(row?.keyWritable && draft ? draft.key : ''); setModels(undefined);
    setRetention('process');
  };
  const load = async (retain = '', reason: 'automatic' | 'explicit' = 'automatic') => {
    const generation = connectionEpoch.current;
    const result = await service.read({ reason });
    if (!mounted.current || generation !== connectionEpoch.current) return;
    if (!result.ok) { setProviders(undefined); setError(result.message); return; }
    const rows = result.value.providers;
    for (const row of rows) {
      if (row.keyState === 'configured') clearedProviders.current.delete(row.id);
      const draft = drafts.current.get(row.id);
      if (draft && draft.endpoint === draft.baseEndpoint) {
        draft.endpoint = draft.baseEndpoint = row.endpoint ?? ''; draft.revision = row.revision;
      }
    }
    setProviders(rows);
    selectProvider(rows.find(row => row.id === retain) ?? rows.find(row => row.endpointWritable || row.keyWritable) ?? rows[0]);
    if (rows.some(row => row.credentialRetention === 'process' || row.credentialRetention === 'machine') && service.readCatalog) {
      setConnectionCatalog(undefined);
      const directory = await service.readCatalog();
      if (!mounted.current || generation !== connectionEpoch.current) return;
      if (directory.ok) {
        setConnectionCatalog(directory.value);
        if (catalogAvailable) { setCatalog(directory.value); setCatalogUnconfirmed(false); setCatalogError(''); }
      }
      else setError(directory.message);
    }
    if (result.value.credentialError) setError('密钥状态暂时读不到，重新读取后才能更换密钥。');
  };
  const run = async (operation: (current: () => boolean) => Promise<void>) => {
    if (guard.current || diagnosisGuard.current || setupGuard.current || defaultGuard.current) return;
    const token = {}, generation = connectionEpoch.current;
    connectionRequest.current = token;
    const current = () => mounted.current && generation === connectionEpoch.current && connectionRequest.current === token;
    guard.current = true; setBusy(true); setError(''); setNotice('');
    try { await operation(current); }
    catch (failure) { if (current()) setError(failure instanceof TypeError ? failure.message : '宿主设置暂时不可用，请重新读取。'); }
    finally { if (current()) { connectionRequest.current = null; guard.current = false; setBusy(false); } }
  };
  const readPrimary = async (isCurrent: () => boolean) => {
    if (!defaultService) return;
    const result = await defaultService.readDefault();
    if (!isCurrent() || primarySource.current !== defaultService) return;
    if (result.ok) {
      setPrimaryState(result.value); setPrimaryModel(result.value.selection?.model ?? '');
      setPrimaryNeedsRead(result.value.default.state === 'unknown');
      const row = providers?.find(row => row.id === result.value.selection?.provider);
      if (row) selectProvider(row);
    } else { setPrimaryNeedsRead(true); setError(result.error?.message ?? result.message ?? '未能读取主模型状态。'); }
  };
  // 只重读既有配置与模型目录；不会再次保存、生成、停止或重启实例。
  const checkPrimary = (apply = false) => {
    if (!defaultService) return;
    const controller = new AbortController(); primaryAbort.current = controller;
    void run(async isCurrent => {
      const current = () => isCurrent() && primarySource.current === defaultService && !controller.signal.aborted;
      setPrimaryCheck('');
      try {
        const read = await defaultService.readDefault();
        if (!current()) return;
        if (!read.ok) { setPrimaryNeedsRead(true); setPrimaryCheck(read.error?.message ?? read.message ?? '保存状态未确认，请重新检查。'); return; }
        const value = read.value;
        setPrimaryState(value); setPrimaryNeedsRead(value.default.state === 'unknown');
        if (value.default.state !== 'saved' || !value.selection) { setPrimaryCheck('默认模型尚未确认保存，请先读取状态并保存。'); return; }
        if (apply) {
          if (value.canApply !== true || value.lifecycle !== 'active' || value.busy === true) {
            setPrimaryCheck('当前不能立即应用；已保存，将在下次启动生效。'); return;
          }
          const result = await defaultService.applyDefault({ expectedRevision: value.revision! }, { signal: controller.signal });
          if (!current()) return;
          if (result.ok) { setPrimaryState(result.value); setPrimaryNeedsRead(result.value.default.state === 'unknown');
            setPrimaryCheck(result.value.native.state === 'prepared' ? '原生配置已准备。' : '已保存，将在下次启动生效；本次尚未准备完成。'); }
          else { setPrimaryNeedsRead(true); if (result.state) setPrimaryState(result.state);
            setPrimaryCheck(result.error?.message ?? result.message ?? '应用回执未确认，请先重新检查保存状态。'); }
          return;
        }
        const settings = await service.read({ reason: 'explicit' });
        if (!current()) return;
        if (!settings.ok) { setPrimaryCheck(settings.message); return; }
        const provider = settings.value.providers.find(row => row.id === value.selection!.provider);
        if (!provider) { setPrimaryCheck('已保存模型的接口未连接，请到接口与密钥设置。'); return; }
        if (provider.keyState === 'unconfigured') { setPrimaryCheck('接口未配置密钥，请到接口与密钥设置。'); return; }
        if (provider.keyState === 'unknown') { setPrimaryCheck('接口密钥状态未确认，请重新读取设置。'); return; }
        if (!provider.active) { setPrimaryCheck('已保存模型的接口尚未启用，请到接口与密钥设置。'); return; }
        if (!service.hasCatalog?.() || !service.readCatalog) { setPrimaryCheck('接口已配置；当前宿主未提供模型目录检查。'); return; }
        const directory = await service.readCatalog();
        if (!current()) return;
        if (!directory.ok) { setPrimaryCheck(directory.message); return; }
        const group = directory.value.groups.find(row => row.id === value.selection!.provider);
        setPrimaryCheck(group?.models.some(row => row.id === value.selection!.model)
          ? '模型目录可达，已保存模型可选。'
          : '目录已响应，但未提供已保存模型，请到接口与密钥设置改选模型。');
      } catch {
        if (!current()) return;
        setPrimaryNeedsRead(true);
        setPrimaryCheck(apply ? '未收到应用回执，结果未知。请先检查已保存模型，勿重复应用。' : '未能完成保存状态与目录检查，请明确重试检查。');
      }
    });
  };
  useEffect(() => {
    if (defaultService && current && subtab !== 'catalog' && !connectionBusy && !catalogBusy && primaryReadSource.current !== defaultService) {
      primaryReadSource.current = defaultService;
      void run(readPrimary);
    }
  }, [defaultService, current, subtab, connectionBusy, catalogBusy]);
  const loadCatalog = async () => {
    if (!catalogAvailable || !service.readCatalog || catalogGuard.current || defaultGuard.current) return;
    const token = {}, generation = connectionEpoch.current, directoryGeneration = catalogEpoch.current;
    catalogRequest.current = token;
    const current = () => mounted.current && generation === connectionEpoch.current
      && directoryGeneration === catalogEpoch.current && catalogRequest.current === token;
    catalogAttempted.current = true;
    catalogGuard.current = true; setCatalogBusy(true); setCatalogError('');
    try {
      const result = await service.readCatalog();
      if (!current()) return;
      if (result.ok) { setCatalog(result.value); setCatalogUnconfirmed(false); }
      else { setCatalogError(result.message); setCatalogUnconfirmed(true); }
    } catch {
      if (current()) { setCatalogError('未能读取可用模型目录，请重试。'); setCatalogUnconfirmed(true); }
    } finally {
      if (current()) { catalogRequest.current = null; catalogGuard.current = false; setCatalogBusy(false); }
    }
  };
  useEffect(() => () => { drafts.current.clear(); }, [service]);
  useEffect(() => {
    const retain = draftService.current === service ? selected : '';
    if (draftService.current !== service) { drafts.current.clear(); clearedProviders.current.clear(); draftService.current = service; }
    mounted.current = true;
    connectionEpoch.current++; connectionRequest.current = null;
    guard.current = false; setBusy(false);
    setProviders(undefined); setSelected(''); setEndpoint(''); setKey(''); setModels(undefined); setConnectionCatalog(undefined);
    setNotice(''); setError('');
    setSetupOpen(false); setSetupBusy(false); setupGuard.current = false;
    diagnosisVersion.current++; diagnosisRequest.current = undefined; diagnosisGuard.current = false; setDiagnosing(false); setDiagnostic(undefined);
    void run(() => load(retain));
    return () => { mounted.current = false; connectionEpoch.current++; diagnosisVersion.current++; };
  }, [service]);
  useEffect(() => {
    // Optional session capability only owns catalog work, never configuration/Key lifetime.
    if (catalogSource.current !== service) { catalogSource.current = service; catalogAttempted.current = false; }
    catalogEpoch.current++; catalogRequest.current = null; catalogGuard.current = false;
    setCatalogBusy(false); setCatalog(undefined); setCatalogError(''); setCatalogUnconfirmed(false);
    return () => { catalogEpoch.current++; catalogRequest.current = null; catalogGuard.current = false; };
  }, [service, catalogAvailable]);
  useEffect(() => {
    // Same capability can belong to a new session: retain old bytes, retire only directory trust/work.
    catalogEpoch.current++; catalogRequest.current = null; catalogGuard.current = false;
    setCatalogBusy(false);
    if (catalog) {
      setCatalogUnconfirmed(true);
      setCatalogError('模型目录来源已更换，当前可用性未确认。请显式刷新模型目录。');
    }
  }, [catalogGeneration]);
  useEffect(() => {
    if (subtab === 'catalog' && catalogAvailable && !catalogAttempted.current) void loadCatalog();
  }, [subtab, service, catalogAvailable, catalog, defaultBusy]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!current || guard.current || diagnosisGuard.current || setupGuard.current || defaultGuard.current) return;
    if (defaultService) {
      const controller = new AbortController(); primaryAbort.current = controller;
      void run(async isCurrent => {
        setPrimaryCheck('');
        const result = await savePrimaryModelConfiguration({ service: credentialService, defaultApplication: defaultService,
          provider: { ...current, revision: drafts.current.get(current.id)?.revision ?? current.revision }, endpoint, key,
          model: primaryModel, expectedRevision: primaryState?.revision,
          reasoningEffort: primaryState?.selection?.provider === current.id && primaryState.selection.model === primaryModel.trim()
            ? primaryState.selection.reasoningEffort : undefined }, { signal: controller.signal,
          isCurrent: () => isCurrent() && primarySource.current === defaultService,
          onCredentialSent: () => { setKey(''); editDraft({ key: '' }); } });
        if (!isCurrent() || primarySource.current !== defaultService) return;
        if (result.ok) {
          setPrimaryState(result.value); setPrimaryNeedsRead(false); drafts.current.delete(current.id);
          await load(current.id);
          if (isCurrent()) await onConfigurationCommitted?.();
          if (isCurrent()) setNotice(processConnection
            ? `主模型选择已保存${result.applied ? '，原生配置已准备' : '，将在下次启动生效'}；${key ? retention === 'machine' ? '密钥已记住这台机器。' : '凭据只保留到本次运行结束。' : current.credentialRetention === 'machine' ? '密钥仍记住这台机器。' : '凭据只保留到本次运行结束。'}`
            : result.applied ? '主 API 与主模型已保存，原生配置已准备；可以返回作品开始游玩。'
              : '主 API 与主模型已保存，将在下次启动生效。');
        } else {
          setPrimaryNeedsRead(true); if (result.state) setPrimaryState(result.state);
          setError(`${result.defaultCommitted ? '主模型已保存；' : result.connectionCommitted ? '主 API 已保存；' : ''}${result.message}`);
          if (result.connectionCommitted || result.defaultCommitted) await onConfigurationCommitted?.();
        }
      });
      return;
    }
    void run(async isCurrent => {
      const nextEndpoint = current.endpointWritable && endpoint !== current.endpoint ? endpoint : undefined;
      service.validate({ endpoint: nextEndpoint, key: current.keyWritable ? key : undefined });
      let any = false;
      if (nextEndpoint !== undefined) {
        const draft = drafts.current.get(current.id);
        const revision = draft && draft.endpoint !== draft.baseEndpoint ? draft.revision : current.revision;
        const result = await service.saveEndpoint(current.id, revision, nextEndpoint);
        if (!isCurrent()) return;
        if (!result.ok) { setError(result.message); setProviders(undefined); return; }
        if (draft) draft.baseEndpoint = draft.endpoint = nextEndpoint;
        any = true;
      }
      if (current.keyWritable && key.length > 0) {
        // Endpoint and credential writes are distinct native services. After a
        // committed endpoint change, read the original references again first.
        if (any) {
          const refreshed = await service.read({ reason: 'automatic' });
          if (!isCurrent()) return;
          if (!refreshed.ok || !refreshed.value.providers.find(row => row.id === current.id)?.keyWritable) {
            setProviders(undefined); setError('接口地址已保存；密钥未提交。请重新读取设置。'); return;
          }
        }
        setKey(''); editDraft({ key: '' });
        const result = await credentialService.replaceKey(current.id, key);
        if (!isCurrent()) return;
        if (!result.ok) { setProviders(undefined); setError(any ? `接口地址已保存。${result.message}` : result.message); return; }
        any = true;
      }
      if (any) { drafts.current.delete(current.id); await load(current.id); if (isCurrent()) await onConfigurationCommitted?.(); if (isCurrent()) setNotice(processConnection
        ? key ? retention === 'machine' ? '密钥已记住这台机器。' : '凭据已用于本次运行。' : '接口地址已保存。' : '已保存到宿主。'); }
    });
  };
  const diagnose = async () => {
    if (!current?.discoverable || !service.diagnoseSaved || diagnosisHint || guard.current || diagnosisGuard.current || setupGuard.current || defaultGuard.current) return;
    const version = ++diagnosisVersion.current;
    const request = diagnosisRequest.current = {};
    diagnosisGuard.current = true; setDiagnosing(true); setDiagnostic(undefined);
    try {
      const result = await service.diagnoseSaved(current.id);
      if (mounted.current && version === diagnosisVersion.current) setDiagnostic(result);
    } catch {
      if (mounted.current && version === diagnosisVersion.current) setDiagnostic({ ok: false, code: 'NO_RECEIPT', message: '未能完成连接检查。请重新读取设置，再显式重试。' });
    } finally {
      if (mounted.current && diagnosisRequest.current === request) { diagnosisGuard.current = false; setDiagnosing(false); }
    }
  };
  const clearCredential = () => {
    if (!current?.keyWritable || !processConnection) return;
    void run(async isCurrent => {
      const result = await service.replaceKey(current.id, '');
      if (!isCurrent()) return;
      if (!result.ok) { setError(result.message); return; }
      clearedProviders.current.add(current.id);
      drafts.current.delete(current.id); setKey(''); clearDiagnostic();
      await load(current.id);
      if (isCurrent()) await onConfigurationCommitted?.();
      if (isCurrent()) setNotice(retentionAvailable ? '凭据已清除，本次会话与本机均不可再使用。' : '本次凭据已清除。');
    });
  };
  const focusConnection = (button: HTMLButtonElement, field = '#set-model-key') => {
    button.closest('form')?.querySelector<HTMLInputElement | HTMLSelectElement>(field)?.focus();
  };
  useLayoutEffect(() => {
    const intent = settingsFocus.current; settingsFocus.current = undefined;
    if (intent?.form.isConnected && !intent.form.closest('[hidden]')) intent.form.querySelector<HTMLElement>(intent.field)?.focus();
  });
  const totalCatalogModels = catalog?.groups.reduce((sum, group) => sum + group.models.length, 0) ?? 0;
  const defaultPanel = <div hidden={subtab!=='catalog'}>{defaultService&&defaultVisited&&<ModelDefaultApplication
    service={defaultService} catalog={catalog} catalogCurrent={Boolean(catalog&&!catalogUnconfirmed&&!catalogBusy)} active={subtab==='catalog'}
    confirmedState={primaryState} confirmedReadRequired={primaryNeedsRead}
    blocked={busy||diagnosing||setupBusy||catalogBusy} isBlocked={()=>guard.current||diagnosisGuard.current||setupGuard.current||catalogGuard.current}
    onStateChange={(next,context)=>{
      primaryReadSource.current=defaultService; setPrimaryNeedsRead(context.readRequired);
      if(next) { setPrimaryState(next); if(context.action!=='read')setPrimaryModel(next.selection?.model??''); }
    }}
    onBusy={value=>{defaultGuard.current=value;setDefaultBusy(value);}} />}</div>;
  const connectionDetails = current && <>
      {firstUseHint && <p className="form-hint" role="status" data-model-configuration-status={current.configurationStatus}>{firstUseHint}</p>}
      {current.configurationStatus === 'profile-missing' && setupAvailable && !setupOpen && <button type="button" className="btn-secondary"
        disabled={connectionBusy} onClick={() => setSetupOpen(true)}>创建接口配置</button>}
      {setupOpen && setupAvailable && <ModelProfileSetup key={current.id} service={service as Service & ModelSetupService} providerId={current.id}
        onBusy={value => { setupGuard.current = value; setSetupBusy(value); }} onClose={() => setSetupOpen(false)}
        onCreated={() => { setupGuard.current = false; setSetupBusy(false); setSetupOpen(false);
          void run(async isCurrent => { await load(current.id); if (isCurrent()) await onConfigurationCommitted?.(); if (isCurrent()) setNotice('接口配置已创建，请明确检查已保存连接并选择作品模型。'); }); }} />}
      {firstUseHint && service.openOriginalSettings && <button type="button" className="btn-secondary" disabled={connectionBusy}
        onClick={() => service.openOriginalSettings?.()}>打开原模型设置</button>}
      {firstUseHint && !service.openOriginalSettings && <>
        {current.configurationStatus === 'original-account-auth' && <p role="status">当前应用未开放此账户的认证入口。可改选可编辑的模型接口；如需使用此账户，请由应用维护者接回认证入口。</p>}
        {onOpenDiagnostics && <button type="button" className="btn-secondary" disabled={connectionBusy} onClick={onOpenDiagnostics}>查看运行系统诊断</button>}
      </>}
      <p className="form-hint">切换接口会保留未保存草稿；重新读取设置会撤销当前接口的草稿。</p>
      {current.protocol && <p>接口协议：<code>{current.protocol}</code></p>}
      {current.discoverable && service.diagnoseSaved && <section className="od-connection-diagnostic" aria-label="已保存连接检查" aria-busy={diagnosing}>
        <div className="od-connection-diagnostic-action"><strong>检查已保存的连接</strong>
          <button type="button" className="btn-secondary" disabled={connectionBusy || Boolean(diagnosisHint)} onClick={() => void diagnose()}>{diagnosing ? '正在检查…' : '检查已保存连接'}</button>
        </div>
        <p className="form-hint">使用已保存的密钥读取模型目录，不发送生成请求。</p>
        {diagnosisHint && <p className="form-hint">{diagnosisHint}</p>}
        {diagnostic && (diagnostic.ok ? <p role="status">{diagnostic.value.modelCount > 0 ? `模型目录可达 · ${diagnostic.value.modelCount} 个模型` : '目录已响应，但没有返回模型'} · {diagnostic.value.elapsedMs} 毫秒</p>
          : <p role="alert" className="mrs-error">{diagnostic.message}</p>)}
      </section>}
      {models !== undefined ? <section aria-label="可用模型">{models.length > 0 ? <ul>{models.map(({ id, name }) => <li key={id}>{name || id}</li>)}</ul> : <p>宿主没有返回可用模型。</p>}</section>
        : Boolean(current.models?.length) && <details><summary>{processConnection ? '提供方模型 ID' : '已配置模型'}</summary><ul>{current.models?.map(id => <li key={id}>{id}</li>)}</ul></details>}
    </>;
  const connectionForm = <OriginalConnectionForm
    onSubmit={save}
    status={<>
      {processConnection && <section aria-label="模型连接状态" data-model-connection-state={processState}>
        <p role="status"><strong>{processState === 'configured' ? `已配置：${boundRoute!.provider} / ${boundRoute!.model}`
          : processState === 'expired' ? '本次运行未配置模型，请重新填写'
            : processState === 'needs-model' ? defaultService ? '请选择主模型，完成配置后才能游玩' : '凭据已配置，主模型尚未绑定'
              : processState === 'unknown' ? '模型配置状态未确认，请重新读取设置'
                : '未配置模型，无法开始游玩'}</strong></p>
        <div className="od-row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          {processState !== 'unknown' && <button type="button" className={processState === 'configured' ? 'btn-secondary' : 'btn-primary'} disabled={connectionBusy}
            onClick={event => focusConnection(event.currentTarget, processState === 'needs-model' && defaultService ? '[aria-label="主模型 ID"]' : '#set-model-key')}>
            {processState === 'configured' || processState === 'needs-model' && !defaultService ? '替换凭据'
              : processState === 'expired' ? '重新填写凭据' : processState === 'needs-model' ? '选择主模型' : '配置模型'}</button>}
          {current?.keyState === 'configured' && current.keyWritable && <button type="button" className="btn-secondary" disabled={connectionBusy}
            onClick={clearCredential}>{retentionAvailable ? '清除凭据' : '清除本次凭据'}</button>}
        </div>
      </section>}
      {busy && <p role="status">正在与宿主同步…</p>}
      {error && <p className="mrs-error" role="alert">{error}</p>}
      {notice && !error && <p role="status">{notice}</p>}
      {defaultService && primaryState?.default.state === 'saved' && primaryState.selection && <section aria-label="主模型保存与生效">
        <p role="status"><strong>{primaryNeedsRead ? '上次确认已保存；当前结果待核对' : primaryState.native.state === 'prepared' ? '原生配置已准备' : '已保存，将在下次启动生效'}</strong> · <code>{primaryState.selection.provider} / {primaryState.selection.model}</code></p>
        {primaryState.native.state !== 'prepared' && <p className="form-hint">当前运行不会切换为这一选择；立即应用需要底座已正常停止。</p>}
        {primaryNeedsRead && <p role="status">当前保存或应用结果未确认，请先检查已保存模型。</p>}
        {primaryCheck && <p role="status">{primaryCheck}</p>}
        <div className="od-model-actions">
          <button type="button" className="btn-secondary" disabled={connectionBusy} onClick={() => checkPrimary()}>检查已保存模型</button>
          <button type="button" className="btn-secondary" disabled={connectionBusy} onClick={event => {
            const provider = providers?.find(row => row.id === primaryState.selection!.provider);
            const field = provider?.keyWritable ? '#set-model-key' : '[aria-label="主模型 ID"]';
            if (provider && provider.id !== selected) {
              const form = event.currentTarget.closest('form'); if (form) settingsFocus.current = {form,field};
              selectProvider(provider); return;
            }
            // 控件就在同一表单中；聚焦是真正的设置入口，而非无效的页面提示。
            focusConnection(event.currentTarget, field);
          }}>去设置接口与密钥</button>
          {primaryState.native.state !== 'prepared' && primaryState.canApply === true && <button type="button" className="btn-secondary"
            disabled={connectionBusy || primaryNeedsRead || primaryState.lifecycle !== 'active' || primaryState.busy === true || !Number.isSafeInteger(primaryState.revision)}
            onClick={() => checkPrimary(true)}>应用已保存模型</button>}
          {primaryState.native.state !== 'prepared' && onOpenDiagnostics && <button type="button" className="btn-secondary" disabled={connectionBusy} onClick={onOpenDiagnostics}>查看运行系统诊断</button>}
        </div>
      </section>}
      {!busy && providers?.length === 0 && <p>宿主没有可用的模型接口。</p>}
      {current?.error && <p role="status">{current.error}</p>}
    </>}
    providerId={selected}
    providerOptions={providers?.length ? providers.map(row => <option key={row.id} value={row.id}>{row.title}</option>) : undefined}
    onProvider={id => { if (guard.current || diagnosisGuard.current || setupGuard.current || defaultGuard.current) return; setSetupOpen(false); setError(''); setNotice(''); selectProvider(providers?.find(row => row.id === id)); }}
    endpoint={current?.endpoint === undefined ? undefined : endpoint}
    endpointWritable={current?.endpointWritable || Boolean(defaultService && setupAvailable)}
    onEndpoint={value => { clearDiagnostic(); editDraft({ endpoint: value }); setEndpoint(value); setModels(undefined); }}
    keyStatus={credentialLabel}
    keyWritable={current?.keyWritable || Boolean(defaultService && setupAvailable)}
    secretDraft={key}
    onSecret={value => { clearDiagnostic(); editDraft({ key: value }); setKey(value); }}
    onDiscover={current?.discoverable ? () => void run(async isCurrent => {
      const result = await service.discover(current.id, { endpoint, key });
      if (!isCurrent()) return;
      if (result.ok) setModels(result.value); else { setModels(undefined); setError(result.message); }
    }) : undefined}
    body={<>
      {retentionAvailable && <fieldset className="form-field" disabled={connectionBusy} aria-label="密钥保留方式">
        <legend className="form-label">密钥保存方式</legend>
        <label className="od-row" style={{ gap: '8px' }}><input type="radio" name="credential-retention" value="machine" checked={retention === 'machine'}
          onChange={() => setRetention('machine')} />本机加密记住</label>
        <label className="od-row" style={{ gap: '8px' }}><input type="radio" name="credential-retention" value="process" checked={retention === 'process'}
          onChange={() => setRetention('process')} />仅本次运行有效</label>
        <p className="form-hint">{retention === 'machine' ? '密钥由系统凭据管理器加密保存在本机，其他账号/其他机器无法使用'
          : current?.credentialRetention === 'machine' ? '新输入的密钥只在本次运行有效；留空保留已记住的密钥。' : '关闭后需重新填写密钥。'}</p>
      </fieldset>}
      {defaultService ? <>
      <label className="od-primary-model-field">主模型 ID{processConnection && current?.models?.length
        ? <select className="form-select" aria-label="主模型 ID" value={primaryModel} disabled={connectionBusy} onChange={event => setPrimaryModel(event.target.value)}>
          <option value="">选择本次游玩的模型</option>
          {primaryModel && !current.models.includes(primaryModel) && <option value={primaryModel}>{primaryModel}（当前目录未提供）</option>}
          {current.models.map(model => <option key={model} value={model}>{model}</option>)}
        </select>
        : <input className="form-input" aria-label="主模型 ID" value={primaryModel}
          disabled={connectionBusy} placeholder="填写服务商提供的模型 ID" onChange={event => setPrimaryModel(event.target.value)} />}</label>
      <p className="form-hint">先保存一个主 API 与主模型，其余文本槽位默认继承。</p>
      {primaryNeedsRead && <p role="status">请先读取主模型状态，再保存配置。</p>}
      <button type="button" className="btn-secondary" disabled={connectionBusy} onClick={() => void run(async isCurrent => {
        await load(selected,'explicit'); if(isCurrent())await readPrimary(isCurrent);
      })}>重新读取主模型</button>
      <details><summary>接口诊断与创建选项</summary>{connectionDetails}</details>
    </> : connectionDetails}
    </>}
    showSave={Boolean(defaultService || current?.endpointWritable || current?.keyWritable)}
    saveLabel={processConnection ? defaultService ? retention === 'machine' ? '记住密钥并保存主模型' : '使用本次凭据并保存主模型' : retention === 'machine' ? '记住密钥' : '使用本次凭据'
      : defaultService ? '保存主 API 与模型' : undefined}
    saveDisabled={connectionBusy || Boolean(defaultService ? !current || !primaryModel.trim() || primaryNeedsRead || setupOpen
      || primaryState?.lifecycle !== 'active' : endpoint === current?.endpoint && !key)}
    busy={connectionBusy}
    onReload={() => { if (guard.current || diagnosisGuard.current || setupGuard.current || defaultGuard.current) return; drafts.current.delete(selected); setKey(''); void run(() => load(selected, 'explicit')); }}
  />;
  const catalogPanel = <section className="od-model-settings"><div className="clean-panel" aria-label={catalog && catalogUnconfirmed ? '上次成功读取的模型目录' : '宿主可用模型目录'}>
      {catalogBusy && <p role="status">正在读取宿主可用模型目录…</p>}
      {catalogError && <p className="mrs-error" role="alert">{catalogError}</p>}
      {catalog && <>
        <div className="od-catalog-default">
          <strong>{catalog.defaultRoute ? `${catalogUnconfirmed ? '上次读取的默认路由' : '宿主默认路由'}：${catalog.defaultRoute.provider} / ${catalog.defaultRoute.model}` : catalogUnconfirmed ? '上次读取未声明默认路由' : '宿主未声明默认路由'}</strong>
          <p className="od-catalog-note">{catalogUnconfirmed ? `上次成功读取的模型目录（${catalog.routableProviders.length} 个提供方、${totalCatalogModels} 个模型）；${catalogBusy ? '正在重新读取，当前可用性未确认' : '当前可用性未确认，请显式刷新模型目录'}。` : `只读显示 DSH 宿主当前可路由模型（${catalog.routableProviders.length} 个可用提供方、${totalCatalogModels} 个模型）；`}不自动切换各作品运行系统自己的模型配置。</p>
        </div>
        {catalog.groups.length > 0 ? <div className="od-catalog-groups">{catalog.groups.map(group => <section key={group.id} className="od-catalog-group" aria-label={group.name}>
          <div className="od-catalog-group-head"><strong>{group.name}</strong><span><code>{group.id}</code> · {group.models.length} 个模型</span></div>
          {group.models.length > 0 ? <ul className="od-catalog-models">{group.models.map(model => <li key={model.id}>
            <span>{model.name}</span><code>{model.id}</code>{model.description && <span className="od-catalog-note">{model.description}</span>}
          </li>)}</ul> : <p className="od-catalog-note">{catalogUnconfirmed ? '该提供方上次读取未返回模型。' : '该提供方当前未返回模型。'}</p>}
        </section>)}</div> : !catalogBusy && <p>{catalogUnconfirmed ? '上次读取没有返回模型分组。' : '宿主当前没有返回可用模型分组。'}</p>}
        {catalog.failures.length > 0 && <section className="od-catalog-failures" role="status" aria-label={catalogUnconfirmed ? '上次读取时部分提供方失败' : '部分提供方读取失败'}>
          <strong>{catalogUnconfirmed ? '上次读取时部分提供方未能读取目录' : '部分提供方未能读取目录'}（{catalog.failures.length}）</strong>
          <ul>{catalog.failures.map(item => <li key={item.id}><strong>{item.name}</strong>：<span>{item.message}</span></li>)}</ul>
        </section>}
      </>}
      <button type="button" className="btn-secondary" disabled={catalogBusy||connectionBusy} onClick={() => void loadCatalog()}>刷新模型目录</button>
    </div>
  </section>;
  return <>
    <div hidden={subtab === 'slots' || subtab === 'catalog' && catalogAvailable}>{connectionForm}</div>
    <div hidden={defaultService ? subtab === 'catalog' : subtab !== 'slots'}>{defaultService
      ? <ModelSlotInheritance main={primaryState?.selection} configuration={slotConfiguration} providers={providers} blocked={connectionBusy} />
      : <OriginalModelSlots defaultApplicationAvailable={false} catalogAvailable={catalogAvailable} />}</div>
    <div hidden={subtab !== 'catalog' || !catalogAvailable}>{catalogPanel}</div>
    {defaultPanel}
  </>;
}
