import { useEffect, useRef, useState } from 'react';

type SetupInfo = { providerId: string; revision: number; protocols: string[]; defaultEndpoint?: string; keyWritable: boolean };
type Failure = { ok: false; code: string; message: string; profileCommitted?: boolean; credentialConfirmed?: boolean;
  credentialRetry?: boolean; unknown?: boolean; readRequired?: boolean; stage?: 'profile' | 'credential' | 'readback' };
type Result = { ok: true; value: { profileCommitted: boolean; credentialConfirmed: boolean; current: unknown } } | Failure;
export type ModelSetupService = {
  readSetup(id: string): Promise<{ ok: true; value: SetupInfo } | Failure>;
  setupProfile(id: string, input: { revision: number; endpoint: string; protocol: string; key: string }, controls: { signal: AbortSignal; onCredentialSent(): void }): Promise<Result>;
  completeSetupCredential(id: string, key: string, controls: { signal: AbortSignal; onCredentialSent(): void }): Promise<Result>;
};

/** Explicit setup card. Nothing is created or discovered when this card loads. */
export function ModelProfileSetup({ service, providerId, onBusy, onCreated, onClose }: {
  service: ModelSetupService; providerId: string; onBusy(busy: boolean): void; onCreated(): void; onClose(): void;
}) {
  const [info, setInfo] = useState<SetupInfo>();
  const [endpoint, setEndpoint] = useState('');
  const [protocol, setProtocol] = useState('');
  const [key, setKey] = useState('');
  const [failure, setFailure] = useState<Failure>();
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const lifetime = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    setInfo(undefined); setKey(''); setEndpoint(''); setProtocol(''); setFailure(undefined);
    void service.readSetup(providerId).then(result => {
      if (controller.signal.aborted) return;
      if (result.ok) setInfo(result.value); else setFailure(result);
    }).catch(() => { if (!controller.signal.aborted) setFailure({ ok: false, code: 'MODEL_SETUP_NO_RECEIPT', message: '未能读取创建信息，请关闭后重新读取设置。' }); });
    return () => { controller.abort(); guard.current = false; onBusy(false); };
  }, [service, providerId]);
  const submit = async () => {
    if (!info || guard.current || !lifetime.current || lifetime.current.signal.aborted) return;
    guard.current = true; setBusy(true); onBusy(true);
    const controller = lifetime.current;
    const controls = { signal: controller.signal, onCredentialSent: () => { if (!controller.signal.aborted) setKey(''); } };
    try {
      const result = failure?.credentialRetry
        ? await service.completeSetupCredential(providerId, key, controls)
        : await service.setupProfile(providerId, { revision: info.revision, endpoint, protocol, key }, controls);
      if (controller.signal.aborted) return;
      if (result.ok) { setKey(''); onCreated(); } else setFailure(result);
    } catch (error) {
      if (!controller.signal.aborted) setFailure({ ok: false, code: 'MODEL_SETUP_INVALID', message: error instanceof TypeError ? error.message : '未能完成创建，请重读当前状态再决定下一步。' });
    } finally {
      if (!controller.signal.aborted) { guard.current = false; setBusy(false); onBusy(false); }
    }
  };
  const committed = failure?.profileCommitted === true;
  const retryCredential = failure?.credentialRetry === true;
  const unknown = failure?.unknown === true;
  const readRequired = failure?.readRequired === true || failure?.stage === 'profile' || failure?.code === 'MODEL_SETUP_READ_REQUIRED';
  return <section className="od-stack" aria-label="创建接口配置" aria-busy={busy}>
    <strong>创建接口配置</strong>
    {!info && !failure && <p role="status">正在读取配置字段与密钥状态…</p>}
    {failure && <div role="alert">{committed && <p>{failure.credentialConfirmed ? '接口配置和密钥已保存；当前读回未完成。' : '接口配置已创建；密钥未保存或未确认。'}</p>}<p>{failure.message}</p>
      {unknown && <p>结果未知，不能重复提交。请关闭后重新读取当前状态。</p>}</div>}
    {readRequired && !unknown && <p>{committed ? '请关闭创建信息，重新读取接口与密钥状态后再决定下一步；不会重建已提交配置。'
      : '请关闭创建信息，重新读取设置后再创建；不会重复提交旧配置。'}</p>}
    {info && <>
      {!committed && <>
        <label>接口地址（留空保留原默认）<input className="form-input" type="url" value={endpoint} placeholder={info.defaultEndpoint}
          disabled={busy || unknown} onChange={event => setEndpoint(event.target.value)} /></label>
        <label>协议<select className="form-select" value={protocol} disabled={busy || unknown} onChange={event => setProtocol(event.target.value)}>
          <option value="">保留原默认</option>{info.protocols.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
      </>}
      {info.keyWritable && !unknown && <label>API Key（留空使用原认证方式）<input type="password" className="form-input" autoComplete="new-password"
        value={key} disabled={busy} onChange={event => setKey(event.target.value)} /></label>}
      {!info.keyWritable && <p>当前凭据不可写；可留空 Key 创建原认证配置。</p>}
      {!unknown && !readRequired && (!committed || retryCredential) && <button type="button" className="btn-primary"
        disabled={busy || retryCredential && !key} onClick={() => void submit()}>{busy ? '正在提交…' : retryCredential ? '仅保存密钥' : '创建接口配置'}</button>}
    </>}
    <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>关闭创建信息</button>
  </section>;
}
