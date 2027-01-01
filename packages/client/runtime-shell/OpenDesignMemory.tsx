import { useEffect, useMemo, useRef, useState } from 'react';
import { bindPlayerMemoryActions } from './player-memory-actions.mjs';
import { mascotEmptySrc } from './mascot-empty-data.mjs';
import { OriginalMemoryEmpty } from './OriginalServicesPresentation.tsx';
import { OpenDesignMemoryView } from './OpenDesignMemoryView.tsx';
import type { MemorySection } from './OriginalMemoryChrome.tsx';
import type { CSSProperties } from 'react';
import { MemoryTransparencyPanel } from './MemoryTransparencyPanel.tsx';
import type { ComponentProps } from 'react';
import type { MemoryPanelScope } from './MemoryTransparencyPanel.tsx';
import { OpenDesignMemoryArchive } from './OpenDesignMemoryArchive.tsx';
import type { MemoryArchiveBinding } from './OpenDesignMemoryArchive.tsx';

export type MemoryTransparencyWitness = { bindingId: string; scope: MemoryPanelScope; playRevision: string | number };
const memoryScopeFields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'] as const;
const validMemoryScope = (scope: MemoryPanelScope | undefined) => memoryScopeFields.every(key =>
  typeof scope?.[key] === 'string' && !!scope[key].trim());
const sameMemoryScope = (left: MemoryPanelScope, right: MemoryPanelScope) =>
  validMemoryScope(left) && validMemoryScope(right) && memoryScopeFields.every(key => left[key] === right[key]);
// 来源卡直接提取OpenDesign renderMemoryView；只有真实只读来源与复制，不运行样例写入。

export function useStandaloneMemory(controller: any, service: any) {
  const [memory, setMemory] = useState<any>(null);
  useEffect(() => {
    let actions: ReturnType<typeof bindPlayerMemoryActions>;
    const publish = (view: any) => setMemory({ controller, service, actions, view, archive: service?.archive });
    actions = bindPlayerMemoryActions({ controller, service, render: view => { if (actions) publish(view); } });
    if (actions) publish(actions.getSnapshot());
    else if (service?.archive) publish(null);
    else setMemory(null);
    return () => actions?.dispose();
  }, [controller, service]);
  return memory?.controller === controller && memory.service === service ? memory : null;
}

export { copyMemoryText as copyPublicText };

async function copyMemoryText(text: string): Promise<boolean> {
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  if (typeof document === 'undefined' || !document.body) return false;
  const area = document.createElement('textarea');
  const active = document.activeElement as HTMLElement | null;
  try {
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    return Boolean(document.execCommand?.('copy'));
  } catch {
    return false;
  } finally {
    const restoreFocus = document.activeElement === area;
    area.remove();
    if (restoreFocus && active?.isConnected) active.focus({ preventScroll: true });
  }
}

