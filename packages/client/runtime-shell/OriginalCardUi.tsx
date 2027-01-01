import { useEffect, useRef, useState } from 'react';
import { mountOriginalCardUi } from './original-card-ui.mjs';
import { visualUiScopeKey } from './cooperative-visual-ui.mjs';
import { createOriginalHelperRuntime } from './helper-script-runtime.mjs';

export function OriginalHelperScripts(props: any) {
  return <OriginalHelperScriptSession key={`${visualUiScopeKey(props.play.memoryScope)}:${props.play.cardUiIdentity?.cardRevision ?? ''}`} {...props} />;
}

function OriginalHelperScriptSession({ play, networkAuthorization, onCommand }: any) {
  const target = useRef<HTMLDivElement>(null), owner = useRef<any>(null);
  const latest = useRef(onCommand); latest.current = onCommand;
  const [error, setError] = useState<any>(null);
  useEffect(() => {
    let retired = false;
    const runtime = createOriginalHelperRuntime({ document: target.current!.ownerDocument, target: target.current!, play, networkAuthorization,
      dispatch: ({ payload, expectedRevision }: any) => latest.current(payload, expectedRevision),
      onDiagnostic: (cause: any) => { if (!retired) setError(cause); },
      onExecution: (record: any) => { if (!retired) target.current?.dispatchEvent(new CustomEvent('original-helper:executed', { detail: record, bubbles: true })); } });
    owner.current = runtime;
    void runtime.ready.catch((cause: any) => { if (!retired) setError(cause); });
    return () => { retired = true; owner.current = null; void runtime.close(); };
  }, []);
  useEffect(() => { void owner.current?.publish(play, networkAuthorization).catch(setError); }, [play, networkAuthorization]);
  return <div data-region="original-helper-scripts"><div ref={target} />{error && <p role="alert">{error.code}：{error.message}</p>}</div>;
}

export function OriginalCardUi(props: any) {
  return <OriginalCardUiSession key={`${visualUiScopeKey(props.play.memoryScope)}:${props.play.cardUiIdentity?.cardRevision ?? ''}:${props.networkAuthorization?.revision ?? 0}:${props.placement ?? 'all'}`} {...props} />;
}

function OriginalCardUiSession({ play, visible, onCommand, placement, networkAuthorization }: any) {
  const target = useRef<HTMLDivElement>(null), latest = useRef({ play, onCommand }), owner = useRef<any>(null);
  latest.current = { play, onCommand };
  const [error, setError] = useState<any>(null);
  useEffect(() => {
    let retired = false;
    const value = { scope: play.originalUi.scope, templates: placement ? play.originalUi.templates.filter((row: any) => row.placement === placement) : play.originalUi.templates,
      ...(play.originalUi.templateProtocol ? { templateProtocol: play.originalUi.templateProtocol } : {}) };
    void mountOriginalCardUi({ document: target.current!.ownerDocument, target: target.current!, value, play,
      networkAuthorization,
      onDiagnostic: (cause: any) => { if (!retired && !cause.resources) setError(cause); },
      dispatch: async ({ payload, expectedRevision }: any) => {
        const accepted = await latest.current.onCommand(payload, expectedRevision);
        if (!accepted) throw Error('原面板动作未完成，请查看游玩页错误');
        return accepted === true ? { status: 'completed' } : accepted;
      } }).then(binding => {
      if (retired) void binding.close(); else { owner.current = binding; binding.publish(latest.current.play); }
    }).catch(cause => { if (!retired) setError(cause); });
    return () => { retired = true; void owner.current?.close(); owner.current = null; };
  }, []);
  useEffect(() => { owner.current?.publish(play); }, [play]);
  return <div hidden={!visible} data-region="original-card-ui"><div ref={target} />
    {play.commandReceipt && <p role="status" data-region="card-command-trace">{play.commandReceipt.trace}</p>}
    {play.commandNotification && <p role="status" data-region="card-command-notification">{play.commandNotification.title} {play.commandNotification.text}</p>}
    {error && <p role="alert">{error.code}：{error.message}</p>}
  </div>;
}