function MemorySourceCard({ item, index, workTitle, systemName }: { item: any; index: number; workTitle?: string; systemName?: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<any>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const onCopy = async () => {
    const ok = await copyMemoryText(String(item.text ?? ''));
    setCopyState(ok ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setCopyState('idle'); timer.current = null; }, 1600);
  };
  return (
            <article className="memory-card" data-source-index={index + 1}>
              <div className="memory-card-head">
                <input type="text" className="memory-title-input" readOnly value={item.speaker || "公开叙事片段"} aria-label={`第 ${index + 1} 条来源说话人（只读）`} />
                <div className="od-row" style={{ "--od-gap": "6px" } as CSSProperties}>
                  <button type="button" className={`btn-secondary${copyState === 'copied' ? ' is-confirmed' : copyState === 'failed' ? ' is-failed' : ''}`}
                    data-memory-action="copy"
                    aria-label={copyState === 'copied' ? `已复制第 ${index + 1} 条记忆来源` : copyState === 'failed' ? `复制第 ${index + 1} 条记忆来源失败` : `复制第 ${index + 1} 条记忆来源`}
                    onClick={() => void onCopy()}>{copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制不可用' : '复制'}</button>
                </div>
              </div>
              <textarea className="memory-editor-textarea" readOnly aria-label={`第 ${index + 1} 条公开叙事来源（只读）`} value={String(item.text ?? "")} />
              <div className="memory-meta-row">
                <span>{workTitle && systemName ? <>所属作品：{workTitle} · 隔离域：{systemName}</> : "公开叙事来源"}</span>
                <span>#{index + 1}</span>
              </div>
            </article>
  );
}

export function OpenDesignMemory({ memory, play, runtime, title, showPlay, declaredForPlay,
  section = 'all', browsingOtherRuntime, showWorks, memoryTransparency, memoryArchive, onArchiveSource }: {
  memory: any; play: any; runtime: string; title: string; showPlay: () => void; declaredForPlay: boolean;
  section?: MemorySection; browsingOtherRuntime?: boolean; showWorks: () => void;
  memoryTransparency?: Omit<ComponentProps<typeof MemoryTransparencyPanel>, 'expectedScope'> & { witness?: MemoryTransparencyWitness };
  memoryArchive?: MemoryArchiveBinding;
  onArchiveSource?: (entry: any, scope: MemoryPanelScope) => void;
}) {
  const [filter, setFilter] = useState('');
  const [accessOpen, setAccessOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { actions, view } = memory ?? {};
  const status = view?.status, busy = Boolean(view?.operation), error = view?.error;
  const current = view?.binding;
  const bindingKey = current ? `${current.runtimeId}:${current.workId}:${current.sessionId}` : '';
  useEffect(() => { setFilter(''); }, [bindingKey]);
  const ready = Boolean(declaredForPlay && current && current.runtimeId === play?.runtimeId && current.workId === play?.workId
    && current.sessionId === play?.sessionId && current.revision === play?.revision);
  const unavailable = !play ? '先在游玩中打开一个会话，再查看它的记忆。'
    : !declaredForPlay ? '此运行系统未连接可选记忆服务。'
    : play.memoryControl?.state === 'unavailable' ? play.memoryControl.error?.publicMessage ?? play.memoryControl.error?.message ?? '当前会话的记忆暂不可用。'
    : '当前会话暂不能管理记忆。';
  const access = accessOpen;
  const allItems: any[] = Array.isArray(view?.sources?.items) ? view.sources.items : [];
  const kw = filter.trim().toLocaleLowerCase();
  const filteredItems = useMemo(() => {
    if (!kw) return allItems;
    return allItems.filter(item => `${item.speaker ?? ''} ${item.text ?? ''}`.toLocaleLowerCase().includes(kw));
  }, [allItems, kw]);
  const accessBadge = !ready ? null : status ? (status.enabled ? { text: '增强已开启', cls: 'is-granted' } : { text: '增强已关闭', cls: 'is-revoked' }) : { text: '待读取状态', cls: 'is-pending' };
  const archive = memoryArchive ?? memory?.archive;
  if (archive && !browsingOtherRuntime && !access) {
    const bound = validMemoryScope(archive.scope) && sameMemoryScope(archive.scope, play?.memoryScope)
      && archive.scope.runtimeId === play?.runtimeId && archive.scope.workId === play?.workId && archive.scope.sessionId === play?.sessionId;
    const recallService = memoryTransparency?.service;
    const recallSources = bound && typeof recallService?.read === 'function' ? async () => {
      const turn = (await recallService.read())?.recall?.turn;
      return turn && sameMemoryScope(turn.scope, archive.scope) && Array.isArray(turn.items) ? turn.items.map((item: any) => String(item?.ref?.sourceId ?? '')) : [];
    } : undefined;
    if (bound) return <OpenDesignMemoryArchive key={JSON.stringify([archive.bindingId, archive.bindingKey, archive.scope, play.revision])} binding={archive} title={title} play={play} onSource={onArchiveSource}
      category={section} recallSources={recallSources} />;
    return <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡查看当前会话的记忆" title="当前会话的档案绑定尚未确认。" action={{ label: '返回游玩', onClick: showPlay }} />;
  }
  if (browsingOtherRuntime) {
    return <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡打开汉堡包包查看记忆" title="此运行系统没有正在游玩的会话。"
      action={browsingOtherRuntime ? { label: '前往作品库', onClick: showWorks } : undefined} />;
  }
  if (memoryTransparency) {
    const witness = memoryTransparency.witness;
    const v2Ready = !!witness && typeof witness.bindingId === 'string' && !!witness.bindingId.trim()
      && (typeof witness.playRevision === 'string' ? !!witness.playRevision.trim()
        : Number.isSafeInteger(witness.playRevision) && witness.playRevision >= 0)
      && validMemoryScope(witness.scope) && sameMemoryScope(witness.scope, play?.memoryScope)
      && witness.scope.runtimeId === play?.runtimeId && witness.scope.workId === play?.workId
      && witness.scope.sessionId === play?.sessionId && witness.playRevision === play?.revision;
    if (v2Ready) return <MemoryTransparencyPanel key={witness!.bindingId} service={memoryTransparency.service} bindingKey={memoryTransparency.bindingKey}
      expectedScope={witness!.scope} />;
    return <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡打开汉堡包包查看记忆"
      title="当前会话的透明记忆绑定尚未确认。" action={{ label: '返回游玩', onClick: showPlay }} />;
  }
  return <OpenDesignMemoryView
    scope={{ session: play ? { runtime, title, id: play.sessionId } : null, ready, access, unavailable, badge: accessBadge }}
    memory={{ busy, error: error ? { message: error.publicMessage ?? error.message, code: error.code } : null, status,
      sourceEmpty: view?.sources?.items.length === 0, allCount: allItems.length, matchedCount: filteredItems.length, filter, keyword: kw,
      rows: ready && !error && status?.enabled && !access && filteredItems.map((item: any, index: number) => <MemorySourceCard key={JSON.stringify([item.ref.sourceId, item.ref.revision])}
        item={item} index={index} workTitle={title} systemName={runtime} />) }}
    searchRef={searchRef}
    actions={{ onPlay: showPlay, onReadCurrent: () => void actions.readCurrent(view), onToggle: () => void actions.setEnabled(view, !status.enabled),
      onRead: () => void actions.read(view), onAccess: () => setAccessOpen(true), onSources: () => void actions.listSources(view), onFilter: setFilter,
      onClear: () => { setFilter(''); searchRef.current?.focus({ preventScroll: true }); } }}
  />;
}
